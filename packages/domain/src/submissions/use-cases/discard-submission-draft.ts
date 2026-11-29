/**
 * Discarding the caller's own draft (`C-013`, `FEAT-003`).
 *
 * `C-013` is explicit that a discarded draft is not recoverable, and `schema.md` gives the entity no
 * discarded status, so this is the one removal on the submission surface - it removes a private draft,
 * never a published record. Every other outcome (`NOT_FOUND`, `UNAUTHENTICATED`, `FORBIDDEN_ROLE`) is
 * the contract's own.
 */
import { submissionFailure, type SubmissionCaller, type SubmissionFailure } from '../entities.ts';
import { toIsoSeconds } from '../policies.ts';
import type { SubmissionPorts } from '../ports.ts';
import {
  appendSubmissionAudit,
  fingerprintOf,
  lookupReplay,
  recordAnswer,
  reusedKeyFailure,
} from './support.ts';
import { requireMemberCaller } from './save-submission-draft.ts';

/** The `C-013` request. */
export interface DiscardSubmissionDraftInput {
  readonly draftId: string;
  /** The transport's `Idempotency-Key` (`C-001`). */
  readonly idempotencyKey?: string;
}

/** The `C-013` answer: a `204` with no body, modelled as a settled result. */
export interface DraftDiscarded {
  readonly ok: true;
  readonly discarded: true;
}

/** The `C-013` result, or the refusal that stopped it. */
export type DiscardSubmissionDraftResult = DraftDiscarded | SubmissionFailure;

function isDraftDiscarded(value: unknown): value is DraftDiscarded {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<string, unknown>)['ok'] === true &&
    (value as Record<string, unknown>)['discarded'] === true
  );
}

/**
 * Discards one draft for the caller.
 *
 * @param caller - The member whose draft this is.
 * @param deps - The draft, idempotency, audit, clock and identifier ports.
 * @param input - The draft to discard.
 */
export async function discardSubmissionDraft(
  caller: SubmissionCaller,
  deps: SubmissionPorts,
  input: DiscardSubmissionDraftInput,
): Promise<DiscardSubmissionDraftResult> {
  const refused = requireMemberCaller(caller);
  if (refused !== null) return refused;
  if (caller.kind !== 'member') return refusedCaller();

  if (typeof input.draftId !== 'string' || input.draftId.length === 0) {
    return submissionFailure(
      'VALIDATION_FAILED',
      'DRAFT_ID_REQUIRED',
      'The request names no draft.',
      {
        draftId: 'REQUIRED',
      },
    );
  }

  const fingerprint = fingerprintOf([input.draftId]);
  if (input.idempotencyKey !== undefined) {
    const replay = await lookupReplay(deps, input.idempotencyKey, fingerprint, isDraftDiscarded);
    if (replay.kind === 'mismatch') return reusedKeyFailure();
    if (replay.kind === 'replay') return replay.result;
  }

  let draft: Awaited<ReturnType<SubmissionPorts['drafts']['findById']>>;
  try {
    draft = await deps.drafts.findById(input.draftId);
  } catch {
    return submissionFailure(
      'SERVICE_DEGRADED',
      'DRAFT_STORE_UNAVAILABLE',
      'Your draft could not be read, so nothing was discarded.',
    );
  }

  // `C-013` answers `NOT_FOUND` for a draft that is unknown, expired or owned by another member: the
  // two cases are deliberately indistinguishable, so this endpoint is not an ownership oracle.
  const now = toIsoSeconds(deps.clock.now());
  if (
    draft === null ||
    draft.authorId !== caller.memberId ||
    Date.parse(draft.expiresAt) <= Date.parse(now)
  ) {
    return submissionFailure('NOT_FOUND', 'DRAFT_NOT_FOUND', 'That draft is no longer available.');
  }

  let discarded: boolean;
  try {
    discarded = await deps.drafts.discard(draft.id);
  } catch {
    return submissionFailure(
      'SERVICE_DEGRADED',
      'DRAFT_STORE_UNAVAILABLE',
      'Your draft could not be discarded. Try again in a moment.',
    );
  }
  if (!discarded) {
    return submissionFailure('NOT_FOUND', 'DRAFT_NOT_FOUND', 'That draft is no longer available.');
  }

  const refusedAudit = await appendSubmissionAudit(deps, {
    actorId: caller.memberId,
    actorRole: 'member',
    action: 'submission.draft_discarded',
    entityType: 'SubmissionDraft',
    entityId: draft.id,
    occurredAt: now,
    ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
  });
  if (refusedAudit !== null) return refusedAudit;

  const answer: DraftDiscarded = { ok: true, discarded: true };
  if (input.idempotencyKey !== undefined) {
    await recordAnswer(deps, input.idempotencyKey, fingerprint, answer, now);
  }
  return answer;
}

/** Defensive branch for the impossible caller state; never reached after the guard. */
function refusedCaller(): SubmissionFailure {
  return submissionFailure(
    'FORBIDDEN_ROLE',
    'CALLER_UNRESOLVED',
    'This action needs a member session.',
  );
}
