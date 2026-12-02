/**
 * Bringing an open case's review forward (`FEAT-014`, `screens/18-legal-review.md`).
 *
 * The screen's "Next review" input records the date the hold will next be looked at. That date is what
 * a deletion request under the hold carries when it is deferred rather than refused (`C-035`, `C-067`):
 * the member is told why, and the hold keeps a date the campaign owes them. A future date can only be
 * brought forward; an already-overdue hold may be rescheduled inside the thirty-day window, because a
 * date in the past is not a promise to look again.
 *
 * The change appends one audit event. It emits no product event, because the taxonomy has none for a
 * date a case is next looked at.
 */
import {
  legalFailure,
  type LegalCaller,
  type LegalFieldReason,
  type LegalReview,
  type SetLegalReviewDateResult,
} from '../entities.ts';
import { isLegalReviewId, isReviewDateAllowed, readDateTime } from '../policies.ts';
import type { LegalPorts } from '../ports.ts';
import {
  appendLegalAudit,
  fingerprintOf,
  lookupReplay,
  nowIso,
  recordAnswer,
  requireLegalReviewer,
  reusedKeyFailure,
} from './support.ts';

/** The review-date request, as the server action receives it. */
export interface SetLegalReviewDateInput {
  readonly legalReviewId: string;
  readonly reviewAt: string;
  /** The transport's `Idempotency-Key`, which `C-001` requires on a state-changing call. */
  readonly idempotencyKey?: string;
}

/** Whether a value is the recorded answer this use case produces (`C-001` replay narrowing). */
function isDateSet(value: unknown): value is Extract<SetLegalReviewDateResult, { ok: true }> {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  const review = record['legalReview'];
  return (
    record['ok'] === true &&
    typeof review === 'object' &&
    review !== null &&
    (review as Record<string, unknown>)['status'] === 'open' &&
    typeof (review as Record<string, unknown>)['reviewAt'] === 'string'
  );
}

/**
 * Records the date an open case is next reviewed.
 *
 * @param caller - The legal reviewer's satisfied staff session.
 * @param deps - The review, replay, audit, clock and identifier ports.
 * @param input - The case and the date it is next looked at.
 */
export async function setLegalReviewDate(
  caller: LegalCaller,
  deps: LegalPorts,
  input: SetLegalReviewDateInput,
): Promise<SetLegalReviewDateResult> {
  const refused = requireLegalReviewer(caller);
  if (refused !== null) return refused;
  if (caller.kind !== 'staff') {
    return legalFailure(
      'FORBIDDEN_ROLE',
      'ROLE_NOT_PERMITTED',
      'This surface needs the legal reviewer session.',
    );
  }

  const fields: Record<string, LegalFieldReason> = {};
  if (typeof input.legalReviewId !== 'string' || input.legalReviewId === '') {
    fields['legalReviewId'] = 'REQUIRED';
  } else if (!isLegalReviewId(input.legalReviewId)) {
    fields['legalReviewId'] = 'PATTERN_MISMATCH';
  }
  const reviewAt = readDateTime(input.reviewAt, 'reviewAt');
  if (!reviewAt.ok) fields[reviewAt.field] = reviewAt.reason;
  if (Object.keys(fields).length > 0) {
    return legalFailure(
      'VALIDATION_FAILED',
      'LEGAL_REVIEW_DATE_INVALID',
      'Check the review date before recording it.',
      fields,
    );
  }
  if (!reviewAt.ok) {
    // Unreachable: the failed read populated `fields` above.
    return legalFailure(
      'VALIDATION_FAILED',
      'LEGAL_REVIEW_DATE_INVALID',
      'Check the review date before recording it.',
      fields,
    );
  }

  const fingerprint = fingerprintOf([caller.staffId, input.legalReviewId, reviewAt.value]);
  if (input.idempotencyKey !== undefined) {
    const replay = await lookupReplay(deps, input.idempotencyKey, fingerprint, isDateSet);
    if (replay.kind === 'mismatch') return reusedKeyFailure();
    if (replay.kind === 'replay') return replay.result;
  }

  let review: LegalReview | null;
  try {
    review = await deps.legalReviews.findById(input.legalReviewId);
  } catch {
    return legalFailure(
      'SERVICE_DEGRADED',
      'LEGAL_REVIEW_STORE_UNAVAILABLE',
      'That case could not be read, so the review date was not changed.',
    );
  }
  if (review === null) {
    return legalFailure('NOT_FOUND', 'LEGAL_REVIEW_NOT_FOUND', 'That case does not exist.');
  }
  if (review.status !== 'open') {
    return legalFailure(
      'CONFLICT_ALREADY_DECIDED',
      'LEGAL_REVIEW_ALREADY_DECIDED',
      'That case has already been decided, so it has no next review date.',
    );
  }

  const now = nowIso(deps);
  if (!isReviewDateAllowed({ current: review.reviewAt, now, next: reviewAt.value })) {
    return legalFailure(
      'VALIDATION_FAILED',
      'LEGAL_REVIEW_DATE_INVALID',
      'The next review must be a future date, and a future date may only be brought forward.',
      { reviewAt: 'OUT_OF_BAND' },
    );
  }

  let updated: LegalReview;
  try {
    updated = await deps.legalReviews.setReviewAt({
      reviewId: review.id,
      reviewAt: reviewAt.value,
    });
  } catch {
    return legalFailure(
      'SERVICE_DEGRADED',
      'LEGAL_REVIEW_STORE_UNAVAILABLE',
      'The review date could not be recorded. Try again in a moment.',
    );
  }

  const refusedAudit = await appendLegalAudit(deps, {
    actorId: caller.staffId,
    actorRole: 'legal_reviewer',
    action: 'legal.review_date_set',
    entityType: 'LegalReview',
    entityId: review.id,
    reason: 'REVIEW_DATE_BROUGHT_FORWARD',
    occurredAt: now,
    ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
  });
  if (refusedAudit !== null) return refusedAudit;

  const answer: SetLegalReviewDateResult = {
    ok: true,
    legalReview: { id: updated.id, status: 'open', reviewAt: updated.reviewAt },
  };
  if (input.idempotencyKey !== undefined) {
    await recordAnswer(deps, input.idempotencyKey, fingerprint, answer, now);
  }
  return answer;
}
