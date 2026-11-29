/**
 * Moving a commitment between statuses (`C-045`, `FEAT-007`, `FEAT-009`, `EVT-028`).
 *
 * The four statuses are `committed`, `delivered`, `slipped` and `dropped`. A move to `slipped` or
 * `dropped` states why, and the move is recorded as a CommitmentStatusChange so a quarterly report
 * card can show movement rather than only the current total. A dropped commitment stays in the
 * register; nothing is deleted.
 */
import {
  commitmentFailure,
  type Commitment,
  type CommitmentCaller,
  type CommitmentFailure,
  type CommitmentStatus,
  type CommitmentStatusChange,
} from '../entities.ts';
import {
  fieldsOf,
  readCommitmentStatus,
  readStatusReason,
  requireCommitmentStaff,
} from '../policies.ts';
import { toIsoSeconds } from '../../decision/policies.ts';
import type { CommitmentPorts } from '../ports.ts';
import {
  appendCommitmentAudit,
  emitCommitmentAnalytics,
  fingerprintOf,
  lookupReplay,
  recordAnswer,
  reusedKeyFailure,
  storeUnavailable,
} from '../support.ts';

/** The `C-045` request. */
export interface ChangeCommitmentStatusInput {
  readonly commitmentId: string;
  readonly toStatus: unknown;
  readonly reason?: unknown;
  /** The caller's instant is not trusted; the record's clock decides `changedAt`. */
  readonly changedAt?: unknown;
  /** The transport's `Idempotency-Key` (`C-001`). */
  readonly idempotencyKey?: string;
}

/** The `C-045` answer. */
export interface ChangedCommitmentStatus {
  readonly ok: true;
  readonly commitment: {
    readonly id: string;
    readonly status: CommitmentStatus;
    readonly statusReason?: string;
    readonly updatedAt: string;
  };
  readonly statusChange: CommitmentStatusChange;
}

/** The `C-045` result, or the refusal that stopped it. */
export type ChangeCommitmentStatusResult = ChangedCommitmentStatus | CommitmentFailure;

function isChangedStatus(value: unknown): value is ChangedCommitmentStatus {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    record['ok'] === true &&
    typeof record['statusChange'] === 'object' &&
    record['statusChange'] !== null
  );
}

/**
 * Moves one commitment to a new status.
 *
 * @param caller - The staff session recording the move.
 * @param deps - The commitment, idempotency, cache, audit, analytics, clock and identifier ports.
 * @param input - The commitment, the new status and the reason.
 */
export async function changeCommitmentStatus(
  caller: CommitmentCaller,
  deps: CommitmentPorts,
  input: ChangeCommitmentStatusInput,
): Promise<ChangeCommitmentStatusResult> {
  const refusedRole = requireCommitmentStaff(caller);
  if (refusedRole !== null) return refusedRole;
  if (caller.role !== 'response_staff') {
    return commitmentFailure(
      'FORBIDDEN_ROLE',
      'ROLE_NOT_PERMITTED',
      'Only response staff can change a commitment status.',
    );
  }
  if (typeof input.commitmentId !== 'string' || input.commitmentId.trim() === '') {
    return commitmentFailure(
      'VALIDATION_FAILED',
      'COMMITMENT_STATUS_CHANGE_INVALID',
      'Name the commitment whose status is changing.',
      { commitmentId: 'REQUIRED' },
    );
  }

  const status = readCommitmentStatus(input.toStatus);
  const reason = status.ok ? readStatusReason(input.reason, status.value) : null;
  const refused = fieldsOf(reason === null ? [status] : [status, reason]);
  if (!status.ok || reason === null || !reason.ok) {
    return commitmentFailure(
      'VALIDATION_FAILED',
      'COMMITMENT_STATUS_CHANGE_INVALID',
      'Check the status and the reason before recording the change.',
      refused,
    );
  }

  const fingerprint = fingerprintOf([input.commitmentId, status.value, reason.value]);
  if (input.idempotencyKey !== undefined) {
    const replay = await lookupReplay(deps, input.idempotencyKey, fingerprint, isChangedStatus);
    if (replay.kind === 'mismatch') return reusedKeyFailure();
    if (replay.kind === 'replay') return replay.result;
  }

  let commitment: Commitment | null;
  try {
    commitment = await deps.commitments.findById(input.commitmentId);
  } catch {
    return storeUnavailable(
      'COMMITMENT_STORE_UNAVAILABLE',
      'That commitment could not be read, so nothing was changed.',
    );
  }
  if (commitment === null) {
    return commitmentFailure(
      'NOT_FOUND',
      'COMMITMENT_NOT_FOUND',
      'That commitment does not exist.',
    );
  }
  if (commitment.status === status.value) {
    return commitmentFailure(
      'CONFLICT_ALREADY_DECIDED',
      'STATUS_UNCHANGED',
      'The commitment is already in that status.',
    );
  }

  const now = toIsoSeconds(deps.clock.now());
  let outcome: Awaited<ReturnType<CommitmentPorts['commitments']['changeStatus']>>;
  try {
    outcome = await deps.commitments.changeStatus({
      changeId: deps.identifiers.next('csc'),
      commitmentId: commitment.id,
      fromStatus: commitment.status,
      toStatus: status.value,
      reason: reason.value ?? '',
      changedById: caller.staffId,
      changedAt: now,
    });
  } catch {
    return storeUnavailable(
      'COMMITMENT_STORE_UNAVAILABLE',
      'The status change could not be recorded. Try again in a moment.',
    );
  }
  if (outcome.kind === 'missing') {
    return commitmentFailure(
      'NOT_FOUND',
      'COMMITMENT_NOT_FOUND',
      'That commitment does not exist.',
    );
  }
  if (outcome.kind === 'moved') {
    return commitmentFailure(
      'CONFLICT_ALREADY_DECIDED',
      'STATUS_CHANGED',
      'The commitment moved before this change was recorded. Reload it and try again.',
    );
  }

  const refusedAudit = await appendCommitmentAudit(deps, {
    actorId: caller.staffId,
    actorRole: 'response_staff',
    action: 'commitment.status_changed',
    entityType: 'Commitment',
    entityId: outcome.commitment.id,
    reason: reason.value ?? `STATUS_${status.value.toUpperCase()}`,
    occurredAt: now,
    ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
  });
  if (refusedAudit !== null) return refusedAudit;

  for (const scope of [
    { family: 'commitment_register' as const },
    { family: 'public_ledger' as const },
    { family: 'ward_report' as const, scopeId: outcome.commitment.wardId },
  ]) {
    try {
      await deps.cache.invalidate(scope);
    } catch {
      // A stale card for one more minute is better than a failed change (`C-075`).
    }
  }

  await emitCommitmentAnalytics(deps, {
    name: 'commitment_status_changed',
    properties: {
      from_status: outcome.statusChange.fromStatus,
      to_status: outcome.statusChange.toStatus,
      reason_present: outcome.statusChange.reason.trim() !== '',
    },
    subject: { kind: 'staff', staffId: caller.staffId },
  });

  const answer: ChangedCommitmentStatus = {
    ok: true,
    commitment: {
      id: outcome.commitment.id,
      status: outcome.commitment.status,
      ...(outcome.commitment.statusReason === undefined
        ? {}
        : { statusReason: outcome.commitment.statusReason }),
      updatedAt: outcome.commitment.updatedAt,
    },
    statusChange: outcome.statusChange,
  };
  if (input.idempotencyKey !== undefined) {
    await recordAnswer(deps, input.idempotencyKey, fingerprint, answer, now);
  }
  return answer;
}
