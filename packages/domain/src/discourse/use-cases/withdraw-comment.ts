/**
 * Withdrawing one's own comment (`C-020`, `FEAT-006`).
 *
 * Removal is a state change: the row is marked `withdrawn`, its text is kept because the moderation and
 * legal record depend on it, and the comments beneath it remain readable (`FEAT-006`). A removed
 * comment is a decided moderation case and is appealed under `C-021`, not withdrawn; an open legal review
 * blocks the change and returns its review date.
 */
import {
  discourseFailure,
  type CommentWithdrawn,
  type DiscourseCaller,
  type WithdrawCommentResult,
} from '../entities.ts';
import { COMMENT_ID_PATTERN, isCommentWithdrawable } from '../policies.ts';
import type { DiscoursePorts } from '../ports.ts';
import {
  appendDiscourseAudit,
  fingerprintOf,
  invalidateRecordPage,
  lookupReplay,
  nowIso,
  recordAnswer,
  requireMemberSession,
  reusedKeyFailure,
  unexpectedCaller,
} from './support.ts';

/** The `C-020` request. */
export interface WithdrawCommentInput {
  readonly commentId: string;
  /** The transport's `Idempotency-Key`, which `C-001` requires on a state-changing call. */
  readonly idempotencyKey?: string;
}

function isCommentWithdrawn(value: unknown): value is CommentWithdrawn {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  const comment = record['comment'];
  return (
    record['ok'] === true &&
    typeof comment === 'object' &&
    comment !== null &&
    (comment as Record<string, unknown>)['status'] === 'withdrawn'
  );
}

/**
 * Withdraws the caller's own comment.
 *
 * @param caller - The member withdrawing.
 * @param deps - The comment, legal, submission, idempotency, cache, audit, analytics and clock ports.
 * @param input - The comment identifier and the transport's idempotency key.
 */
export async function withdrawComment(
  caller: DiscourseCaller,
  deps: DiscoursePorts,
  input: WithdrawCommentInput,
): Promise<WithdrawCommentResult> {
  const refused = requireMemberSession(caller);
  if (refused !== null) return refused;
  if (caller.kind !== 'member') return unexpectedCaller();

  if (typeof input.commentId !== 'string' || !COMMENT_ID_PATTERN.test(input.commentId)) {
    return discourseFailure(
      'VALIDATION_FAILED',
      'COMMENT_IDENTIFIER_INVALID',
      'That is not a comment the record holds.',
      { commentId: 'PATTERN_MISMATCH' },
    );
  }

  const fingerprint = fingerprintOf([input.commentId]);
  if (input.idempotencyKey !== undefined) {
    const replay = await lookupReplay(deps, input.idempotencyKey, fingerprint, isCommentWithdrawn);
    if (replay.kind === 'mismatch') return reusedKeyFailure();
    if (replay.kind === 'replay') return replay.result;
  }

  let comment: Awaited<ReturnType<DiscoursePorts['comments']['findById']>>;
  try {
    comment = await deps.comments.findById(input.commentId);
  } catch {
    return discourseFailure(
      'SERVICE_DEGRADED',
      'COMMENT_STORE_UNAVAILABLE',
      'That comment could not be read, so nothing was withdrawn.',
    );
  }
  if (comment === null) {
    return discourseFailure('NOT_FOUND', 'COMMENT_NOT_FOUND', 'That comment does not exist.');
  }
  if (comment.authorId !== caller.memberId) {
    return discourseFailure(
      'FORBIDDEN_ROLE',
      'COMMENT_OWNED_BY_ANOTHER_MEMBER',
      'That comment belongs to another member.',
    );
  }
  if (comment.status === 'removed') {
    return discourseFailure(
      'CONFLICT_ALREADY_DECIDED',
      'COMMENT_REMOVED',
      'A removed comment is appealed to the external reviewer; it cannot be withdrawn.',
    );
  }
  if (!isCommentWithdrawable(comment.status)) {
    return discourseFailure(
      'CONFLICT_ALREADY_DECIDED',
      'COMMENT_ALREADY_WITHDRAWN',
      'That comment has already been withdrawn.',
    );
  }

  let legalHold: Awaited<ReturnType<DiscoursePorts['legalReviews']['findOpenForComment']>>;
  try {
    legalHold = await deps.legalReviews.findOpenForComment(comment.id);
  } catch {
    return discourseFailure(
      'SERVICE_DEGRADED',
      'LEGAL_REVIEW_STORE_UNAVAILABLE',
      'The comment could not be withdrawn. Try again in a moment.',
    );
  }
  if (legalHold !== null) {
    return discourseFailure(
      'LEGAL_HOLD',
      'COMMENT_UNDER_LEGAL_REVIEW',
      'This comment is under legal review, so it cannot be withdrawn until the review is decided.',
      {},
      { reviewDate: legalHold.reviewAt },
    );
  }

  const now = nowIso(deps);
  let withdrawn: Awaited<ReturnType<DiscoursePorts['comments']['markWithdrawn']>>;
  try {
    withdrawn = await deps.comments.markWithdrawn(comment.id);
  } catch {
    return discourseFailure(
      'SERVICE_DEGRADED',
      'COMMENT_STORE_UNAVAILABLE',
      'Your comment could not be withdrawn. Try again in a moment.',
    );
  }
  if (withdrawn === null) {
    return discourseFailure(
      'CONFLICT_ALREADY_DECIDED',
      'COMMENT_ALREADY_WITHDRAWN',
      'That comment is no longer withdrawable.',
    );
  }

  let repliesRetained: number;
  try {
    repliesRetained = await deps.comments.countLaterComments({
      submissionId: comment.submissionId,
      createdAt: comment.createdAt,
    });
  } catch {
    return discourseFailure(
      'SERVICE_DEGRADED',
      'COMMENT_STORE_UNAVAILABLE',
      'The comment was withdrawn but its replies could not be counted. Reload the page.',
    );
  }

  const refusedAudit = await appendDiscourseAudit(deps, {
    actorId: caller.memberId,
    actorRole: 'member',
    action: 'comment.withdrawn',
    entityType: 'Comment',
    entityId: withdrawn.id,
    reason: 'WITHDRAWN_BY_AUTHOR',
    occurredAt: now,
    ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
  });
  if (refusedAudit !== null) return refusedAudit;

  await invalidateSubmissionPage(deps, comment.submissionId);

  const answer: CommentWithdrawn = {
    ok: true,
    comment: { id: withdrawn.id, status: 'withdrawn' },
    repliesRetained,
  };
  if (input.idempotencyKey !== undefined) {
    await recordAnswer(deps, input.idempotencyKey, fingerprint, answer, now);
  }
  return answer;
}

/**
 * Clears the cached record page for the submission a comment hangs under (`C-075`).
 *
 * The comment row carries the submission identifier, not its public reference, so the reference is read
 * for the cache scope. A store that cannot answer leaves the page to its TTL; the withdrawal stands.
 */
async function invalidateSubmissionPage(deps: DiscoursePorts, submissionId: string): Promise<void> {
  try {
    const submission = await deps.submissions.findById(submissionId);
    if (submission !== null) await invalidateRecordPage(deps, submission.reference);
  } catch {
    // The page is stale for one more TTL; the write stands (`C-075`).
  }
}
