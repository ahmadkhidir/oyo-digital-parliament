/**
 * The pure rules of the commitment register (`C-045`, `C-074`, `FEAT-007`, `FEAT-009`).
 *
 * A commitment is a promise with a fixed shape. Its status moves only between the four recorded
 * values, every move states why, and a same-status call is a conflict rather than a silent second
 * change. Nothing here deletes: a dropped commitment stays in the register.
 */
import type { CommitmentFailure, CommitmentFieldReason, CommitmentStatus } from './entities.ts';
import { COMMITMENT_STATUSES, commitmentFailure } from './entities.ts';

/** `schema.md` Commitment.statusReason. */
export const COMMITMENT_STATUS_REASON_MAX_LENGTH = 1000;

/** `schema.md` Commitment.owner, reused for a standalone creation. */
export const COMMITMENT_OWNER_MAX_LENGTH = 160;

/** One reading of an input value. */
export type Reading<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly field: string; readonly reason: CommitmentFieldReason };

/** Whether a value names a commitment status. */
export function isCommitmentStatus(value: unknown): value is CommitmentStatus {
  return typeof value === 'string' && (COMMITMENT_STATUSES as readonly string[]).includes(value);
}

/** Reads the status a commitment moves to (`C-045`). */
export function readCommitmentStatus(value: unknown): Reading<CommitmentStatus> {
  if (value === undefined || value === null || value === '') {
    return { ok: false, field: 'toStatus', reason: 'REQUIRED' };
  }
  if (!isCommitmentStatus(value)) {
    return { ok: false, field: 'toStatus', reason: 'ENUM_MISMATCH' };
  }
  return { ok: true, value };
}

/**
 * Whether a move must state its reason.
 *
 * `C-045` (revision 1) requires one for every destination: a delivery that moved without a stated
 * cause is as unreadable as a slippage without one, and screen 08 says the reason is never left empty.
 */
export function requiresStatusReason(status: CommitmentStatus): boolean {
  return isCommitmentStatus(status);
}

/** Reads the reason for a status change; every change states one (`C-045`). */
export function readStatusReason(value: unknown): Reading<string> {
  if (value === undefined || value === null || value === '') {
    return { ok: false, field: 'reason', reason: 'REQUIRED' };
  }
  if (typeof value !== 'string') return { ok: false, field: 'reason', reason: 'PATTERN_MISMATCH' };
  const trimmed = value.trim();
  if (trimmed === '') return { ok: false, field: 'reason', reason: 'REQUIRED' };
  if (trimmed.length > COMMITMENT_STATUS_REASON_MAX_LENGTH) {
    return { ok: false, field: 'reason', reason: 'TOO_LONG' };
  }
  return { ok: true, value: trimmed };
}

/** Collects the field reasons of every failed reading into one map. */
export function fieldsOf(
  readings: readonly Reading<unknown>[],
): Record<string, CommitmentFieldReason> {
  const fields: Record<string, CommitmentFieldReason> = {};
  for (const reading of readings) {
    if (!reading.ok) fields[reading.field] = reading.reason;
  }
  return fields;
}

/** Refuses a caller whose role does not hold the commitment surface (`C-045`). */
export function requireCommitmentStaff(caller: {
  readonly role: string;
}): CommitmentFailure | null {
  return caller.role === 'response_staff' || caller.role === 'operator'
    ? null
    : commitmentFailure(
        'FORBIDDEN_ROLE',
        'ROLE_NOT_PERMITTED',
        'This action needs a response staff session.',
      );
}
