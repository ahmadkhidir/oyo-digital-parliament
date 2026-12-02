/**
 * The discourse module (`FEAT-006`, `FEAT-011`, `C-019`, `C-020`, `C-073`).
 *
 * It owns the rules that decide who may comment, what a comment's initial visibility is, what withdrawal
 * leaves behind, how the advisory label is attached and what the internal staff boundary returns. It
 * never deletes a comment: removal is a state change, and the text stays readable because the moderation
 * and legal record depend on it (`packages/domain/AGENTS.md` Discipline).
 */
export {
  APPEAL_STATUSES,
  COMMENT_ROUTING_FLAGS,
  COMMENT_STATUSES,
  DISCOURSE_STAFF_ROLES,
  MODERATION_ACTIONS,
  MODERATION_REVIEW_STATUSES,
  discourseFailure,
  type Appeal,
  type AppealStatus,
  type Comment,
  type CommentLegalHold,
  type CommentPage,
  type CommentQueued,
  type CommentRoutingFlag,
  type CommentStatus,
  type CommentSubmissionView,
  type CommentWithdrawn,
  type DiscourseCaller,
  type DiscourseFailure,
  type DiscourseFailureCode,
  type DiscourseFailureMeta,
  type DiscourseFieldReason,
  type DiscourseStaffRole,
  type ModerationAction,
  type ModerationActionKind,
  type ModerationReviewStatus,
  type NewComment,
  type OpenRemoval,
  type PostCommentResult,
  type PostedComment,
  type RoutingFlagAttached,
  type Rule,
  type WithdrawCommentResult,
} from './entities.ts';

export {
  COMMENT_BODY_MAX_LENGTH,
  COMMENT_BODY_MIN_LENGTH,
  COMMENT_ID_PATTERN,
  COMMENT_PAGE_DEFAULT_LIMIT,
  COMMENT_PAGE_MAX_LIMIT,
  SUBMISSION_ID_PATTERN,
  SUBMISSION_REFERENCE_PATTERN,
  commentInitialStatus,
  isCommentRoutingFlag,
  isCommentStatus,
  isCommentWithdrawable,
  isSubmissionReference,
  readCommentBody,
  readCommentPageLimit,
  readNamedEntityDeclaration,
  readRoutingFlag,
  routingFlagReasonToken,
  submissionCommentRefusal,
  toIsoSeconds,
  type Reading,
} from './policies.ts';

export type {
  DiscourseAnalyticsEvent,
  DiscourseAnalyticsPort,
  DiscourseCommentPort,
  DiscourseIdempotencyPort,
  DiscourseLegalReviewPort,
  DiscourseModerationPort,
  DiscoursePorts,
  DiscourseQueuedWritePort,
  DiscourseRateLimitPort,
  DiscourseRulePort,
  DiscourseSubmissionPort,
  RecordedDiscourseAnswer,
} from './ports.ts';

export {
  attachRoutingFlag,
  listComments,
  listOpenRemovals,
  listRules,
  postComment,
  readCommentFields,
  withdrawComment,
  type AttachRoutingFlagInput,
  type AttachRoutingFlagResult,
  type ListCommentsInput,
  type ListCommentsResult,
  type ListOpenRemovalsResult,
  type ListRulesResult,
  type PostCommentInput,
  type WithdrawCommentInput,
} from './use-cases/index.ts';

export {
  DISCOURSE_BOUNDARY_OPERATIONS,
  handleDiscourseBoundary,
  type DelegatedDiscourseOperation,
  type DelegatedDiscourseOperations,
  type DiscourseBoundaryCaller,
  type DiscourseBoundaryDeps,
  type DiscourseBoundaryOperation,
  type DiscourseBoundaryRequest,
  type DiscourseBoundaryResponse,
} from './boundary.ts';
