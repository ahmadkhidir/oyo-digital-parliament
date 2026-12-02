/**
 * The appeal queue read (`C-051`, `FEAT-011`, `screens/17-moderation-log.md`).
 *
 * Appeals from authors are queued to the external reviewer, who decides within five days. The queue is
 * ordered by that window so the oldest appeal is decided first, and the header prints how many are
 * already overdue, because silence past the fifth day is itself a fact the screen publishes.
 *
 * The reviewer sees the author's reason and the removal it concerns, and never a member identifier, real
 * name, telephone number or ward outside the submission (`C-051`).
 */
import {
  moderationFailure,
  type AppealCaseRow,
  type ModerationCaller,
  type ModerationFieldReason,
  type ReadAppealQueueResult,
} from '../entities.ts';
import { APPEAL_STATUSES, type AppealStatus } from '../../discourse/entities.ts';
import { decideByOf, readEnumFilter, readQueueCursor, readQueueLimit } from '../policies.ts';
import type { AppealCaseRecord, ModerationPorts } from '../ports.ts';
import { nowIso, requireReviewer } from './support.ts';

/** The `C-051` query, as the route handler receives it. */
export interface ReadAppealQueueInput {
  readonly status?: unknown;
  readonly cursor?: unknown;
  readonly limit?: unknown;
}

/**
 * Reads one page of the reviewer's appeal queue.
 *
 * @param caller - The external reviewer reading.
 * @param deps - The appeal and moderation-log ports.
 * @param input - The status filter and the page.
 */
export async function readAppealQueue(
  caller: ModerationCaller,
  deps: ModerationPorts,
  input: ReadAppealQueueInput = {},
): Promise<ReadAppealQueueResult> {
  const refused = requireReviewer(caller);
  if (refused !== null) return refused;

  const status = readEnumFilter(input.status, 'status', APPEAL_STATUSES);
  const limit = readQueueLimit(input.limit);
  const fields: Record<string, ModerationFieldReason> = {};
  if (!status.ok) fields[status.field] = status.reason;
  if (!limit.ok) fields[limit.field] = limit.reason;
  if (Object.keys(fields).length > 0 || !status.ok || !limit.ok) {
    return moderationFailure(
      'VALIDATION_FAILED',
      'APPEAL_QUEUE_QUERY_INVALID',
      'Check the queue filters and try again.',
      fields,
    );
  }

  const cursor = readQueueCursor(input.cursor);
  const statusFilter: AppealStatus | undefined = status.value;

  let page: Awaited<ReturnType<ModerationPorts['appeals']['readQueue']>>;
  try {
    page = await deps.appeals.readQueue({
      ...(statusFilter === undefined ? {} : { status: statusFilter }),
      ...(cursor === null ? {} : { cursor }),
      limit: limit.value,
      at: nowIso(deps),
    });
  } catch {
    return moderationFailure(
      'SERVICE_DEGRADED',
      'APPEAL_QUEUE_UNAVAILABLE',
      'The appeal queue could not be read. The last successful read and its time are shown instead.',
    );
  }

  return {
    ok: true,
    appeals: page.appeals.map(projectAppeal),
    overdueCount: page.overdueCount,
    nextCursor: page.nextCursor,
  };
}

/** Projects one joined appeal into the `C-051` row, deriving the deadline from the record. */
function projectAppeal(record: AppealCaseRecord): AppealCaseRow {
  const { appeal } = record;
  return {
    id: appeal.id,
    commentId: appeal.commentId,
    reason: appeal.reason,
    status: appeal.status,
    assignedReviewerId: appeal.assignedReviewerId ?? null,
    createdAt: appeal.createdAt,
    decideBy: decideByOf(appeal.createdAt),
    moderationAction:
      record.moderationAction === null
        ? null
        : {
            ruleCode: record.moderationAction.ruleCode,
            occurredAt: record.moderationAction.occurredAt,
          },
  };
}
