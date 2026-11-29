/**
 * Releasing a decision reservation (`C-042`, `FEAT-007`).
 *
 * Releasing frees the case immediately so a colleague may take it, and discards the draft text. Only
 * the holder or the operator may release it. The write is a state change on private working state, so
 * it is audited like every other: who released the case and why.
 */
import { decisionFailure, type DecisionCaller, type DecisionFailure } from '../entities.ts';
import { isReservationLive, toIsoSeconds } from '../policies.ts';
import type { DecisionPorts } from '../ports.ts';
import {
  appendDecisionAudit,
  fingerprintOf,
  lookupReplay,
  recordAnswer,
  storeUnavailable,
} from '../support.ts';

/** The `C-042` request. */
export interface ReleaseDecisionReservationInput {
  readonly decisionDraftId: string;
  /** The transport's `Idempotency-Key` (`C-001`). */
  readonly idempotencyKey?: string;
}

/** The `C-042` answer; the transport sends an empty body with `204`. */
export interface ReleasedDecisionReservation {
  readonly ok: true;
  readonly released: true;
}

/** The `C-042` result, or the refusal that stopped it. */
export type ReleaseDecisionReservationResult = ReleasedDecisionReservation | DecisionFailure;

function isReleased(value: unknown): value is ReleasedDecisionReservation {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<string, unknown>)['ok'] === true &&
    (value as Record<string, unknown>)['released'] === true
  );
}

/**
 * Releases the caller's own reservation.
 *
 * @param caller - The staff session releasing the case.
 * @param deps - The draft, idempotency, audit, clock and identifier ports.
 * @param input - The draft identifier.
 */
export async function releaseDecisionReservation(
  caller: DecisionCaller,
  deps: DecisionPorts,
  input: ReleaseDecisionReservationInput,
): Promise<ReleaseDecisionReservationResult> {
  if (caller.role !== 'response_staff' && caller.role !== 'operator') {
    return decisionFailure(
      'FORBIDDEN_ROLE',
      'ROLE_NOT_PERMITTED',
      'Only the holder or an operator can release this reservation.',
    );
  }
  if (input.decisionDraftId.trim() === '') {
    return decisionFailure(
      'VALIDATION_FAILED',
      'DECISION_DRAFT_INVALID',
      'No reservation was named.',
      { decisionDraftId: 'REQUIRED' },
    );
  }

  const fingerprint = fingerprintOf([input.decisionDraftId]);
  if (input.idempotencyKey !== undefined) {
    const replay = await lookupReplay(deps, input.idempotencyKey, fingerprint, isReleased);
    if (replay.kind === 'mismatch') {
      return decisionFailure(
        'VALIDATION_FAILED',
        'IDEMPOTENCY_KEY_REUSED',
        'That idempotency key was already used for a different request.',
        { 'Idempotency-Key': 'REUSED_WITH_DIFFERENT_PAYLOAD' },
      );
    }
    if (replay.kind === 'replay') return replay.result;
  }

  let draft: Awaited<ReturnType<DecisionPorts['drafts']['findDraftById']>>;
  try {
    draft = await deps.drafts.findDraftById(input.decisionDraftId);
  } catch {
    return storeUnavailable(
      'DECISION_DRAFT_STORE_UNAVAILABLE',
      'The reservation could not be read, so it was not released.',
    );
  }
  // `C-042`: a draft that has already expired or been published is gone, not a conflict.
  if (draft === null) {
    return decisionFailure(
      'NOT_FOUND',
      'DECISION_DRAFT_NOT_FOUND',
      'That reservation no longer exists.',
    );
  }
  if (draft.staffId !== caller.staffId && caller.role !== 'operator') {
    return decisionFailure(
      'FORBIDDEN_ROLE',
      'RESERVATION_HELD_BY_ANOTHER',
      'Only the staff member holding this reservation or an operator can release it.',
    );
  }

  const now = toIsoSeconds(deps.clock.now());
  if (!isReservationLive(draft.reservedUntil, now)) {
    return decisionFailure(
      'NOT_FOUND',
      'DECISION_DRAFT_EXPIRED',
      'That reservation has already expired, so a colleague may take the case.',
    );
  }

  let discarded: boolean;
  try {
    discarded = await deps.drafts.discard(draft.id);
  } catch {
    return storeUnavailable(
      'DECISION_DRAFT_STORE_UNAVAILABLE',
      'The reservation could not be released. Try again in a moment.',
    );
  }
  if (!discarded) {
    return decisionFailure(
      'NOT_FOUND',
      'DECISION_DRAFT_EXPIRED',
      'That reservation no longer exists.',
    );
  }

  const refusedAudit = await appendDecisionAudit(deps, {
    actorId: caller.staffId,
    actorRole: caller.role === 'operator' ? 'operator' : 'response_staff',
    action: 'decision.reservation_released',
    entityType: 'DecisionDraft',
    entityId: draft.id,
    reason: caller.role === 'operator' ? 'RELEASED_BY_OPERATOR' : 'RELEASED_BY_HOLDER',
    occurredAt: now,
    ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
  });
  if (refusedAudit !== null) return refusedAudit;

  const answer: ReleasedDecisionReservation = { ok: true, released: true };
  if (input.idempotencyKey !== undefined) {
    await recordAnswer(deps, input.idempotencyKey, fingerprint, answer, now);
  }
  return answer;
}
