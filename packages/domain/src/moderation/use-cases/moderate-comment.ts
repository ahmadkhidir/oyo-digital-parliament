/**
 * The moderation action (`C-050`, `FEAT-011`, `EVT-022`, `EVT-024`, `screens/17-moderation-log.md`).
 *
 * A removal requires a reason and an active rule, and it is a state change rather than a delete. A
 * moderator who is the subject of the comment recuses; a comment under an open legal review is blocked
 * until the legal reviewer releases it; a case whose appeal is live belongs to the external reviewer.
 * Once a reviewer has reversed a removal the campaign cannot overturn the restoration, because the record
 * exists to keep criticism of the campaign visible (`FEAT-011`).
 *
 * A restoration of a removal that cited no rule records the action as `invalid`, which is how the
 * invalid case reaches `EVT-024` and how the log states that the text went back because the removal was
 * never valid (`C-050`, `C-073`).
 */
import {
  moderationFailure,
  type ModerateCommentResult,
  type ModerationCaller,
  type ModerationFieldReason,
  type ModerationRecorded,
} from '../entities.ts';
import type {
  Comment,
  CommentStatus,
  ModerationAction,
  ModerationActionKind,
  ModerationReviewStatus,
} from '../../discourse/entities.ts';
import type { ModerationActionWrite, ModerationPorts } from '../ports.ts';
import {
  MODERATION_REASON_MAX_LENGTH,
  analyticsRuleCode,
  commentStatusBeforeHold,
  commentStatusForAction,
  hasLiveAppeal,
  hasReversedRemoval,
  isCommentId,
  isModerationActionKind,
  isRuleId,
  readRequiredText,
  removalWithoutRule,
  reviewStatusForAction,
} from '../policies.ts';
import {
  appendModerationAudit,
  emitModerationAnalytics,
  fingerprintOf,
  invalidateSubmissionPage,
  lookupReplay,
  nowIso,
  recordAnswer,
  requireModerator,
  reusedKeyFailure,
} from './support.ts';

/** The `C-050` request. */
export interface ModerateCommentInput {
  readonly commentId: string;
  readonly action: string;
  /** Required for `remove`; a retired rule is refused exactly like an unknown one. */
  readonly ruleId?: string | null;
  readonly reason: string;
  /** The transport's `Idempotency-Key`, which `C-001` requires on a state-changing call. */
  readonly idempotencyKey?: string;
}

/** The validated request, or the fields that stopped it. */
type ParsedModerationRequest =
  | {
      readonly ok: true;
      readonly action: ModerationActionKind;
      readonly reason: string;
      readonly ruleId?: string;
    }
  | { readonly ok: false; readonly fields: Readonly<Record<string, ModerationFieldReason>> };

function isModerationRecorded(value: unknown): value is ModerationRecorded {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  const action = record['moderationAction'];
  const comment = record['comment'];
  return (
    record['ok'] === true &&
    typeof action === 'object' &&
    action !== null &&
    typeof (action as Record<string, unknown>)['id'] === 'string' &&
    typeof comment === 'object' &&
    comment !== null &&
    typeof (comment as Record<string, unknown>)['status'] === 'string'
  );
}

/**
 * Records one moderation action for the caller.
 *
 * @param caller - The moderator acting.
 * @param deps - The comment, rule, moderation-log, appeal, legal, subject, submission, cache, audit,
 *   analytics, clock and identifier ports.
 * @param input - The comment, the action, the rule where one applies and the reason.
 */
export async function moderateComment(
  caller: ModerationCaller,
  deps: ModerationPorts,
  input: ModerateCommentInput,
): Promise<ModerateCommentResult> {
  const refused = requireModerator(caller);
  if (refused !== null) return refused;
  if (caller.kind !== 'staff') {
    // `requireModerator` admits only a staff moderator; this branch satisfies the narrowing.
    return moderationFailure(
      'FORBIDDEN_ROLE',
      'ROLE_NOT_PERMITTED',
      'This action needs a moderator session.',
    );
  }

  const parsed = readModerationRequest(input);
  if (!parsed.ok) {
    return moderationFailure(
      'VALIDATION_FAILED',
      'MODERATION_ACTION_INVALID',
      'Check the action before recording it.',
      parsed.fields,
    );
  }

  const fingerprint = fingerprintOf([
    input.commentId,
    parsed.action,
    input.ruleId ?? null,
    parsed.reason,
  ]);
  if (input.idempotencyKey !== undefined) {
    const replay = await lookupReplay(
      deps,
      input.idempotencyKey,
      fingerprint,
      isModerationRecorded,
    );
    if (replay.kind === 'mismatch') return reusedKeyFailure();
    if (replay.kind === 'replay') return replay.result;
  }

  let comment: Awaited<ReturnType<ModerationPorts['comments']['findById']>>;
  try {
    comment = await deps.comments.findById(input.commentId);
  } catch {
    return moderationFailure(
      'SERVICE_DEGRADED',
      'COMMENT_STORE_UNAVAILABLE',
      'That comment could not be read, so nothing was recorded.',
    );
  }
  if (comment === null) {
    return moderationFailure('NOT_FOUND', 'COMMENT_NOT_FOUND', 'That comment does not exist.');
  }

  // The recusal is about the person, so it is decided before the case's own state is considered.
  let isSubject: boolean;
  try {
    isSubject = await deps.subjects.isSubjectOfComment({
      commentId: comment.id,
      staffId: caller.staffId,
    });
  } catch {
    return moderationFailure(
      'SERVICE_DEGRADED',
      'CONFLICT_DECLARATION_UNAVAILABLE',
      'A conflict could not be checked, so nothing was recorded.',
    );
  }
  if (isSubject) {
    return moderationFailure(
      'POLICY_VIOLATION',
      'MODERATOR_IS_SUBJECT',
      'You are the subject of this comment, so you must recuse and the case must be reassigned.',
    );
  }

  let legalHold: Awaited<ReturnType<ModerationPorts['legalReviews']['findOpenForComment']>>;
  try {
    legalHold = await deps.legalReviews.findOpenForComment(comment.id);
  } catch {
    return moderationFailure(
      'SERVICE_DEGRADED',
      'LEGAL_REVIEW_STORE_UNAVAILABLE',
      'The legal state of this comment could not be read, so nothing was recorded.',
    );
  }
  if (legalHold !== null && parsed.action !== 'release_from_legal') {
    return moderationFailure(
      'LEGAL_HOLD',
      'COMMENT_UNDER_LEGAL_REVIEW',
      'This comment is under legal review; the legal reviewer decides it before any other action.',
      {},
      { reviewDate: legalHold.reviewAt },
    );
  }

  const now = nowIso(deps);

  const result =
    parsed.action === 'remove'
      ? await removeComment(deps, caller, comment, parsed.ruleId, parsed.reason, now)
      : parsed.action === 'restore'
        ? await restoreComment(deps, caller, comment, parsed.reason, now)
        : parsed.action === 'hold_for_legal'
          ? await holdComment(deps, caller, comment, parsed.reason, now)
          : await releaseComment(deps, caller, comment, parsed.reason, legalHold, now);

  if (result.ok && input.idempotencyKey !== undefined) {
    await recordAnswer(deps, input.idempotencyKey, fingerprint, result, now);
  }
  return result;
}

/** Validates the action's fields before the record is touched (`C-050` names them all at once). */
function readModerationRequest(input: ModerateCommentInput): ParsedModerationRequest {
  const fields: Record<string, ModerationFieldReason> = {};
  if (!isCommentId(input.commentId)) fields['commentId'] = 'PATTERN_MISMATCH';

  const action = isModerationActionKind(input.action) ? input.action : null;
  if (input.action === undefined || input.action === null || input.action === '') {
    fields['action'] = 'REQUIRED';
  } else if (action === null) {
    fields['action'] = 'ENUM_MISMATCH';
  }

  const reason = readRequiredText(input.reason, 'reason', MODERATION_REASON_MAX_LENGTH);
  if (!reason.ok) fields[reason.field] = reason.reason;

  const ruleId = input.ruleId ?? undefined;
  const hasRule = typeof ruleId === 'string' && ruleId.trim() !== '';
  if (hasRule && !isRuleId(ruleId)) fields['ruleId'] = 'PATTERN_MISMATCH';
  if (action === 'remove' && !hasRule) fields['ruleId'] = 'REQUIRED';

  if (Object.keys(fields).length > 0) return { ok: false, fields };
  if (action === null || !reason.ok) {
    // Unreachable: a missing action or reason populated `fields` above.
    return { ok: false, fields };
  }
  return {
    ok: true,
    action,
    reason: reason.value,
    ...(hasRule ? { ruleId } : {}),
  };
}

/** `remove`: cites an active rule, enters review open, and refuses a case under a live appeal. */
async function removeComment(
  deps: ModerationPorts,
  caller: Extract<ModerationCaller, { kind: 'staff' }>,
  comment: Comment,
  ruleId: string | undefined,
  reason: string,
  now: string,
): Promise<ModerateCommentResult> {
  if (comment.status === 'removed') {
    return moderationFailure(
      'CONFLICT_ALREADY_DECIDED',
      'COMMENT_ALREADY_REMOVED',
      'That comment is already removed.',
    );
  }
  if (comment.status === 'withdrawn') {
    return moderationFailure(
      'CONFLICT_ALREADY_DECIDED',
      'COMMENT_ALREADY_WITHDRAWN',
      'The author withdrew that comment, so it cannot be removed.',
    );
  }
  if (comment.status === 'held_for_legal') {
    return moderationFailure(
      'LEGAL_HOLD',
      'COMMENT_HELD_FOR_LEGAL',
      'This comment is held for legal review, so it cannot be removed.',
    );
  }

  let actions: Awaited<ReturnType<ModerationPorts['moderationActions']['listForComment']>>;
  try {
    actions = await deps.moderationActions.listForComment(comment.id);
  } catch {
    return moderationFailure(
      'SERVICE_DEGRADED',
      'MODERATION_STORE_UNAVAILABLE',
      'The comment’s moderation state could not be read, so nothing was recorded.',
    );
  }
  if (hasReversedRemoval(actions)) {
    return moderationFailure(
      'POLICY_VIOLATION',
      'REVERSAL_NOT_OVERTURNABLE',
      'A reviewer reversed this removal, so the restoration stands and the campaign cannot remove it again.',
    );
  }

  const appeals = await liveAppealsOn(deps, comment.id);
  if (appeals === null) {
    return moderationFailure(
      'SERVICE_DEGRADED',
      'APPEAL_STORE_UNAVAILABLE',
      'The comment’s appeal state could not be read, so nothing was recorded.',
    );
  }
  if (appeals) {
    return moderationFailure(
      'POLICY_VIOLATION',
      'APPEAL_UNDER_REVIEW',
      'The external reviewer is deciding this removal, so the campaign cannot act on it.',
    );
  }

  if (ruleId === undefined) {
    // The field check already refused a removal without a rule; this keeps the rule read honest.
    return moderationFailure(
      'VALIDATION_FAILED',
      'MODERATION_ACTION_INVALID',
      'A removal must cite a rule.',
      { ruleId: 'REQUIRED' },
    );
  }
  let rule: Awaited<ReturnType<ModerationPorts['rules']['findById']>>;
  try {
    rule = await deps.rules.findById(ruleId);
  } catch {
    return moderationFailure(
      'SERVICE_DEGRADED',
      'RULE_STORE_UNAVAILABLE',
      'The cited rule could not be read, so nothing was recorded.',
    );
  }
  if (rule === null || !rule.active) {
    return moderationFailure(
      'VALIDATION_FAILED',
      'RULE_NOT_FOUND',
      'That rule does not exist or may no longer be cited for a removal.',
      { ruleId: 'NOT_FOUND' },
    );
  }

  const written = await recordAction(deps, {
    commentId: comment.id,
    moderatorId: caller.staffId,
    action: 'remove',
    ruleId,
    reason,
    reviewStatus: reviewStatusForAction('remove'),
    occurredAt: now,
    resultingCommentStatus: commentStatusForAction('remove'),
  });
  if (!written.ok) return written;

  const refusedAudit = await appendModerationAudit(deps, {
    actorId: caller.staffId,
    actorRole: 'moderator',
    action: 'comment.removed',
    entityType: 'Comment',
    entityId: comment.id,
    reason: `Removed under ${rule.code}.`,
    occurredAt: now,
    ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
  });
  if (refusedAudit !== null) return refusedAudit;

  await invalidateSubmissionPage(deps, comment.submissionId);
  await emitModerationAnalytics(deps, [
    {
      name: 'comment_removed',
      properties: {
        rule_code: analyticsRuleCode(rule.code),
        routing_flag_present: comment.routingFlag !== undefined,
      },
      subject: { kind: 'staff', staffId: caller.staffId },
    },
  ]);

  return recordedResult(written.write.action, written.write.comment.status);
}

/** `restore`: reverses a removal; an invalid no-rule removal is recorded as `invalid` and restored. */
async function restoreComment(
  deps: ModerationPorts,
  caller: Extract<ModerationCaller, { kind: 'staff' }>,
  comment: Comment,
  reason: string,
  now: string,
): Promise<ModerateCommentResult> {
  if (comment.status === 'restored') {
    return moderationFailure(
      'CONFLICT_ALREADY_DECIDED',
      'COMMENT_ALREADY_RESTORED',
      'That comment is already restored.',
    );
  }
  if (comment.status !== 'removed') {
    return moderationFailure(
      'CONFLICT_ALREADY_DECIDED',
      'COMMENT_NOT_REMOVED',
      'That comment is not removed, so there is nothing to restore.',
    );
  }

  let removal: Awaited<ReturnType<ModerationPorts['moderationActions']['findOpenForComment']>>;
  try {
    removal = await deps.moderationActions.findOpenForComment(comment.id);
  } catch {
    return moderationFailure(
      'SERVICE_DEGRADED',
      'MODERATION_STORE_UNAVAILABLE',
      'The removal could not be read, so nothing was restored.',
    );
  }
  if (removal === null) {
    return moderationFailure(
      'CONFLICT_ALREADY_DECIDED',
      'REMOVAL_NOT_OPEN',
      'That removal is no longer awaiting review.',
    );
  }

  const appeals = await liveAppealsOn(deps, comment.id);
  if (appeals === null) {
    return moderationFailure(
      'SERVICE_DEGRADED',
      'APPEAL_STORE_UNAVAILABLE',
      'The comment’s appeal state could not be read, so nothing was restored.',
    );
  }
  if (appeals) {
    return moderationFailure(
      'POLICY_VIOLATION',
      'APPEAL_UNDER_REVIEW',
      'The external reviewer is deciding this removal, so the campaign cannot restore it.',
    );
  }

  const invalid = removalWithoutRule(removal);
  const written = await recordAction(deps, {
    commentId: comment.id,
    moderatorId: caller.staffId,
    action: 'restore',
    reason,
    reviewStatus: invalid ? 'invalid' : reviewStatusForAction('restore'),
    occurredAt: now,
    resultingCommentStatus: commentStatusForAction('restore'),
    resolvesActionId: removal.id,
  });
  if (!written.ok) return written;

  const refusedAudit = await appendModerationAudit(deps, {
    actorId: caller.staffId,
    actorRole: 'moderator',
    action: 'comment.restored',
    entityType: 'Comment',
    entityId: comment.id,
    reason: invalid ? 'Removal had no cited rule; restored.' : 'Restored by a moderator.',
    occurredAt: now,
    ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
  });
  if (refusedAudit !== null) return refusedAudit;

  await invalidateSubmissionPage(deps, comment.submissionId);
  if (invalid) {
    await emitModerationAnalytics(deps, [
      {
        name: 'removal_invalidated',
        properties: { moderator_role: 'moderator' },
        subject: { kind: 'staff', staffId: caller.staffId },
      },
    ]);
  }

  return recordedResult(written.write.action, written.write.comment.status);
}

/** `hold_for_legal`: moves the comment out of the discussion and opens a legal case (`C-053`). */
async function holdComment(
  deps: ModerationPorts,
  caller: Extract<ModerationCaller, { kind: 'staff' }>,
  comment: Comment,
  reason: string,
  now: string,
): Promise<ModerateCommentResult> {
  if (comment.status === 'held_for_legal') {
    return moderationFailure(
      'CONFLICT_ALREADY_DECIDED',
      'COMMENT_ALREADY_HELD',
      'That comment is already held for legal review.',
    );
  }
  if (comment.status === 'withdrawn') {
    return moderationFailure(
      'CONFLICT_ALREADY_DECIDED',
      'COMMENT_ALREADY_WITHDRAWN',
      'The author withdrew that comment, so it cannot be held.',
    );
  }

  // The case is opened before the comment leaves the discussion: a held comment with no review would be
  // a comment no legal reviewer could find, which is the worse half-applied state.
  try {
    await deps.legalReviews.open({
      reviewId: deps.identifiers.next('lrv'),
      commentId: comment.id,
      requestedById: caller.staffId,
      reason: 'HELD_FOR_LEGAL_BY_MODERATOR',
      requestedAt: now,
    });
  } catch {
    return moderationFailure(
      'SERVICE_DEGRADED',
      'LEGAL_REVIEW_UNAVAILABLE',
      'The legal case could not be opened, so the comment was not held.',
    );
  }

  const written = await recordAction(deps, {
    commentId: comment.id,
    moderatorId: caller.staffId,
    action: 'hold_for_legal',
    reason,
    reviewStatus: reviewStatusForAction('hold_for_legal'),
    occurredAt: now,
    resultingCommentStatus: commentStatusForAction('hold_for_legal'),
  });
  if (!written.ok) return written;

  const refusedAudit = await appendModerationAudit(deps, {
    actorId: caller.staffId,
    actorRole: 'moderator',
    action: 'comment.held_for_legal',
    entityType: 'Comment',
    entityId: comment.id,
    reason: 'Held for legal review.',
    occurredAt: now,
    ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
  });
  if (refusedAudit !== null) return refusedAudit;

  await invalidateSubmissionPage(deps, comment.submissionId);
  return recordedResult(written.write.action, written.write.comment.status);
}

/** `release_from_legal`: closes the open case and returns the comment to the status it held before. */
async function releaseComment(
  deps: ModerationPorts,
  caller: Extract<ModerationCaller, { kind: 'staff' }>,
  comment: Comment,
  reason: string,
  legalHold: Awaited<ReturnType<ModerationPorts['legalReviews']['findOpenForComment']>>,
  now: string,
): Promise<ModerateCommentResult> {
  if (legalHold === null) {
    return moderationFailure(
      'CONFLICT_ALREADY_DECIDED',
      'COMMENT_NOT_HELD',
      'That comment is not under an open legal review.',
    );
  }

  let actions: Awaited<ReturnType<ModerationPorts['moderationActions']['listForComment']>>;
  try {
    actions = await deps.moderationActions.listForComment(comment.id);
  } catch {
    return moderationFailure(
      'SERVICE_DEGRADED',
      'MODERATION_STORE_UNAVAILABLE',
      'The comment’s history could not be read, so the hold was not released.',
    );
  }

  const written = await recordAction(deps, {
    commentId: comment.id,
    moderatorId: caller.staffId,
    action: 'release_from_legal',
    reason,
    reviewStatus: reviewStatusForAction('release_from_legal'),
    occurredAt: now,
    resultingCommentStatus: commentStatusBeforeHold(actions),
  });
  if (!written.ok) return written;

  try {
    await deps.legalReviews.release({
      reviewId: legalHold.reviewId,
      commentId: comment.id,
      releasedById: caller.staffId,
      releasedAt: now,
    });
  } catch {
    return moderationFailure(
      'SERVICE_DEGRADED',
      'LEGAL_REVIEW_RELEASE_FAILED',
      'The comment was released, but the legal case could not be closed. Try again.',
    );
  }

  const refusedAudit = await appendModerationAudit(deps, {
    actorId: caller.staffId,
    actorRole: 'moderator',
    action: 'legal.released',
    entityType: 'Comment',
    entityId: comment.id,
    reason: 'Released from legal review.',
    occurredAt: now,
    ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
  });
  if (refusedAudit !== null) return refusedAudit;

  await invalidateSubmissionPage(deps, comment.submissionId);
  return recordedResult(written.write.action, written.write.comment.status);
}

/** Writes the action and the comment status, reporting a store that would not take them. */
async function recordAction(
  deps: ModerationPorts,
  input: {
    readonly commentId: string;
    readonly moderatorId: string;
    readonly action: ModerationActionKind;
    readonly ruleId?: string;
    readonly reason: string;
    readonly reviewStatus: ModerationReviewStatus;
    readonly occurredAt: string;
    readonly resultingCommentStatus: CommentStatus;
    readonly resolvesActionId?: string;
  },
): Promise<
  | { readonly ok: true; readonly write: ModerationActionWrite }
  | Extract<ModerateCommentResult, { ok: false }>
> {
  try {
    const write = await deps.moderationActions.record({
      id: deps.identifiers.next('mda'),
      commentId: input.commentId,
      moderatorId: input.moderatorId,
      action: input.action,
      ...(input.ruleId === undefined ? {} : { ruleId: input.ruleId }),
      reason: input.reason,
      reviewStatus: input.reviewStatus,
      occurredAt: input.occurredAt,
      resultingCommentStatus: input.resultingCommentStatus,
      ...(input.resolvesActionId === undefined ? {} : { resolvesActionId: input.resolvesActionId }),
    });
    return { ok: true, write };
  } catch {
    return moderationFailure(
      'SERVICE_DEGRADED',
      'MODERATION_STORE_UNAVAILABLE',
      'The action could not be recorded. Try again in a moment.',
    );
  }
}

/** Narrows the recorded action back into the `C-050` answer. */
function recordedResult(
  action: ModerationAction,
  commentStatus: CommentStatus,
): ModerationRecorded {
  return {
    ok: true,
    moderationAction: {
      id: action.id,
      commentId: action.commentId,
      moderatorId: action.moderatorId,
      action: action.action,
      ...(action.ruleId === undefined ? {} : { ruleId: action.ruleId }),
      reason: action.reason,
      reviewStatus: action.reviewStatus,
      occurredAt: action.occurredAt,
    },
    comment: { id: action.commentId, status: commentStatus },
  };
}

/** Whether the comment has an appeal awaiting a decision; `null` when the store could not answer. */
async function liveAppealsOn(deps: ModerationPorts, commentId: string): Promise<boolean | null> {
  try {
    return hasLiveAppeal(await deps.appeals.listForComment(commentId));
  } catch {
    return null;
  }
}
