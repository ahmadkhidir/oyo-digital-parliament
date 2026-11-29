/**
 * The commitment module (`FEAT-007`, `FEAT-009`): the register entry a commit creates, the status
 * change that records its movement, and the withdrawal marker that outlives its author.
 *
 * A commitment is a promise with a fixed shape: a dated, costed, owned answer that stays in the
 * register when it is delivered, slipped, dropped or withdrawn. Nothing here deletes one.
 */
export {
  commitmentFailure,
  isCommitmentFailure,
  type Commitment,
  type CommitmentCaller,
  type CommitmentCallerRole,
  type CommitmentCase,
  type CommitmentDecision,
  type CommitmentFailure,
  type CommitmentFailureCode,
  type CommitmentFailureMeta,
  type CommitmentFieldReason,
  type CommitmentRecord,
  type CommitmentStatusChange,
} from './entities.ts';

export {
  COMMITMENT_OWNER_MAX_LENGTH,
  COMMITMENT_STATUS_REASON_MAX_LENGTH,
  isCommitmentStatus,
  readCommitmentStatus,
  readStatusReason,
  requireCommitmentStaff,
  requiresStatusReason,
} from './policies.ts';

export type {
  CommitmentAnalyticsEvent,
  CommitmentAnalyticsPort,
  CommitmentCasePort,
  CommitmentDecisionPort,
  CommitmentIdempotencyPort,
  CommitmentPort,
  CommitmentPorts,
  CommitmentStatusChangeOutcome,
  CommitmentStatusChangeWrite,
  RecordedCommitmentAnswer,
} from './ports.ts';

export {
  changeCommitmentStatus,
  type ChangeCommitmentStatusInput,
  type ChangeCommitmentStatusResult,
  type ChangedCommitmentStatus,
} from './use-cases/change-commitment-status.ts';
export {
  createCommitment,
  type CreateCommitmentInput,
  type CreateCommitmentResult,
  type CreatedCommitment,
} from './use-cases/create-commitment.ts';
export {
  getCommitment,
  type CommitmentRead,
  type GetCommitmentInput,
  type GetCommitmentResult,
} from './use-cases/get-commitment.ts';
