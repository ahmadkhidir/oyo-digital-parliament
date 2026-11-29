/**
 * Reading the published submission record (`C-023`, `FEAT-003`, `FEAT-007`, `FEAT-008`).
 *
 * The read assembles the submission, its ward, the live decision, the commitment, the backing summary,
 * the legal note and the discussion. Two rules are applied here rather than in the adapter:
 *
 * - `overdue` is derived from `submittedAt`, the status and the injected clock, never stored
 *   (`FEAT-007`, `C-083`);
 * - a held or taken-down submission returns its legal note and no body text, and a held, removed or
 *   withdrawn comment is not shown (`C-023`, `C-073`).
 */
import {
  submissionFailure,
  type SubmissionCaller,
  type SubmissionFailure,
  type SubmissionRecord,
  type SubmissionRecordComment,
} from '../entities.ts';
import { isOverdue, isSubmissionReference, readCommentLimit, toIsoSeconds } from '../policies.ts';
import type { SubmissionPorts } from '../ports.ts';

/** The `C-023` request. */
export interface ReadSubmissionRecordInput {
  readonly reference: string;
  readonly commentCursor?: string;
  readonly commentLimit?: number;
}

/** The `C-023` answer, or the refusal that stopped it. */
export type ReadSubmissionRecordResult =
  | {
      readonly ok: true;
      readonly record: SubmissionRecord;
      /** `C-023` `page`: the cursor into the next page of comments, if there is one. */
      readonly page: { readonly nextCursor: string | null; readonly hasMore: boolean };
    }
  | SubmissionFailure;

/** Comment states the public record shows (`C-073`: removal is a state change, never a delete). */
const VISIBLE_COMMENT_STATUSES: readonly string[] = ['published', 'restored'];

/**
 * Reads one submission record by public reference.
 *
 * @param caller - Public, member or staff; the record is public either way.
 * @param deps - The record, clock and identifier ports.
 * @param input - The reference and the comment page.
 */
export async function readSubmissionRecord(
  caller: SubmissionCaller,
  deps: SubmissionPorts,
  input: ReadSubmissionRecordInput,
): Promise<ReadSubmissionRecordResult> {
  void caller.correlationId;
  if (!isSubmissionReference(input.reference)) {
    return submissionFailure(
      'NOT_FOUND',
      'SUBMISSION_NOT_FOUND',
      'That submission does not exist.',
    );
  }

  const limit = readCommentLimit(input.commentLimit);
  if (!limit.ok) {
    return submissionFailure(
      'VALIDATION_FAILED',
      'COMMENT_PAGE_INVALID',
      'The comment page size must be between 1 and 50.',
      { [limit.field]: limit.reason },
    );
  }

  let data: Awaited<ReturnType<SubmissionPorts['records']['read']>>;
  try {
    data = await deps.records.read({
      reference: input.reference,
      commentLimit: limit.value,
      ...(input.commentCursor === undefined ? {} : { commentCursor: input.commentCursor }),
    });
  } catch {
    return submissionFailure(
      'SERVICE_DEGRADED',
      'SUBMISSION_STORE_UNAVAILABLE',
      'That submission could not be read right now.',
    );
  }
  if (data === null) {
    return submissionFailure(
      'NOT_FOUND',
      'SUBMISSION_NOT_FOUND',
      'That submission does not exist.',
    );
  }

  const now = toIsoSeconds(deps.clock.now());
  const overdue = isOverdue({
    submittedAt: data.submission.submittedAt,
    status: data.submission.status,
    locationScope: data.submission.locationScope,
    at: now,
  });

  // `C-023`: a held or taken-down submission returns its legal note and no body text. The record is
  // still shown so its existence and its status are not hidden from the ledger.
  const body = data.submission.status === 'withheld' ? '' : data.submission.body;

  const comments: SubmissionRecordComment[] = data.discussion.comments.filter((comment) =>
    VISIBLE_COMMENT_STATUSES.includes(comment.status),
  );

  return {
    ok: true,
    record: {
      submission: { ...data.submission, body, overdue },
      decision: data.decision,
      supersededDecisions: data.supersededDecisions,
      commitment: data.commitment,
      legalNote: data.legalNote,
      discussion: {
        locked: data.discussion.locked,
        comments,
        nextCursor: data.discussion.nextCursor,
      },
    },
    page: {
      nextCursor: data.discussion.nextCursor,
      hasMore: data.discussion.nextCursor !== null,
    },
  };
}
