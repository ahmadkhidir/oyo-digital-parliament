/**
 * Publishing a comment under a submission (`C-019`, `FEAT-006`, `EVT-020`, `EVT-021`, `EVT-043`).
 *
 * A member session posts under the member's own identifier and display name. The comment publishes
 * against a submission still on the record, unless the thread is locked or the submission was withdrawn.
 * A comment that names a person or company in an allegation is not published: it starts
 * `held_for_legal`, a LegalReview is opened, and the author is told it is held (`FEAT-014`).
 *
 * The routing label is advisory: it is attached to the row, never returned to the public client, and it
 * never removes or hides a comment (`C-019`, `C-081`).
 */
import {
  discourseFailure,
  type CommentRoutingFlag,
  type DiscourseCaller,
  type DiscourseFieldReason,
  type PostCommentResult,
  type PostedComment,
  type CommentQueued,
  type NewComment,
} from '../entities.ts';
import {
  commentInitialStatus,
  isSubmissionReference,
  readCommentBody,
  readNamedEntityDeclaration,
  readRoutingFlag,
  submissionCommentRefusal,
} from '../policies.ts';
import type { DiscoursePorts } from '../ports.ts';
import {
  appendDiscourseAudit,
  emitDiscourseAnalytics,
  fingerprintOf,
  invalidateRecordPage,
  lookupReplay,
  nowIso,
  recordAnswer,
  requireMemberSession,
  reusedKeyFailure,
  unexpectedCaller,
} from './support.ts';

/** The `C-019` request. */
export interface PostCommentInput {
  readonly reference: string;
  readonly body: string;
  /**
   * The author's declaration that the comment names a person or company in an allegation (`FEAT-014`).
   *
   * The publication page does not yet collect it, so an absent value means the author declared nothing.
   */
  readonly containsNamedEntity?: boolean | null;
  /**
   * The server-side classification, when the caller already holds one.
   *
   * It is an internal input, never a value the public client sends, and it is never returned to that
   * client (`C-019`). `C-081` makes it advisory for the moderator's queue; the initial-status rule is
   * `C-019`'s and the conflict between the two contracts is reported.
   */
  readonly routingFlag?: string | null;
  /** The transport's `Idempotency-Key`, which `C-001` requires on a state-changing call. */
  readonly idempotencyKey?: string;
}

function isPostedComment(value: unknown): value is PostedComment {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  const comment = record['comment'];
  return (
    record['ok'] === true &&
    typeof comment === 'object' &&
    comment !== null &&
    typeof (comment as Record<string, unknown>)['id'] === 'string'
  );
}

function isCommentQueued(value: unknown): value is CommentQueued {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<string, unknown>)['ok'] === true &&
    (value as Record<string, unknown>)['queued'] === true
  );
}

/**
 * Posts one comment for the caller.
 *
 * @param caller - The member posting.
 * @param deps - The submission, comment, legal, idempotency, rate-limit, queue, cache, audit, analytics,
 *   clock and identifier ports.
 * @param input - The submission reference, the comment text and the declaration.
 */
export async function postComment(
  caller: DiscourseCaller,
  deps: DiscoursePorts,
  input: PostCommentInput,
): Promise<PostCommentResult> {
  const refused = requireMemberSession(caller);
  if (refused !== null) return refused;
  if (caller.kind !== 'member') return unexpectedCaller();

  const fields = readCommentFields(input);
  if (Object.keys(fields).length > 0) {
    return discourseFailure(
      'VALIDATION_FAILED',
      'COMMENT_PUBLICATION_INVALID',
      'Check the comment before posting it.',
      fields,
    );
  }

  const body = readCommentBody(input.body);
  const named = readNamedEntityDeclaration(input.containsNamedEntity);
  const routing = readRoutingFlag(input.routingFlag);
  if (!body.ok || !named.ok || !routing.ok) {
    // The field map above already caught every malformed value; this branch only satisfies the
    // narrowing the reads need and can never be reached with a non-empty map.
    return discourseFailure(
      'VALIDATION_FAILED',
      'COMMENT_PUBLICATION_INVALID',
      'Check the comment before posting it.',
    );
  }

  const fingerprint = fingerprintOf([
    input.reference,
    body.value,
    input.containsNamedEntity,
    input.routingFlag,
  ]);
  if (input.idempotencyKey !== undefined) {
    const replay = await lookupReplay(
      deps,
      input.idempotencyKey,
      fingerprint,
      (value) => isPostedComment(value) || isCommentQueued(value),
    );
    if (replay.kind === 'mismatch') return reusedKeyFailure();
    if (replay.kind === 'replay') return replay.result;
  }

  let submission: Awaited<ReturnType<DiscoursePorts['submissions']['findByReference']>>;
  try {
    submission = await deps.submissions.findByReference(input.reference);
  } catch {
    return discourseFailure(
      'SERVICE_DEGRADED',
      'SUBMISSION_STORE_UNAVAILABLE',
      'That submission could not be read, so the comment was not posted.',
    );
  }
  if (submission === null) {
    return discourseFailure('NOT_FOUND', 'SUBMISSION_NOT_FOUND', 'That submission does not exist.');
  }

  const submissionRefusal = submissionCommentRefusal(submission);
  if (submissionRefusal === 'THREAD_LOCKED') {
    return discourseFailure(
      'POLICY_VIOLATION',
      'THREAD_LOCKED',
      'This discussion is closed, so no new comment can be posted.',
    );
  }
  if (submissionRefusal === 'SUBMISSION_WITHDRAWN') {
    return discourseFailure(
      'POLICY_VIOLATION',
      'SUBMISSION_WITHDRAWN',
      'This submission was withdrawn by its author, so its discussion is closed.',
    );
  }

  // `C-019` and `NFR-027`: the cap is per account and per ward. A limiter that cannot answer refuses the
  // write as degraded rather than admitting it silently, and a refusal always names the wait.
  const memberLimit = await consumeLimit(deps, 'comment_publish', {
    kind: 'member',
    value: caller.memberId,
  });
  if (memberLimit.kind === 'degraded') {
    return discourseFailure(
      'SERVICE_DEGRADED',
      'RATE_LIMIT_UNAVAILABLE',
      'The comment could not be checked. Try again in a moment.',
    );
  }
  if (!memberLimit.allowed) {
    return discourseFailure(
      'RATE_LIMITED',
      'COMMENT_LIMITED',
      'You have posted several comments recently. Try again later.',
      {},
      { retryAfterSeconds: memberLimit.retryAfterSeconds },
    );
  }
  if (submission.wardId !== undefined) {
    const wardLimit = await consumeLimit(deps, 'comment_publish_ward', {
      kind: 'ward',
      value: submission.wardId,
    });
    if (wardLimit.kind === 'degraded') {
      return discourseFailure(
        'SERVICE_DEGRADED',
        'RATE_LIMIT_UNAVAILABLE',
        'The comment could not be checked. Try again in a moment.',
      );
    }
    if (!wardLimit.allowed) {
      return discourseFailure(
        'RATE_LIMITED',
        'WARD_COMMENT_LIMITED',
        'This ward has posted several comments recently. Try again later.',
        {},
        { retryAfterSeconds: wardLimit.retryAfterSeconds },
      );
    }
  }

  const now = nowIso(deps);
  const status = commentInitialStatus({
    declaredNamedEntity: named.value,
    routingFlag: routing.value,
  });
  const candidate: NewComment = {
    id: deps.identifiers.next('cmt'),
    submissionId: submission.id,
    authorId: caller.memberId,
    body: body.value,
    status,
    ...(routing.value === undefined ? {} : { routingFlag: routing.value }),
    createdAt: now,
  };

  let comment: Awaited<ReturnType<DiscoursePorts['comments']['create']>>;
  try {
    comment = await deps.comments.create(candidate);
  } catch {
    return queueComment(deps, caller.memberId, candidate, fingerprint, input.idempotencyKey, now, {
      reference: submission.reference,
      ...(submission.wardId === undefined ? {} : { wardId: submission.wardId }),
    });
  }

  let legalReviewId: string | undefined;
  if (status === 'held_for_legal') {
    try {
      legalReviewId = await deps.legalReviews.openForCommentDeclaration({
        reviewId: deps.identifiers.next('lrv'),
        commentId: comment.id,
        requestedById: caller.memberId,
        reason: named.value ? 'AUTHOR_DECLARED_NAMED_ENTITY' : 'CLASSIFIED_NAMED_ALLEGATION',
        requestedAt: now,
      });
    } catch {
      return discourseFailure(
        'SERVICE_DEGRADED',
        'LEGAL_REVIEW_UNAVAILABLE',
        'The comment is held, but its review could not be opened. Try again in a moment.',
      );
    }
  }

  const refusedAudit = await appendDiscourseAudit(deps, {
    actorId: caller.memberId,
    actorRole: 'member',
    action: status === 'held_for_legal' ? 'comment.held_for_legal' : 'comment.published',
    entityType: 'Comment',
    entityId: comment.id,
    reason: named.value
      ? 'AUTHOR_DECLARED_NAMED_ENTITY'
      : routing.value === 'named_allegation'
        ? 'CLASSIFIED_NAMED_ALLEGATION'
        : 'PUBLISHED',
    occurredAt: now,
    ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
  });
  if (refusedAudit !== null) return refusedAudit;

  await invalidateRecordPage(deps, submission.reference);

  const emittedRoutingFlag: CommentRoutingFlag = routing.value ?? 'ordinary';
  await emitDiscourseAnalytics(
    deps,
    status === 'held_for_legal'
      ? [
          {
            name: 'comment_held_for_legal',
            properties: { submission_id: submission.id },
            subject: { kind: 'member', memberId: caller.memberId },
          },
          {
            name: 'legal_review_requested',
            properties: {
              case_type: 'comment',
              source: named.value ? 'author_declaration' : 'classification',
            },
            subject: { kind: 'member', memberId: caller.memberId },
          },
        ]
      : [
          {
            name: 'comment_posted',
            properties: { submission_id: submission.id, routing_flag: emittedRoutingFlag },
            subject: { kind: 'member', memberId: caller.memberId },
          },
        ],
  );

  const answer: PostedComment = {
    ok: true,
    queued: false,
    comment: {
      id: comment.id,
      submissionId: comment.submissionId,
      authorId: comment.authorId,
      body: comment.body,
      status: comment.status,
      createdAt: comment.createdAt,
      ...(legalReviewId === undefined ? {} : { legalReviewId }),
    },
    routingFlagApplied: routing.value !== undefined,
  };
  if (input.idempotencyKey !== undefined) {
    await recordAnswer(deps, input.idempotencyKey, fingerprint, answer, now);
  }
  return answer;
}

/**
 * Validates the comment's fields before the record is touched.
 *
 * `C-019` names every missing or malformed field rather than the first one, so the member fixes the
 * comment in one pass.
 */
export function readCommentFields(
  input: PostCommentInput,
): Readonly<Record<string, DiscourseFieldReason>> {
  const fields: Record<string, DiscourseFieldReason> = {};
  if (!isSubmissionReference(input.reference)) {
    fields['reference'] = 'PATTERN_MISMATCH';
  }
  const body = readCommentBody(input.body);
  if (!body.ok) fields[body.field] = body.reason;
  const named = readNamedEntityDeclaration(input.containsNamedEntity);
  if (!named.ok) fields[named.field] = named.reason;
  const routing = readRoutingFlag(input.routingFlag);
  if (!routing.ok) fields[routing.field] = routing.reason;
  return fields;
}

/** One limiter answer, with a store failure separated from a refusal (`NFR-027`). */
type LimitOutcome =
  | { readonly kind: 'answered'; readonly allowed: boolean; readonly retryAfterSeconds: number }
  | { readonly kind: 'degraded' };

/** Consults the limiter without letting a store failure escape. */
async function consumeLimit(
  deps: DiscoursePorts,
  bucket: string,
  subject: { readonly kind: 'member' | 'ward'; readonly value: string },
): Promise<LimitOutcome> {
  try {
    const outcome = await deps.rateLimits.consume({ bucket, subject });
    return {
      kind: 'answered',
      allowed: outcome.allowed,
      retryAfterSeconds: outcome.retryAfterSeconds,
    };
  } catch {
    return { kind: 'degraded' };
  }
}

/**
 * Durably queues a comment the primary store refused (`C-001`, `C-019`).
 *
 * The entry keeps the member's own words, because `C-001` promises submitted text is never discarded;
 * the member reference is structured metadata beside it, never a name or a telephone number.
 */
async function queueComment(
  deps: DiscoursePorts,
  memberId: string,
  candidate: NewComment,
  fingerprint: string,
  idempotencyKey: string | undefined,
  at: string,
  submission: { readonly reference: string; readonly wardId?: string },
): Promise<PostCommentResult> {
  try {
    const queued = await deps.queuedWrites.enqueue({
      kind: 'comment.publish',
      idempotencyKey: idempotencyKey ?? `qwr_${candidate.id}`,
      at,
      memberId,
      payload: {
        commentId: candidate.id,
        submissionId: candidate.submissionId,
        reference: submission.reference,
        body: candidate.body,
        status: candidate.status,
        createdAt: candidate.createdAt,
        ...(candidate.routingFlag === undefined ? {} : { routingFlag: candidate.routingFlag }),
        ...(submission.wardId === undefined ? {} : { wardId: submission.wardId }),
      },
    });
    const answer: CommentQueued = {
      ok: true,
      queued: true,
      queuedWriteId: queued.queuedWriteId,
      acceptedAt: queued.acceptedAt,
      replayBy: queued.replayBy,
      durable: true,
    };
    if (idempotencyKey !== undefined) {
      await recordAnswer(deps, idempotencyKey, fingerprint, answer, at);
    }
    return answer;
  } catch {
    return discourseFailure(
      'SERVICE_DEGRADED',
      'PRIMARY_STORE_UNAVAILABLE',
      'Your comment could not be posted. Try again in a moment.',
    );
  }
}
