/**
 * The author's appeal against a removal (`C-021`, `FEAT-011`, `EVT-025`).
 *
 * An appeal is the author's own; a second member cannot raise one on their comment. It is created `open`
 * and queued to the external reviewer with a five-day decision date. It never restores the comment and
 * never decides the case: only `C-052` reverses a removal (`screens/17-moderation-log.md`).
 */
import {
  moderationFailure,
  type AppealCreated,
  type CreateAppealResult,
  type ModerationCaller,
  type ModerationFieldReason,
} from '../entities.ts';
import type { Rule } from '../../discourse/entities.ts';
import {
  APPEAL_REASON_MAX_LENGTH,
  analyticsRuleCode,
  hasLiveAppeal,
  isCommentId,
  latestRemoval,
  readRequiredText,
  decideByOf,
} from '../policies.ts';
import type { ModerationPorts } from '../ports.ts';
import {
  appendModerationAudit,
  emitModerationAnalytics,
  fingerprintOf,
  lookupReplay,
  nowIso,
  recordAnswer,
  requireMemberSession,
  reusedKeyFailure,
} from './support.ts';

/** The `C-021` request. */
export interface CreateAppealInput {
  readonly commentId: string;
  readonly reason: string;
  /** The transport's `Idempotency-Key`, which `C-001` requires on a state-changing call. */
  readonly idempotencyKey?: string;
}

function isAppealCreated(value: unknown): value is AppealCreated {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  const appeal = record['appeal'];
  return (
    record['ok'] === true &&
    typeof appeal === 'object' &&
    appeal !== null &&
    typeof (appeal as Record<string, unknown>)['id'] === 'string'
  );
}

/**
 * Creates the caller's appeal against a removed comment.
 *
 * @param caller - The member appealing.
 * @param deps - The comment, moderation-log, rule, appeal, notice, audit, analytics, clock and identifier
 *   ports.
 * @param input - The comment identifier, the stated reason and the transport's idempotency key.
 */
export async function createAppeal(
  caller: ModerationCaller,
  deps: ModerationPorts,
  input: CreateAppealInput,
): Promise<CreateAppealResult> {
  const refused = requireMemberSession(caller);
  if (refused !== null) return refused;
  if (caller.kind !== 'member') {
    // `requireMemberSession` admits only a member session; this branch satisfies the narrowing.
    return moderationFailure(
      'FORBIDDEN_ROLE',
      'MEMBER_SESSION_REQUIRED',
      'An appeal is raised by the comment author.',
    );
  }

  const fields: Record<string, ModerationFieldReason> = {};
  if (!isCommentId(input.commentId)) fields['commentId'] = 'PATTERN_MISMATCH';
  const reason = readRequiredText(input.reason, 'reason', APPEAL_REASON_MAX_LENGTH);
  if (!reason.ok) fields[reason.field] = reason.reason;
  if (Object.keys(fields).length > 0 || !reason.ok) {
    return moderationFailure(
      'VALIDATION_FAILED',
      'APPEAL_INVALID',
      'Check the appeal before submitting it.',
      fields,
    );
  }

  const fingerprint = fingerprintOf([input.commentId, reason.value]);
  if (input.idempotencyKey !== undefined) {
    const replay = await lookupReplay(deps, input.idempotencyKey, fingerprint, isAppealCreated);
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
      'That comment could not be read, so no appeal was created.',
    );
  }
  if (comment === null) {
    return moderationFailure('NOT_FOUND', 'COMMENT_NOT_FOUND', 'That comment does not exist.');
  }
  if (comment.authorId !== caller.memberId) {
    return moderationFailure(
      'FORBIDDEN_ROLE',
      'APPEAL_BY_ANOTHER_MEMBER',
      'An appeal is raised by the author of the comment.',
    );
  }
  if (comment.status !== 'removed') {
    return moderationFailure(
      'POLICY_VIOLATION',
      'COMMENT_NOT_REMOVED',
      'Only a removed comment can be appealed.',
    );
  }

  let existing: Awaited<ReturnType<ModerationPorts['appeals']['listForComment']>>;
  try {
    existing = await deps.appeals.listForComment(comment.id);
  } catch {
    return moderationFailure(
      'SERVICE_DEGRADED',
      'APPEAL_STORE_UNAVAILABLE',
      'That removal could not be checked, so no appeal was created.',
    );
  }
  if (hasLiveAppeal(existing)) {
    return moderationFailure(
      'CONFLICT_ALREADY_DECIDED',
      'APPEAL_ALREADY_OPEN',
      'This removal already has an appeal awaiting the reviewer.',
    );
  }
  if (existing.length > 0) {
    return moderationFailure(
      'CONFLICT_ALREADY_DECIDED',
      'APPEAL_ALREADY_DECIDED',
      'This removal has already been appealed.',
    );
  }

  const now = nowIso(deps);
  const rule = await readRemovalRule(deps, comment.id);

  let appeal: Awaited<ReturnType<ModerationPorts['appeals']['create']>>;
  try {
    appeal = await deps.appeals.create({
      id: deps.identifiers.next('apl'),
      commentId: comment.id,
      memberId: caller.memberId,
      reason: reason.value,
      status: 'open',
      createdAt: now,
    });
  } catch {
    return moderationFailure(
      'SERVICE_DEGRADED',
      'APPEAL_STORE_UNAVAILABLE',
      'Your appeal could not be recorded. Try again in a moment.',
    );
  }

  const refusedAudit = await appendModerationAudit(deps, {
    actorId: caller.memberId,
    actorRole: 'member',
    action: 'appeal.submitted',
    entityType: 'Appeal',
    entityId: appeal.id,
    reason:
      rule === null
        ? 'Appeal against a removal with no cited rule.'
        : `Removal appealed under ${rule.code}.`,
    occurredAt: now,
    ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
  });
  if (refusedAudit !== null) return refusedAudit;

  await emitModerationAnalytics(deps, [
    {
      name: 'appeal_submitted',
      properties: { rule_code: analyticsRuleCode(rule === null ? null : rule.code) },
      subject: { kind: 'member', memberId: caller.memberId },
    },
  ]);

  const answer: AppealCreated = {
    ok: true,
    appeal: {
      id: appeal.id,
      commentId: appeal.commentId,
      memberId: appeal.memberId,
      reason: appeal.reason,
      status: 'open',
      createdAt: appeal.createdAt,
    },
    decisionDueAt: decideByOf(appeal.createdAt),
  };
  if (input.idempotencyKey !== undefined) {
    await recordAnswer(deps, input.idempotencyKey, fingerprint, answer, now);
  }
  return answer;
}

/**
 * Reads the rule the removal cited, for the event's `rule_code` and the audit statement.
 *
 * A removal recorded without a rule has no code, and the event names that fact rather than inventing
 * one. A store that cannot answer leaves the code absent; the appeal itself stands.
 */
async function readRemovalRule(deps: ModerationPorts, commentId: string): Promise<Rule | null> {
  let actions: Awaited<ReturnType<ModerationPorts['moderationActions']['listForComment']>>;
  try {
    actions = await deps.moderationActions.listForComment(commentId);
  } catch {
    return null;
  }
  const removal = latestRemoval(actions);
  if (removal === null || removal.ruleId === undefined) return null;
  try {
    return await deps.rules.findById(removal.ruleId);
  } catch {
    return null;
  }
}
