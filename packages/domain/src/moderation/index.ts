/**
 * The moderation module (`FEAT-011`, `C-021`, `C-049` to `C-052`).
 *
 * It owns the review of a removal: the queue the external reviewer reads, the action a moderator records,
 * the appeal an author raises and the decision that upholds, reverses or reassigns the case. It never
 * deletes a comment, never publishes a commitment without a person, and never decides a case for a
 * reviewer who is the subject of the comment (`packages/domain/AGENTS.md` Discipline).
 *
 * The shared `Comment`, `Rule`, `ModerationAction` and `Appeal` shapes and their enum constants reach the
 * package root from the discourse module, so this barrel exports only what the moderation surfaces add.
 */
export {
  MODERATION_STAFF_ROLES,
  isModerationFailure,
  moderationFailure,
  type AppealCaseAction,
  type AppealCaseRow,
  type AppealCreated,
  type AppealDecision,
  type AppealQueueRead,
  type CreateAppealResult,
  type DecideAppealResult,
  type ModerationAnalyticsEvent,
  type ModerationCaller,
  type ModerationCaseAppeal,
  type ModerationCaseRow,
  type ModerationCaseRule,
  type ModerationFailure,
  type ModerationFailureCode,
  type ModerationFailureMeta,
  type ModerationFieldReason,
  type ModerationQueueRead,
  type ModerationRecorded,
  type ModerationStaffRole,
  type ModerateCommentResult,
  type ReadAppealQueueResult,
  type ReadModerationQueueResult,
} from './entities.ts';

export {
  APPEAL_REASON_MAX_LENGTH,
  MODERATION_QUEUE_DEFAULT_LIMIT,
  MODERATION_QUEUE_MAX_LIMIT,
  MODERATION_REASON_MAX_LENGTH,
  MODERATION_WINDOW_DAYS,
  OUTCOME_REASON_MAX_LENGTH,
  RESTORATION_NOTE,
  analyticsRuleCode,
  commentStatusBeforeHold,
  commentStatusForAction,
  decideByOf,
  hasLiveAppeal,
  hasReversedRemoval,
  isPastDecisionWindow,
  latestRemoval,
  removalWithoutRule,
  reviewStatusForAction,
} from './policies.ts';

export type {
  AppealCasePage,
  AppealCaseRecord,
  AppealQueueQuery,
  ModerationActionPort,
  ModerationActionWrite,
  ModerationAnalyticsPort,
  ModerationAppealPort,
  ModerationCasePage,
  ModerationCaseRecord,
  ModerationCommentPort,
  ModerationIdempotencyPort,
  ModerationLegalHold,
  ModerationLegalReviewPort,
  ModerationPorts,
  ModerationQueueQuery,
  ModerationReviewDecision,
  ModerationRulePort,
  ModerationSubjectPort,
  ModerationSubmissionPort,
  NewAppeal,
  NewModerationAction,
  RecordedModerationAnswer,
} from './ports.ts';

export {
  APPEAL_DECISIONS,
  createAppeal,
  decideAppeal,
  moderateComment,
  readAppealQueue,
  readModerationQueue,
  type AppealDecisionStatus,
  type CreateAppealInput,
  type DecideAppealInput,
  type ModerateCommentInput,
  type ReadAppealQueueInput,
  type ReadModerationQueueInput,
} from './use-cases/index.ts';
