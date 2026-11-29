/**
 * The commitment domain types (`schema.md` Commitment, CommitmentStatusChange; `C-045`, `C-074`).
 *
 * A commitment is a dated, costed promise created by an accepted decision, and the thing the platform
 * exists to track. Its shape is the decision module's, because the two are written together when a
 * decision publishes; this module owns the changes that happen afterwards.
 */
import type {
  Commitment,
  DecisionCallerRole,
  DecisionCommitmentStatus,
  DecisionFieldReason,
} from '../decision/entities.ts';

export type { Commitment } from '../decision/entities.ts';
export type { DecisionCommitmentStatus as CommitmentStatus } from '../decision/entities.ts';

/** `Commitment.status` (`schema.md`). */
export const COMMITMENT_STATUSES = ['committed', 'delivered', 'slipped', 'dropped'] as const;

/** One recorded move between commitment statuses (`schema.md` CommitmentStatusChange). */
export interface CommitmentStatusChange {
  readonly id: string;
  readonly commitmentId: string;
  readonly fromStatus: DecisionCommitmentStatus;
  readonly toStatus: DecisionCommitmentStatus;
  readonly reason: string;
  readonly changedById: string;
  readonly changedAt: string;
}

/** The staff roles that reach a commitment surface (`C-045`, `C-074`). */
export type CommitmentCallerRole = DecisionCallerRole;

/** Who is asking. */
export interface CommitmentCaller {
  readonly staffId: string;
  readonly role: CommitmentCallerRole;
  readonly correlationId?: string;
}

/** The `C-001` failure codes a commitment surface can answer. */
export type CommitmentFailureCode =
  | 'VALIDATION_FAILED'
  | 'FORBIDDEN_ROLE'
  | 'NOT_FOUND'
  | 'CONFLICT_ALREADY_DECIDED'
  | 'POLICY_VIOLATION'
  | 'SERVICE_DEGRADED';

/** A field-level reason token from the frozen `C-001` set. */
export type CommitmentFieldReason = DecisionFieldReason;

/** Recovery metadata a refusal carries where its contract defines one (`C-001`). */
export interface CommitmentFailureMeta {
  /** `C-001`: the page a refused caller is sent to. */
  readonly recoveryPath?: string;
  /** `C-001`: the request's retry window, in seconds. */
  readonly retryAfterSeconds?: number;
  /** `C-043` as `C-074` applies it: the role that must approve a date inside the quarter. */
  readonly approvalBy?: 'campaign_director';
  /** The live decision a write is blocked by. */
  readonly existingDecisionId?: string;
}

/** A refused commitment operation, in the `C-001` shape the web layer wraps into an error envelope. */
export interface CommitmentFailure {
  readonly ok: false;
  readonly code: CommitmentFailureCode;
  /** Stable upper-snake token naming the specific reason. */
  readonly cause: string;
  readonly message: string;
  readonly fields: Readonly<Record<string, CommitmentFieldReason>>;
  readonly meta?: CommitmentFailureMeta;
}

/** Builds a refusal. */
export function commitmentFailure(
  code: CommitmentFailureCode,
  cause: string,
  message: string,
  fields: Readonly<Record<string, CommitmentFieldReason>> = {},
  meta?: CommitmentFailureMeta,
): CommitmentFailure {
  return meta === undefined
    ? { ok: false, code, cause, message, fields }
    : { ok: false, code, cause, message, fields, meta };
}

/** Whether a value is a commitment failure (used to narrow a replayed answer). */
export function isCommitmentFailure(value: unknown): value is CommitmentFailure {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<string, unknown>)['ok'] === false &&
    typeof (value as Record<string, unknown>)['code'] === 'string'
  );
}

/** The case a standalone commitment is attached to (`C-074` `createCommitment`). */
export interface CommitmentCase {
  readonly submissionId: string;
  readonly reference: string;
  readonly wardId?: string;
  readonly status: 'awaiting_decision' | 'decided' | 'withdrawn' | 'withheld' | 'out_of_area';
  readonly submittedAt: string;
}

/** The live decision a commitment is created under. */
export interface CommitmentDecision {
  readonly id: string;
  readonly submissionId: string;
  readonly type: 'commit' | 'decline' | 'refer';
}

/** The `Commitment` shape, re-exported for adapters that implement the port below. */
export type CommitmentRecord = Commitment;
