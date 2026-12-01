/**
 * Withdrawing one's own submission (`C-015`, `FEAT-003`, `FEAT-008`).
 *
 * Removal is a state change: the submission stays on the record with `status:"withdrawn"` and
 * `withdrawnAt`, its backings stay recorded, and a commitment the decision created stays in the
 * register marked `withdrawnByAuthor` (`packages/domain/AGENTS.md` Discipline). An open legal review
 * refuses the withdrawal until it is decided, and the answer names the date the case is next reviewed.
 */
import {
  submissionFailure,
  type Submission,
  type SubmissionCaller,
  type SubmissionFailure,
  type WithdrawnCommitmentMarker,
} from '../entities.ts';
import { isSubmissionReference, toIsoSeconds } from '../policies.ts';
import type { CacheFamily, CacheInvalidation } from '../../ports/cache.ts';
import type { SubmissionPorts } from '../ports.ts';
import {
  appendSubmissionAudit,
  fingerprintOf,
  lookupReplay,
  recordAnswer,
  reusedKeyFailure,
} from './support.ts';
import { requireMemberCaller } from './save-submission-draft.ts';

/** The `C-015` request. */
export interface WithdrawSubmissionInput {
  readonly reference: string;
  /** The author's stated reason, when they give one; the record keeps it on the audit entry. */
  readonly reason?: string | null;
  /** The transport's `Idempotency-Key` (`C-001`). */
  readonly idempotencyKey?: string;
}

/** The `C-015` answer. */
export interface WithdrawalResultOk {
  readonly ok: true;
  readonly submission: {
    readonly reference: string;
    readonly status: 'withdrawn';
    readonly withdrawnAt: string;
  };
  /** Backings the submission keeps: withdrawing a submission does not withdraw support for it. */
  readonly backingsRetained: number;
  readonly commitment: WithdrawnCommitmentMarker | null;
  /**
   * The cache families the withdrawal cleared (`C-075`).
   *
   * A family is listed only once its invalidation answered, so a cache that refused leaves the list
   * empty while the withdrawal itself stands.
   */
  readonly invalidated: readonly CacheFamily[];
}

/** The `C-015` result, or the refusal that stopped it. */
export type WithdrawSubmissionResult = WithdrawalResultOk | SubmissionFailure;

function isWithdrawalResult(value: unknown): value is WithdrawalResultOk {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  const submission = record['submission'];
  return (
    record['ok'] === true &&
    typeof submission === 'object' &&
    submission !== null &&
    (submission as Record<string, unknown>)['status'] === 'withdrawn'
  );
}

/**
 * Withdraws one submission for its author.
 *
 * @param caller - The member withdrawing.
 * @param deps - The submission, legal-hold, commitment, search, idempotency, cache, audit, clock and
 *   identifier ports.
 * @param input - The reference and the author's optional reason.
 */
export async function withdrawSubmission(
  caller: SubmissionCaller,
  deps: SubmissionPorts,
  input: WithdrawSubmissionInput,
): Promise<WithdrawSubmissionResult> {
  const refused = requireMemberCaller(caller);
  if (refused !== null) return refused;
  if (caller.kind !== 'member') return unexpectedCaller();

  if (!isSubmissionReference(input.reference)) {
    return submissionFailure(
      'VALIDATION_FAILED',
      'SUBMISSION_REFERENCE_INVALID',
      'That reference is not one the record uses.',
      { reference: 'PATTERN_MISMATCH' },
    );
  }

  const fingerprint = fingerprintOf([input.reference, input.reason]);
  if (input.idempotencyKey !== undefined) {
    const replay = await lookupReplay(deps, input.idempotencyKey, fingerprint, isWithdrawalResult);
    if (replay.kind === 'mismatch') return reusedKeyFailure();
    if (replay.kind === 'replay') return replay.result;
  }

  let submission: Submission | null;
  try {
    submission = await deps.submissions.findByReference(input.reference);
  } catch {
    return submissionFailure(
      'SERVICE_DEGRADED',
      'SUBMISSION_STORE_UNAVAILABLE',
      'That submission could not be read, so nothing was withdrawn.',
    );
  }
  if (submission === null) {
    return submissionFailure(
      'NOT_FOUND',
      'SUBMISSION_NOT_FOUND',
      'That submission does not exist.',
    );
  }
  if (submission.authorId !== caller.memberId) {
    return submissionFailure(
      'FORBIDDEN_ROLE',
      'NOT_THE_AUTHOR',
      'Only the author can withdraw this submission.',
    );
  }
  if (submission.status === 'withdrawn') {
    return submissionFailure(
      'CONFLICT_ALREADY_DECIDED',
      'ALREADY_WITHDRAWN',
      'This submission has already been withdrawn.',
    );
  }

  let hold: Awaited<ReturnType<SubmissionPorts['legalHolds']['findOpenForSubmission']>>;
  try {
    hold = await deps.legalHolds.findOpenForSubmission(submission.id);
  } catch {
    return submissionFailure(
      'SERVICE_DEGRADED',
      'LEGAL_HOLD_UNAVAILABLE',
      'The legal status of this submission could not be checked, so nothing was withdrawn.',
    );
  }
  if (hold !== null) {
    return submissionFailure(
      'LEGAL_HOLD',
      'LEGAL_REVIEW_OPEN',
      'This submission is under legal review. It can be withdrawn once that is decided.',
      {},
      { reviewDate: hold.reviewAt },
    );
  }

  const now = toIsoSeconds(deps.clock.now());
  let withdrawn: boolean;
  try {
    withdrawn = await deps.submissions.markWithdrawn({
      submissionId: submission.id,
      withdrawnAt: now,
    });
  } catch {
    return submissionFailure(
      'SERVICE_DEGRADED',
      'SUBMISSION_STORE_UNAVAILABLE',
      'That submission could not be withdrawn. Try again in a moment.',
    );
  }
  if (!withdrawn) {
    return submissionFailure(
      'CONFLICT_ALREADY_DECIDED',
      'ALREADY_WITHDRAWN',
      'This submission has already been withdrawn.',
    );
  }

  let commitment: WithdrawnCommitmentMarker | null;
  let backingsRetained: number;
  try {
    commitment = await deps.commitments.markWithdrawnByAuthor({
      submissionId: submission.id,
      withdrawnAt: now,
    });
    backingsRetained = await deps.submissions.countBackings(submission.id);
    // `C-038` promises a search that never returns a withdrawn body; the projection is derived, so
    // removing the row is not a change to the record.
    await deps.search.remove(submission.id);
  } catch {
    return submissionFailure(
      'SERVICE_DEGRADED',
      'SUBMISSION_STORE_UNAVAILABLE',
      'The withdrawal could not be completed. Try again in a moment.',
    );
  }

  const refusedAudit = await appendSubmissionAudit(deps, {
    actorId: caller.memberId,
    actorRole: 'member',
    action: 'submission.withdrawn',
    entityType: 'Submission',
    entityId: submission.id,
    reason:
      typeof input.reason === 'string' && input.reason.trim().length > 0
        ? input.reason.trim()
        : 'WITHDRAWN_BY_AUTHOR',
    occurredAt: now,
    ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
  });
  if (refusedAudit !== null) return refusedAudit;

  const invalidated = await invalidateWithdrawalCaches(deps, submission, commitment);

  const answer: WithdrawalResultOk = {
    ok: true,
    submission: { reference: submission.reference, status: 'withdrawn', withdrawnAt: now },
    backingsRetained,
    commitment,
    invalidated,
  };
  if (input.idempotencyKey !== undefined) {
    await recordAnswer(deps, input.idempotencyKey, fingerprint, answer, now);
  }
  return answer;
}

/**
 * Clears the copies a withdrawal makes stale (`C-015`, `C-018`, `C-038`, `C-075`).
 *
 * Removal here is a state change, and every public place that renders the submission's state is
 * affected:
 *
 * - the ledger keeps the row and relabels it `withdrawn`, so a cached copy would otherwise publish
 *   the label it held before the author acted;
 * - the register keeps the commitment, marked `withdrawnByAuthor`, but only when this submission
 *   created one - a submission with no commitment changes nothing there;
 * - search loses the submission's projection row (`C-038`), so the family that serves search copies
 *   is cleared in full: a query is not scoped to one reference;
 * - the ward's report counts the record, so the family is cleared at that ward's scope.
 *
 * A cache that refuses is not a reason to fail a withdrawal that has already been recorded: the
 * pre-warmer clears it on its next pass, so each refusal is swallowed and the answer states only the
 * families that actually answered (`C-075`).
 *
 * @param deps - The submission ports, for the optional invalidator the deployable supplies.
 * @param submission - The submission as it read before the write, for its ward.
 * @param commitment - The marker the write returned, or `null` when no commitment existed.
 * @returns The families this withdrawal cleared, in the order they answered.
 */
async function invalidateWithdrawalCaches(
  deps: SubmissionPorts,
  submission: Submission,
  commitment: WithdrawnCommitmentMarker | null,
): Promise<readonly CacheFamily[]> {
  if (deps.cache === undefined) return [];
  const scopes: CacheInvalidation[] = [
    { family: 'public_ledger' },
    ...(commitment === null ? [] : [{ family: 'commitment_register' as const }]),
    { family: 'search_results' },
    ...(submission.wardId === undefined
      ? []
      : [{ family: 'ward_report' as const, scopeId: submission.wardId }]),
  ];
  const invalidated: CacheFamily[] = [];
  for (const scope of scopes) {
    try {
      await deps.cache.invalidate(scope);
      invalidated.push(scope.family);
    } catch {
      // A stale copy for one more minute is better than a failed withdrawal (`C-075`).
    }
  }
  return invalidated;
}

/** Defensive branch for the impossible caller state; never reached after the guard. */
function unexpectedCaller(): SubmissionFailure {
  return submissionFailure(
    'FORBIDDEN_ROLE',
    'CALLER_UNRESOLVED',
    'This action needs a member session.',
  );
}
