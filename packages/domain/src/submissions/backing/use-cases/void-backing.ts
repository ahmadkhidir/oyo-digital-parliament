/**
 * Voiding a backing after anomaly review (`C-085`, `EVT-017`, `FEAT-005`).
 *
 * The anomaly job detains a concentrated count; a reviewer confirms the pattern and voids the individual
 * backings it names. Voiding is a state change, never a delete, so the row stays readable and the count
 * it inflated can be reconstructed later. The members are never rejected: a voided backing is the
 * record's correction, not the member's fault.
 *
 * This is the domain half of `C-085`; the hourly schedule and the window bookkeeping belong to the
 * worker that calls it. A reviewer is always named on the audit record, because `C-085` requires one.
 */
import type { SubmissionCaller } from '../../entities.ts';
import { appendSubmissionAudit } from '../../use-cases/support.ts';
import { backingFailure, type BackingCounts, type BackingFailure } from '../entities.ts';
import { BACKING_ID_PATTERN, readVoidReasonCode } from '../policies.ts';
import type { BackingPorts } from '../ports.ts';
import { emitBackingAnalytics, nowIso, readBackingCounts } from './support.ts';

/** The `C-085` void request. */
export interface VoidBackingInput {
  readonly backingId: string;
  /** The stable reason the review confirmed, for example `CONCENTRATED_NEW_ACCOUNTS`. */
  readonly reasonCode: string;
}

/** The `C-085` answer. */
export interface BackingVoided {
  readonly ok: true;
  readonly backing: {
    readonly id: string;
    readonly submissionId: string;
    readonly state: 'voided';
  };
  readonly counts: BackingCounts;
}

/** The void result, or the refusal that stopped it. */
export type VoidBackingResult = BackingVoided | BackingFailure;

/**
 * Voids one active backing.
 *
 * @param caller - The staff user confirming the review.
 * @param deps - The backing, audit, analytics and clock ports.
 * @param input - The backing identifier and the reason the review confirmed.
 */
export async function voidBacking(
  caller: SubmissionCaller,
  deps: BackingPorts,
  input: VoidBackingInput,
): Promise<VoidBackingResult> {
  const refused = requireStaffCaller(caller);
  if (refused !== null) return refused;
  if (caller.kind !== 'staff') return unexpectedCaller();

  if (typeof input.backingId !== 'string' || !BACKING_ID_PATTERN.test(input.backingId)) {
    return backingFailure(
      'VALIDATION_FAILED',
      'BACKING_ID_INVALID',
      'That is not a backing identifier the record uses.',
      { backingId: 'PATTERN_MISMATCH' },
    );
  }
  const reason = readVoidReasonCode(input.reasonCode);
  if (!reason.ok) {
    return backingFailure(
      'VALIDATION_FAILED',
      'BACKING_VOID_REASON_INVALID',
      'A void needs a stable reason code.',
      { [reason.field]: reason.reason },
    );
  }

  let existing: Awaited<ReturnType<BackingPorts['backings']['findById']>>;
  try {
    existing = await deps.backings.findById(input.backingId);
  } catch {
    return backingFailure(
      'SERVICE_DEGRADED',
      'BACKING_STORE_UNAVAILABLE',
      'That backing could not be read, so nothing was voided.',
    );
  }
  if (existing === null) {
    return backingFailure('NOT_FOUND', 'BACKING_NOT_FOUND', 'That backing does not exist.');
  }
  if (existing.state !== 'active') return notActive();

  let voided: Awaited<ReturnType<BackingPorts['backings']['markVoided']>>;
  try {
    voided = await deps.backings.markVoided(existing.id);
  } catch {
    return backingFailure(
      'SERVICE_DEGRADED',
      'BACKING_STORE_UNAVAILABLE',
      'That backing could not be voided. Try again in a moment.',
    );
  }
  if (voided === null) return notActive();

  const now = nowIso(deps);
  let counts: BackingCounts;
  try {
    counts = await readBackingCounts(deps, voided.submissionId, now);
  } catch {
    return backingFailure(
      'SERVICE_DEGRADED',
      'BACKING_STORE_UNAVAILABLE',
      'The backing was voided but its count could not be read. Reload the page.',
    );
  }

  const refusedAudit = await appendSubmissionAudit(deps, {
    actorId: caller.staffId,
    actorRole: caller.role,
    action: 'backing.voided',
    entityType: 'Backing',
    entityId: voided.id,
    reason: reason.value,
    occurredAt: now,
    ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
  });
  if (refusedAudit !== null) return refusedAudit;

  await emitBackingAnalytics(deps, [
    {
      subject: { kind: 'member', memberId: voided.memberId },
      name: 'backing_voided',
      properties: { reason_code: reason.value },
    },
  ]);

  return {
    ok: true,
    backing: { id: voided.id, submissionId: voided.submissionId, state: 'voided' },
    counts,
  };
}

/** `C-001` `FORBIDDEN_ROLE` for the two caller kinds that cannot adjudicate an anomaly. */
function requireStaffCaller(caller: SubmissionCaller): BackingFailure | null {
  if (caller.kind === 'public') {
    return backingFailure(
      'UNAUTHENTICATED',
      'STAFF_SESSION_REQUIRED',
      'An anomaly review needs a staff session.',
      {},
      { recoveryPath: '/staff/sign-in' },
    );
  }
  if (caller.kind === 'member') {
    return backingFailure(
      'FORBIDDEN_ROLE',
      'STAFF_SESSION_REQUIRED',
      'A member cannot adjudicate an anomaly review.',
    );
  }
  return null;
}

/** `C-001` `CONFLICT_ALREADY_DECIDED`: only an active backing can be voided. */
function notActive(): BackingFailure {
  return backingFailure(
    'CONFLICT_ALREADY_DECIDED',
    'BACKING_NOT_ACTIVE',
    'That backing is no longer active, so it cannot be voided.',
  );
}

/** Defensive branch for the impossible caller state; never reached after the guard. */
function unexpectedCaller(): BackingFailure {
  return backingFailure(
    'FORBIDDEN_ROLE',
    'CALLER_UNRESOLVED',
    'This action needs a staff session.',
  );
}
