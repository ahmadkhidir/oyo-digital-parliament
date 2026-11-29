/**
 * The backing module (`FEAT-005`, `C-017`, `C-018`, `C-085`).
 *
 * It owns the rules that decide who may back a submission, what a backing records at the moment it is
 * given, what withdrawal leaves behind, and when a count is held by the concentration rule. It never
 * merges two submissions, never rejects a member for a pattern the anomaly review is examining, and
 * never deletes a backing: a voided or withdrawn row stays readable (`packages/domain/AGENTS.md`
 * Discipline).
 */
export {
  BACKING_ANOMALY_REASONS,
  BACKING_IDENTITY_STATES,
  BACKING_STATES,
  backingFailure,
  type Backing,
  type BackingAnomalyReason,
  type BackingAnomalyVerdict,
  type BackingCounts,
  type BackingDayActivity,
  type BackingFailure,
  type BackingFailureCode,
  type BackingIdentityState,
  type BackingMemberView,
  type BackingState,
  type BackingSubmissionView,
  type BackingTally,
  type BackingWardWindowCount,
  type NewBacking,
} from './entities.ts';

export {
  BACKING_ANOMALY_DAILY_LIMIT,
  BACKING_ANOMALY_WINDOW_HOURS,
  BACKING_ID_PATTERN,
  BACKING_NEW_ACCOUNT_AGE_DAYS,
  BACKING_VOID_REASON_PATTERN,
  DEFAULT_BACKING_ANOMALY_LIMITS,
  anomalyWindow,
  backingCountState,
  evaluateBackingAnomaly,
  hasResolvedWard,
  isBackableSubmission,
  isOwnSubmission,
  readVoidReasonCode,
  windowStart,
  type BackingAnomalyLimits,
  type BackingAnomalyWindow,
} from './policies.ts';

export type {
  BackingActivityQuery,
  BackingAnalyticsEvent,
  BackingAnalyticsPort,
  BackingMemberPort,
  BackingPort,
  BackingPorts,
  BackingSubmissionPort,
} from './ports.ts';

export {
  backSubmission,
  type BackSubmissionInput,
  type BackSubmissionResult,
  type BackingQueued,
  type BackingRecorded,
} from './use-cases/back-submission.ts';
export {
  withdrawBacking,
  type BackingWithdrawn,
  type WithdrawBackingInput,
  type WithdrawBackingResult,
} from './use-cases/withdraw-backing.ts';
export {
  countBackings,
  type CountBackingsInput,
  type CountBackingsResult,
  type CountBackingsResultOk,
} from './use-cases/count-backings.ts';
export {
  voidBacking,
  type BackingVoided,
  type VoidBackingInput,
  type VoidBackingResult,
} from './use-cases/void-backing.ts';
