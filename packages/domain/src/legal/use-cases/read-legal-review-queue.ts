/**
 * The legal review queue read (`C-053`, `FEAT-014`, `screens/18-legal-review.md`).
 *
 * Every case awaiting a decision is queued with the held text, the reason it was raised and the name
 * the requester is shown by, oldest first. The queue is ordered by request time so the case that has
 * waited longest is the one the reviewer opens first, and `daysOpen` is derived at the moment of the
 * read rather than stored.
 *
 * The legal reviewer reads every case; the projection carries no member identifier, real name,
 * telephone number or ward. `reviewerAvailable` is `false` when no legal reviewer is on duty, which is
 * how the screen publishes the delay instead of hiding it (`FEAT-014`).
 */
import {
  LEGAL_REVIEW_STATUSES,
  legalFailure,
  type LegalCaller,
  type LegalCaseRow,
  type LegalFieldReason,
  type ReadLegalReviewQueueResult,
} from '../entities.ts';
import { daysOpenOf, readEnumFilter, readQueueCursor, readQueueLimit } from '../policies.ts';
import type { LegalCaseRecord, LegalPorts } from '../ports.ts';
import { nowIso, requireLegalReviewer } from './support.ts';

/** The `C-053` query, as the route handler receives it. */
export interface ReadLegalReviewQueueInput {
  readonly status?: unknown;
  readonly cursor?: unknown;
  readonly limit?: unknown;
}

/**
 * Reads one page of the legal reviewer's queue.
 *
 * @param caller - The legal reviewer's satisfied staff session.
 * @param deps - The legal review, requester and reviewer-availability ports.
 * @param input - The status filter and the page.
 */
export async function readLegalReviewQueue(
  caller: LegalCaller,
  deps: LegalPorts,
  input: ReadLegalReviewQueueInput = {},
): Promise<ReadLegalReviewQueueResult> {
  const refused = requireLegalReviewer(caller);
  if (refused !== null) return refused;

  const status = readEnumFilter(input.status, 'status', LEGAL_REVIEW_STATUSES);
  const limit = readQueueLimit(input.limit);
  const fields: Record<string, LegalFieldReason> = {};
  if (!status.ok) fields[status.field] = status.reason;
  if (!limit.ok) fields[limit.field] = limit.reason;
  if (Object.keys(fields).length > 0 || !status.ok || !limit.ok) {
    return legalFailure(
      'VALIDATION_FAILED',
      'LEGAL_QUEUE_QUERY_INVALID',
      'Check the queue filters and try again.',
      fields,
    );
  }

  // The reviewer's outstanding work is the default; a named status widens the read to decided cases.
  const statusFilter = status.value ?? 'open';
  const cursor = readQueueCursor(input.cursor);
  const at = nowIso(deps);

  let page: Awaited<ReturnType<LegalPorts['legalReviews']['readQueue']>>;
  try {
    page = await deps.legalReviews.readQueue({
      status: statusFilter,
      ...(cursor === null ? {} : { cursor }),
      limit: limit.value,
      at,
    });
  } catch {
    return legalFailure(
      'SERVICE_DEGRADED',
      'LEGAL_QUEUE_UNAVAILABLE',
      'The legal queue could not be read. The last successful read and its time are shown instead.',
    );
  }

  const reviewerAvailable = await readReviewerAvailability(deps);

  return {
    ok: true,
    openCount: page.openCount,
    reviewerAvailable,
    cases: page.cases.map((record) => projectCase(record, at)),
    nextCursor: page.nextCursor,
  };
}

/** Projects one joined case into the `C-053` row, keeping every field and inventing none. */
function projectCase(record: LegalCaseRecord, at: string): LegalCaseRow {
  const { review } = record;
  return {
    id: review.id,
    submissionId: review.submissionId ?? null,
    commentId: review.commentId ?? null,
    heldText: record.heldText,
    requestedByDisplayName: record.requestedByDisplayName,
    reason: review.reason,
    status: review.status,
    requestedAt: review.requestedAt,
    daysOpen: daysOpenOf(review, at),
  };
}

/** Reads whether a legal reviewer is on duty; an unavailable answer is reported as no reviewer. */
async function readReviewerAvailability(deps: LegalPorts): Promise<boolean> {
  try {
    return await deps.reviewers.isAvailable();
  } catch {
    // The queue still reads; the header says no reviewer is available rather than implying one is.
    return false;
  }
}
