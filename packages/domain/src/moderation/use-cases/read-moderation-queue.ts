/**
 * The moderation queue read (`C-049`, `FEAT-011`, `screens/17-moderation-log.md`).
 *
 * Every removal awaiting review is queued with the rule cited in full, the moderator and the removed
 * text, whether or not the author has appealed. The queue is ordered by the five-day window, so the
 * oldest case is the one the reviewer owes a decision on first, and the header prints how many cases are
 * already past it. The external reviewer reads every case; a moderator calling the same entry receives
 * only the removals they performed, which is the moderator's own removal log.
 *
 * The reader's projection carries no member identifier, name or telephone number: a comment is named by
 * its own identifier and its text, and the actor named is the staff moderator (`C-049`).
 */
import {
  moderationFailure,
  type ModerationCaller,
  type ModerationCaseRow,
  type ModerationFieldReason,
  type ReadModerationQueueResult,
} from '../entities.ts';
import {
  MODERATION_REVIEW_STATUSES,
  type ModerationReviewStatus,
} from '../../discourse/entities.ts';
import type { ModerationCaseRecord, ModerationPorts } from '../ports.ts';
import {
  readEnumFilter,
  readIncludeDecided,
  readQueueCursor,
  readQueueLimit,
} from '../policies.ts';
import { nowIso, requireModerationReader } from './support.ts';

/** The `C-049` query, as the route handler receives it. */
export interface ReadModerationQueueInput {
  readonly reviewStatus?: unknown;
  readonly includeDecided?: unknown;
  readonly cursor?: unknown;
  readonly limit?: unknown;
}

/**
 * Reads one page of the queue.
 *
 * @param caller - The staff session reading.
 * @param deps - The moderation log, comment, rule and appeal ports.
 * @param input - The review-state filter, the decided-case switch and the page.
 */
export async function readModerationQueue(
  caller: ModerationCaller,
  deps: ModerationPorts,
  input: ReadModerationQueueInput = {},
): Promise<ReadModerationQueueResult> {
  const refused = requireModerationReader(caller);
  if (refused !== null) return refused;
  if (caller.kind !== 'staff') {
    // `requireModerationReader` admits only staff sessions; this branch satisfies the narrowing.
    return moderationFailure('FORBIDDEN_ROLE', 'ROLE_NOT_PERMITTED', 'This surface needs staff.');
  }

  const reviewStatus = readEnumFilter(
    input.reviewStatus,
    'reviewStatus',
    MODERATION_REVIEW_STATUSES,
  );
  const includeDecided = readIncludeDecided(input.includeDecided);
  const limit = readQueueLimit(input.limit);
  const fields: Record<string, ModerationFieldReason> = {};
  if (!reviewStatus.ok) fields[reviewStatus.field] = reviewStatus.reason;
  if (!includeDecided.ok) fields[includeDecided.field] = includeDecided.reason;
  if (!limit.ok) fields[limit.field] = limit.reason;
  if (Object.keys(fields).length > 0 || !reviewStatus.ok || !includeDecided.ok || !limit.ok) {
    return moderationFailure(
      'VALIDATION_FAILED',
      'MODERATION_QUEUE_QUERY_INVALID',
      'Check the queue filters and try again.',
      fields,
    );
  }

  // A removal starts `open`; the default read is the reviewer's outstanding work. `reviewStatus` wins
  // when it is given, and `includeDecided` widens the read only when no state is named.
  const statusFilter: ModerationReviewStatus | undefined =
    reviewStatus.value ?? (includeDecided.value ? undefined : 'open');
  const cursor = readQueueCursor(input.cursor);

  let page: Awaited<ReturnType<ModerationPorts['moderationActions']['readQueue']>>;
  try {
    page = await deps.moderationActions.readQueue({
      ...(statusFilter === undefined ? {} : { reviewStatus: statusFilter }),
      includeDecided: includeDecided.value,
      ...(caller.role === 'moderator' ? { moderatorId: caller.staffId } : {}),
      ...(cursor === null ? {} : { cursor }),
      limit: limit.value,
      at: nowIso(deps),
    });
  } catch {
    return moderationFailure(
      'SERVICE_DEGRADED',
      'MODERATION_QUEUE_UNAVAILABLE',
      'The moderation log could not be read. The last successful read and its time are shown instead.',
    );
  }

  return {
    ok: true,
    openCount: page.openCount,
    pastFiveDaysCount: page.pastFiveDaysCount,
    cases: page.cases.map(projectCase),
    nextCursor: page.nextCursor,
  };
}

/** Projects one joined case into the `C-049` row, keeping every field and inventing none. */
function projectCase(record: ModerationCaseRecord): ModerationCaseRow {
  const { moderationAction, comment, rule, appeal } = record;
  return {
    moderationActionId: moderationAction.id,
    commentId: comment.id,
    commentBody: comment.body,
    routingFlag: comment.routingFlag ?? null,
    action: moderationAction.action,
    rule:
      rule === null ? null : { id: rule.id, code: rule.code, title: rule.title, text: rule.text },
    moderatorDisplayName: record.moderatorDisplayName,
    occurredAt: moderationAction.occurredAt,
    reviewStatus: moderationAction.reviewStatus,
    appeal:
      appeal === null ? null : { id: appeal.id, reason: appeal.reason, status: appeal.status },
    assignedReviewerId: moderationAction.assignedReviewerId ?? null,
  };
}
