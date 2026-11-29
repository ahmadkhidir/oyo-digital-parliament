/**
 * Withdrawing one's own backing (`C-018`, `FEAT-005`).
 *
 * Removal is a state change: the backing row stays on the record with `state:"withdrawn"` and the
 * published count falls by one, so the number and the members behind it can still be audited. A member
 * whose backing is held by the anomaly review may withdraw it; the count is recalculated and stays
 * `under_review` while the concentration rule still fires (`C-085`).
 */
import {
  submissionFailure,
  type SubmissionCaller,
  type SubmissionFailure,
} from '../../entities.ts';
import { isSubmissionReference } from '../../policies.ts';
import {
  appendSubmissionAudit,
  fingerprintOf,
  lookupReplay,
  recordAnswer,
  reusedKeyFailure,
} from '../../use-cases/support.ts';
import { requireMemberCaller } from '../../use-cases/save-submission-draft.ts';
import { backingFailure, type BackingCounts, type BackingFailure } from '../entities.ts';
import type { BackingPorts } from '../ports.ts';
import { emitBackingAnalytics, nowIso, readBackingCounts } from './support.ts';

/** The `C-018` request. */
export interface WithdrawBackingInput {
  readonly reference: string;
  /** The transport's `Idempotency-Key`, which `C-001` requires on a state-changing call. */
  readonly idempotencyKey?: string;
}

/** The `C-018` answer. */
export interface BackingWithdrawn {
  readonly ok: true;
  readonly backing: {
    readonly id: string;
    readonly state: 'withdrawn';
  };
  readonly counts: BackingCounts;
}

/** The `C-018` result, or the refusal that stopped it. */
export type WithdrawBackingResult = BackingWithdrawn | BackingFailure;

function isBackingWithdrawn(value: unknown): value is BackingWithdrawn {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  const backing = record['backing'];
  return (
    record['ok'] === true &&
    typeof backing === 'object' &&
    backing !== null &&
    (backing as Record<string, unknown>)['state'] === 'withdrawn'
  );
}

/**
 * Withdraws the caller's own backing for one submission.
 *
 * @param caller - The member withdrawing.
 * @param deps - The submission, backing, idempotency, audit, analytics and clock ports.
 * @param input - The submission reference and the transport's idempotency key.
 */
export async function withdrawBacking(
  caller: SubmissionCaller,
  deps: BackingPorts,
  input: WithdrawBackingInput,
): Promise<WithdrawBackingResult> {
  const refused = requireMemberCaller(caller);
  if (refused !== null) return refused;
  if (caller.kind !== 'member') return unexpectedCaller();

  if (!isSubmissionReference(input.reference)) {
    return backingFailure(
      'VALIDATION_FAILED',
      'SUBMISSION_REFERENCE_INVALID',
      'That reference is not one the record uses.',
      { reference: 'PATTERN_MISMATCH' },
    );
  }

  const fingerprint = fingerprintOf([input.reference]);
  if (input.idempotencyKey !== undefined) {
    const replay = await lookupReplay(deps, input.idempotencyKey, fingerprint, isBackingWithdrawn);
    if (replay.kind === 'mismatch') return reusedKeyFailure();
    if (replay.kind === 'replay') return replay.result;
  }

  let submission: Awaited<ReturnType<BackingPorts['submissions']['findByReference']>>;
  try {
    submission = await deps.submissions.findByReference(input.reference);
  } catch {
    return backingFailure(
      'SERVICE_DEGRADED',
      'SUBMISSION_STORE_UNAVAILABLE',
      'That submission could not be read, so nothing was withdrawn.',
    );
  }
  if (submission === null) {
    return backingFailure('NOT_FOUND', 'SUBMISSION_NOT_FOUND', 'That submission does not exist.');
  }

  let existing: Awaited<ReturnType<BackingPorts['backings']['findLatestForMember']>>;
  try {
    existing = await deps.backings.findLatestForMember({
      submissionId: submission.id,
      memberId: caller.memberId,
    });
  } catch {
    return backingFailure(
      'SERVICE_DEGRADED',
      'BACKING_STORE_UNAVAILABLE',
      'Your backing could not be read, so nothing was withdrawn.',
    );
  }
  if (existing === null || existing.state === 'voided') return backingNotFound();
  if (existing.state === 'withdrawn') return alreadyWithdrawn();

  const now = nowIso(deps);
  let withdrawn: Awaited<ReturnType<BackingPorts['backings']['markWithdrawn']>>;
  try {
    withdrawn = await deps.backings.markWithdrawn(existing.id);
  } catch {
    return backingFailure(
      'SERVICE_DEGRADED',
      'BACKING_STORE_UNAVAILABLE',
      'Your backing could not be withdrawn. Try again in a moment.',
    );
  }
  if (withdrawn === null) return alreadyWithdrawn();

  let counts: BackingCounts;
  try {
    counts = await readBackingCounts(deps, submission.id, now);
  } catch {
    return backingFailure(
      'SERVICE_DEGRADED',
      'BACKING_STORE_UNAVAILABLE',
      'The backing was withdrawn but its count could not be read. Reload the page.',
    );
  }

  const refusedAudit = await appendSubmissionAudit(deps, {
    actorId: caller.memberId,
    actorRole: 'member',
    action: 'backing.withdrawn',
    entityType: 'Backing',
    entityId: withdrawn.id,
    reason: 'WITHDRAWN_BY_MEMBER',
    occurredAt: now,
    ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
  });
  if (refusedAudit !== null) return refusedAudit;

  await emitBackingAnalytics(deps, [
    {
      subject: { kind: 'member', memberId: caller.memberId },
      name: 'backing_withdrawn',
      properties: { submission_id: submission.id },
    },
  ]);

  const answer: BackingWithdrawn = {
    ok: true,
    backing: { id: withdrawn.id, state: 'withdrawn' },
    counts,
  };
  if (input.idempotencyKey !== undefined) {
    await recordAnswer(deps, input.idempotencyKey, fingerprint, answer, now);
  }
  return answer;
}

/** `C-018`: no active backing exists for this member and submission. */
function backingNotFound(): BackingFailure {
  return backingFailure(
    'NOT_FOUND',
    'BACKING_NOT_FOUND',
    'You do not have an active backing on this submission.',
  );
}

/** `C-018`: a withdrawn backing is a resolved state, not a second withdrawal. */
function alreadyWithdrawn(): BackingFailure {
  return backingFailure(
    'CONFLICT_ALREADY_DECIDED',
    'BACKING_ALREADY_WITHDRAWN',
    'That backing has already been withdrawn.',
  );
}

/** Defensive branch for the impossible caller state; never reached after the guard. */
function unexpectedCaller(): SubmissionFailure {
  return submissionFailure(
    'FORBIDDEN_ROLE',
    'CALLER_UNRESOLVED',
    'This action needs a member session.',
  );
}
