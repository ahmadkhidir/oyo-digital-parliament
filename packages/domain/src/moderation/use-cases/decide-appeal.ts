/**
 * The reviewer's decision on an appeal, and the case reassignment (`C-052`, `FEAT-011`, `EVT-023`,
 * `EVT-024`).
 *
 * Only the external reviewer may decide: a campaign role cannot overturn a reviewer's reversal. An upheld
 * removal keeps the comment removed; a reversal restores it with the note that it was removed and restored
 * and closes the appeal; a reassignment leaves the case open in the second reviewer's queue so the delay
 * is visible. A removal that cited no rule is invalid on review and is restored automatically, whatever
 * decision was asked for (`C-052`, `C-073`).
 *
 * The author is told through the outbound queue (`C-076` `appeal_decided`). A queue that refuses never
 * undoes a decision that has already been recorded.
 */
import {
  moderationFailure,
  type AppealDecision,
  type DecideAppealResult,
  type ModerationCaller,
  type ModerationFieldReason,
} from '../entities.ts';
import type {
  Appeal,
  Comment,
  ModerationAction,
  ModerationReviewStatus,
} from '../../discourse/entities.ts';
import {
  OUTCOME_REASON_MAX_LENGTH,
  RESTORATION_NOTE,
  analyticsRuleCode,
  isAppealId,
  isStaffId,
  readOptionalText,
  removalWithoutRule,
} from '../policies.ts';
import type { ModerationPorts } from '../ports.ts';
import {
  appendModerationAudit,
  emitModerationAnalytics,
  fingerprintOf,
  invalidateSubmissionPage,
  lookupReplay,
  nowIso,
  recordAnswer,
  requireReviewer,
  reusedKeyFailure,
} from './support.ts';
import {
  DEFAULT_NOTIFICATION_RETRY_POLICY,
  firstAttemptAt,
  type OutboundNotification,
} from '../../notifications/index.ts';

/** The three decisions `C-052` accepts. */
export const APPEAL_DECISIONS = ['upheld', 'reversed', 'reassigned'] as const;
export type AppealDecisionStatus = (typeof APPEAL_DECISIONS)[number];

/** The `C-052` request. */
export interface DecideAppealInput {
  readonly appealId: string;
  readonly status: string;
  /** Required for `upheld` and `reversed`; the reason the decision reads. */
  readonly outcomeReason?: string | null;
  /** Required for `reassigned`; the second reviewer the case moves to. */
  readonly assignedReviewerId?: string | null;
  /** The transport's `Idempotency-Key`, which `C-001` requires on a state-changing call. */
  readonly idempotencyKey?: string;
}

/** The validated request, or the fields that stopped it. */
type ParsedDecision =
  | {
      readonly ok: true;
      readonly status: AppealDecisionStatus;
      readonly outcomeReason?: string;
      readonly assignedReviewerId?: string;
    }
  | { readonly ok: false; readonly fields: Readonly<Record<string, ModerationFieldReason>> };

function isAppealDecision(value: unknown): value is AppealDecision {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    record['ok'] === true &&
    typeof record['appeal'] === 'object' &&
    record['appeal'] !== null &&
    typeof record['moderationAction'] === 'object' &&
    record['moderationAction'] !== null
  );
}

/**
 * Decides one appeal.
 *
 * @param caller - The external reviewer deciding.
 * @param deps - The appeal, moderation-log, comment, rule, subject, submission, notice, cache, audit,
 *   analytics, clock and identifier ports.
 * @param input - The appeal, the decision, the reason and the second reviewer where the case moves.
 */
export async function decideAppeal(
  caller: ModerationCaller,
  deps: ModerationPorts,
  input: DecideAppealInput,
): Promise<DecideAppealResult> {
  const refused = requireReviewer(caller);
  if (refused !== null) return refused;
  if (caller.kind !== 'staff') {
    // `requireReviewer` admits only the external reviewer session; this branch satisfies the narrowing.
    return moderationFailure(
      'FORBIDDEN_ROLE',
      'ROLE_NOT_PERMITTED',
      'This surface needs the external reviewer session.',
    );
  }

  const parsed = readDecision(input);
  if (!parsed.ok) {
    return moderationFailure(
      'VALIDATION_FAILED',
      'APPEAL_DECISION_INVALID',
      'Check the decision before recording it.',
      parsed.fields,
    );
  }

  const fingerprint = fingerprintOf([
    input.appealId,
    parsed.status,
    parsed.outcomeReason ?? null,
    parsed.assignedReviewerId ?? null,
  ]);
  if (input.idempotencyKey !== undefined) {
    const replay = await lookupReplay(deps, input.idempotencyKey, fingerprint, isAppealDecision);
    if (replay.kind === 'mismatch') return reusedKeyFailure();
    if (replay.kind === 'replay') return replay.result;
  }

  let appeal: Awaited<ReturnType<ModerationPorts['appeals']['findById']>>;
  try {
    appeal = await deps.appeals.findById(input.appealId);
  } catch {
    return moderationFailure(
      'SERVICE_DEGRADED',
      'APPEAL_STORE_UNAVAILABLE',
      'That appeal could not be read, so no decision was recorded.',
    );
  }
  if (appeal === null) {
    return moderationFailure('NOT_FOUND', 'APPEAL_NOT_FOUND', 'That appeal does not exist.');
  }
  if (appeal.status !== 'open' && appeal.status !== 'reassigned') {
    return moderationFailure(
      'CONFLICT_ALREADY_DECIDED',
      'APPEAL_ALREADY_DECIDED',
      'That appeal has already been decided.',
    );
  }

  let comment: Awaited<ReturnType<ModerationPorts['comments']['findById']>>;
  try {
    comment = await deps.comments.findById(appeal.commentId);
  } catch {
    return moderationFailure(
      'SERVICE_DEGRADED',
      'COMMENT_STORE_UNAVAILABLE',
      'The comment this appeal concerns could not be read, so no decision was recorded.',
    );
  }
  if (comment === null) {
    // A comment is never deleted, so a missing row is a store fault rather than an empty case.
    return moderationFailure(
      'SERVICE_DEGRADED',
      'APPEAL_COMMENT_MISSING',
      'The comment this appeal concerns is missing, so the case cannot be decided.',
    );
  }

  // A comment under an open legal review is not a removal the reviewer can decide: the screen says it is
  // not counted as a removal until the legal reviewer rules, and a decision now would lift the hold
  // through the comment status (`screens/17-moderation-log.md`, `C-050`).
  let legalHold: Awaited<ReturnType<ModerationPorts['legalReviews']['findOpenForComment']>>;
  try {
    legalHold = await deps.legalReviews.findOpenForComment(comment.id);
  } catch {
    return moderationFailure(
      'SERVICE_DEGRADED',
      'LEGAL_REVIEW_STORE_UNAVAILABLE',
      'The legal state of this comment could not be read, so no decision was recorded.',
    );
  }
  if (legalHold !== null) {
    return moderationFailure(
      'LEGAL_HOLD',
      'COMMENT_UNDER_LEGAL_REVIEW',
      'This comment is under legal review; the legal reviewer decides it before the appeal.',
      {},
      { reviewDate: legalHold.reviewAt },
    );
  }

  let action: Awaited<ReturnType<ModerationPorts['moderationActions']['findOpenForComment']>>;
  try {
    action = await deps.moderationActions.findOpenForComment(comment.id);
  } catch {
    return moderationFailure(
      'SERVICE_DEGRADED',
      'MODERATION_STORE_UNAVAILABLE',
      'The removal this appeal concerns could not be read, so no decision was recorded.',
    );
  }
  if (action === null) {
    return moderationFailure(
      'CONFLICT_ALREADY_DECIDED',
      'REMOVAL_NOT_OPEN',
      'That removal is no longer awaiting review.',
    );
  }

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
      'A conflict could not be checked, so no decision was recorded.',
    );
  }
  if (isSubject) {
    return moderationFailure(
      'POLICY_VIOLATION',
      'REVIEWER_CONFLICT',
      'You are the subject of this comment, so the case must be reassigned to another reviewer.',
    );
  }

  const now = nowIso(deps);

  let result: DecideAppealResult;
  if (removalWithoutRule(action)) {
    result = await invalidateRemoval(deps, caller, appeal, comment, action, parsed, now);
  } else if (parsed.status === 'upheld') {
    result = await uphold(deps, caller, appeal, comment, action, parsed.outcomeReason ?? '', now);
  } else if (parsed.status === 'reversed') {
    result = await reverse(deps, caller, appeal, comment, action, parsed.outcomeReason ?? '', now);
  } else {
    const assignedReviewerId = parsed.assignedReviewerId;
    if (assignedReviewerId === undefined) {
      return moderationFailure(
        'VALIDATION_FAILED',
        'APPEAL_DECISION_INVALID',
        'A reassignment needs the reviewer the case moves to.',
        { assignedReviewerId: 'REQUIRED' },
      );
    }
    result = await reassign(deps, caller, appeal, comment, action, assignedReviewerId, now);
  }

  if (result.ok && input.idempotencyKey !== undefined) {
    await recordAnswer(deps, input.idempotencyKey, fingerprint, result, now);
  }
  return result;
}

/** Validates the decision's fields before the case is touched (`C-052`). */
function readDecision(input: DecideAppealInput): ParsedDecision {
  const fields: Record<string, ModerationFieldReason> = {};
  if (!isAppealId(input.appealId)) fields['appealId'] = 'PATTERN_MISMATCH';

  const status = (APPEAL_DECISIONS as readonly string[]).includes(input.status)
    ? (input.status as AppealDecisionStatus)
    : null;
  if (input.status === undefined || input.status === null || input.status === '') {
    fields['status'] = 'REQUIRED';
  } else if (status === null) {
    fields['status'] = 'ENUM_MISMATCH';
  }

  const outcomeReason = readOptionalText(
    input.outcomeReason,
    'outcomeReason',
    OUTCOME_REASON_MAX_LENGTH,
  );
  if (!outcomeReason.ok) {
    fields[outcomeReason.field] = outcomeReason.reason;
  } else if (
    (status === 'upheld' || status === 'reversed') &&
    (outcomeReason.value === undefined || outcomeReason.value.trim() === '')
  ) {
    fields['outcomeReason'] = 'REQUIRED';
  }

  const assignedReviewerId = input.assignedReviewerId ?? undefined;
  const hasAssignee = typeof assignedReviewerId === 'string' && assignedReviewerId.trim() !== '';
  if (status === 'reassigned' && !hasAssignee) {
    fields['assignedReviewerId'] = 'REQUIRED';
  } else if (hasAssignee && !isStaffId(assignedReviewerId)) {
    fields['assignedReviewerId'] = 'PATTERN_MISMATCH';
  }

  if (Object.keys(fields).length > 0) return { ok: false, fields };
  if (status === null) return { ok: false, fields };
  const reasonValue = outcomeReason.ok ? outcomeReason.value : undefined;
  return {
    ok: true,
    status,
    ...(reasonValue === undefined ? {} : { outcomeReason: reasonValue }),
    ...(hasAssignee ? { assignedReviewerId } : {}),
  };
}

/** A removal that cited no rule is invalid and is restored automatically (`C-052`). */
async function invalidateRemoval(
  deps: ModerationPorts,
  caller: Extract<ModerationCaller, { kind: 'staff' }>,
  appeal: Appeal,
  comment: Comment,
  action: ModerationAction,
  parsed: Extract<ParsedDecision, { ok: true }>,
  now: string,
): Promise<DecideAppealResult> {
  const reason = parsed.outcomeReason ?? 'The removal cited no rule, so it was restored.';

  const written = await recordReview(deps, {
    actionId: action.id,
    reviewStatus: 'invalid',
    reviewerId: caller.staffId,
    reviewReason: reason,
    reviewedAt: now,
    resultingCommentStatus: 'restored',
  });
  if (written === null) return storeUnavailable();

  const decided = await decideAppealRow(deps, appeal.id, 'reversed', caller.staffId, reason, now);
  if (decided === null) return storeUnavailable();

  const refusedAudit = await appendModerationAudit(deps, {
    actorId: caller.staffId,
    actorRole: 'external_reviewer',
    action: 'comment.restored',
    entityType: 'Comment',
    entityId: comment.id,
    reason: 'Removal had no cited rule; restored.',
    occurredAt: now,
    ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
  });
  if (refusedAudit !== null) return refusedAudit;

  await emitModerationAnalytics(deps, [
    {
      name: 'removal_invalidated',
      // `C-050` records a removal only for the moderator role, so the invalid removal was a moderator's.
      properties: { moderator_role: 'moderator' },
      subject: { kind: 'staff', staffId: caller.staffId },
    },
  ]);
  await queueAuthorNotice(deps, {
    appealId: appeal.id,
    memberId: appeal.memberId,
    submissionId: comment.submissionId,
    at: now,
  });
  await invalidateSubmissionPage(deps, comment.submissionId);

  return decisionResult(decided, written.action, written.comment);
}

/** `upheld`: the removal stands and the reason is recorded (`C-052`). */
async function uphold(
  deps: ModerationPorts,
  caller: Extract<ModerationCaller, { kind: 'staff' }>,
  appeal: Appeal,
  comment: Comment,
  action: ModerationAction,
  outcomeReason: string,
  now: string,
): Promise<DecideAppealResult> {
  const written = await recordReview(deps, {
    actionId: action.id,
    reviewStatus: 'upheld',
    reviewerId: caller.staffId,
    reviewReason: outcomeReason,
    reviewedAt: now,
  });
  if (written === null) return storeUnavailable();

  const decided = await decideAppealRow(
    deps,
    appeal.id,
    'upheld',
    caller.staffId,
    outcomeReason,
    now,
  );
  if (decided === null) return storeUnavailable();

  const refusedAudit = await appendModerationAudit(deps, {
    actorId: caller.staffId,
    actorRole: 'external_reviewer',
    action: 'appeal.decided',
    entityType: 'Appeal',
    entityId: appeal.id,
    reason: 'Removal upheld by the reviewer.',
    occurredAt: now,
    ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
  });
  if (refusedAudit !== null) return refusedAudit;

  await queueAuthorNotice(deps, {
    appealId: appeal.id,
    memberId: appeal.memberId,
    submissionId: comment.submissionId,
    at: now,
  });

  return decisionResult(decided, written.action, written.comment);
}

/** `reversed`: the comment is restored, the appeal closes and the author is told (`C-052`, `EVT-023`). */
async function reverse(
  deps: ModerationPorts,
  caller: Extract<ModerationCaller, { kind: 'staff' }>,
  appeal: Appeal,
  comment: Comment,
  action: ModerationAction,
  outcomeReason: string,
  now: string,
): Promise<DecideAppealResult> {
  const written = await recordReview(deps, {
    actionId: action.id,
    reviewStatus: 'reversed',
    reviewerId: caller.staffId,
    reviewReason: outcomeReason,
    reviewedAt: now,
    resultingCommentStatus: 'restored',
  });
  if (written === null) return storeUnavailable();

  const decided = await decideAppealRow(
    deps,
    appeal.id,
    'reversed',
    caller.staffId,
    outcomeReason,
    now,
  );
  if (decided === null) return storeUnavailable();

  const refusedAudit = await appendModerationAudit(deps, {
    actorId: caller.staffId,
    actorRole: 'external_reviewer',
    action: 'comment.restored',
    entityType: 'Comment',
    entityId: comment.id,
    reason: 'Removal reversed by the reviewer.',
    occurredAt: now,
    ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
  });
  if (refusedAudit !== null) return refusedAudit;

  await emitModerationAnalytics(deps, [
    {
      name: 'comment_restored',
      properties: { rule_code: analyticsRuleCode(await readRuleCode(deps, action)) },
      subject: { kind: 'staff', staffId: caller.staffId },
    },
  ]);
  await queueAuthorNotice(deps, {
    appealId: appeal.id,
    memberId: appeal.memberId,
    submissionId: comment.submissionId,
    at: now,
  });
  await invalidateSubmissionPage(deps, comment.submissionId);

  return decisionResult(decided, written.action, written.comment);
}

/** `reassigned`: the case moves to the named second reviewer and stays open (`C-052`). */
async function reassign(
  deps: ModerationPorts,
  caller: Extract<ModerationCaller, { kind: 'staff' }>,
  appeal: Appeal,
  comment: Comment,
  action: ModerationAction,
  assignedReviewerId: string,
  now: string,
): Promise<DecideAppealResult> {
  let moved: Awaited<ReturnType<ModerationPorts['moderationActions']['assign']>>;
  let reassigned: Awaited<ReturnType<ModerationPorts['appeals']['reassign']>>;
  try {
    moved = await deps.moderationActions.assign({ actionId: action.id, assignedReviewerId });
    reassigned = await deps.appeals.reassign({ appealId: appeal.id, assignedReviewerId });
  } catch {
    return storeUnavailable();
  }

  const refusedAudit = await appendModerationAudit(deps, {
    actorId: caller.staffId,
    actorRole: 'external_reviewer',
    action: 'appeal.reassigned',
    entityType: 'Appeal',
    entityId: appeal.id,
    reason: 'Case reassigned to another reviewer.',
    occurredAt: now,
    ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
  });
  if (refusedAudit !== null) return refusedAudit;

  return decisionResult(reassigned, moved, comment);
}

/** Records the action's review state and the comment status it produces, as one write. */
async function recordReview(
  deps: ModerationPorts,
  input: {
    readonly actionId: string;
    readonly reviewStatus: Extract<ModerationReviewStatus, 'upheld' | 'reversed' | 'invalid'>;
    readonly reviewerId: string;
    readonly reviewReason: string;
    readonly reviewedAt: string;
    readonly resultingCommentStatus?: 'restored';
  },
): Promise<Awaited<ReturnType<ModerationPorts['moderationActions']['recordReview']>> | null> {
  try {
    return await deps.moderationActions.recordReview({
      actionId: input.actionId,
      reviewStatus: input.reviewStatus,
      reviewerId: input.reviewerId,
      reviewReason: input.reviewReason,
      reviewedAt: input.reviewedAt,
      ...(input.resultingCommentStatus === undefined
        ? {}
        : { resultingCommentStatus: input.resultingCommentStatus }),
    });
  } catch {
    return null;
  }
}

/** Writes the appeal's decision row; `null` when the store refused. */
async function decideAppealRow(
  deps: ModerationPorts,
  appealId: string,
  status: 'upheld' | 'reversed',
  reviewerId: string,
  outcomeReason: string,
  now: string,
): Promise<Appeal | null> {
  try {
    return await deps.appeals.decide({
      appealId,
      status,
      reviewerId,
      outcomeReason,
      decidedAt: now,
    });
  } catch {
    return null;
  }
}

/** Reads the cited rule's code for `EVT-023`; an unreadable rule is reported as none cited. */
async function readRuleCode(
  deps: ModerationPorts,
  action: ModerationAction,
): Promise<string | null> {
  if (action.ruleId === undefined) return null;
  try {
    const rule = await deps.rules.findById(action.ruleId);
    return rule === null ? null : rule.code;
  } catch {
    return null;
  }
}

/** Puts the author's outcome notice on the outbound queue (`C-076`); a refusal never fails the decision. */
async function queueAuthorNotice(
  deps: ModerationPorts,
  input: {
    readonly appealId: string;
    readonly memberId: string;
    readonly submissionId: string;
    readonly at: string;
  },
): Promise<void> {
  let reference: string;
  try {
    const submission = await deps.submissions.findById(input.submissionId);
    if (submission === null) return;
    reference = submission.reference;
  } catch {
    return;
  }
  const record: OutboundNotification = {
    id: deps.identifiers.next('ntf'),
    channel: 'sms',
    template: 'appeal_decided',
    recipient: { kind: 'member', id: input.memberId },
    // `C-076` restricts the payload to the template's key; never the reviewer's reason text.
    payload: { reference },
    dedupeKey: `appeal:${input.appealId}`,
    state: 'queued',
    attempts: 0,
    nextAttemptAt: firstAttemptAt(input.at, DEFAULT_NOTIFICATION_RETRY_POLICY),
    createdAt: input.at,
  };
  try {
    await deps.notices.enqueue(record);
  } catch {
    // The decision stands; the queue is the emitter's to repair (`C-076`).
  }
}

/** The `C-052` answer, with the restoration note the schema does not store. */
function decisionResult(
  appeal: Appeal,
  action: ModerationAction,
  comment: Comment,
): AppealDecision {
  return {
    ok: true,
    appeal: {
      id: appeal.id,
      status: appeal.status,
      ...(appeal.reviewerId === undefined ? {} : { reviewerId: appeal.reviewerId }),
      ...(appeal.assignedReviewerId === undefined
        ? {}
        : { assignedReviewerId: appeal.assignedReviewerId }),
      ...(appeal.outcomeReason === undefined ? {} : { outcomeReason: appeal.outcomeReason }),
      ...(appeal.decidedAt === undefined ? {} : { decidedAt: appeal.decidedAt }),
    },
    moderationAction: {
      id: action.id,
      reviewStatus: action.reviewStatus,
      ...(action.assignedReviewerId === undefined
        ? {}
        : { assignedReviewerId: action.assignedReviewerId }),
      ...(action.reviewedAt === undefined ? {} : { reviewedAt: action.reviewedAt }),
    },
    comment: {
      id: comment.id,
      status: comment.status,
      ...(comment.status === 'restored' ? { restorationNote: RESTORATION_NOTE } : {}),
    },
  };
}

/** The refusal for a store that would not take the decision. */
function storeUnavailable(): DecideAppealResult {
  return moderationFailure(
    'SERVICE_DEGRADED',
    'MODERATION_STORE_UNAVAILABLE',
    'The decision could not be recorded. Try again in a moment.',
  );
}
