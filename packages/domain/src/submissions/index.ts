/**
 * The submission module (`FEAT-003`): the private draft, publication, withdrawal, the public record
 * read and the similar-submission fallback.
 *
 * The module owns the rules that decide what a resident may publish, what state a publication starts
 * in, how long a draft is kept, when the record reads as overdue and what a withdrawal leaves behind.
 * It never publishes on model output, never merges two submissions and never deletes a published
 * record (`C-012` to `C-015`, `C-023`, `C-072`, `packages/domain/AGENTS.md` Discipline).
 */
export {
  COST_BANDS,
  SIMILAR_SUBMISSION_CHOICES,
  SUBMISSION_CALLER_ROLES,
  SUBMISSION_DRAFT_STATUSES,
  SUBMISSION_PILLARS,
  SUBMISSION_STATUSES,
  submissionFailure,
  type CommentStatus,
  type CommitmentStatus,
  type CostBand,
  type DecisionType,
  type SimilarSubmissionCandidate,
  type SimilarSubmissionChoice,
  type Submission,
  type SubmissionCaller,
  type SubmissionCallerRole,
  type SubmissionDraft,
  type SubmissionDraftStatus,
  type SubmissionFailure,
  type SubmissionFailureCode,
  type SubmissionFailureMeta,
  type SubmissionFieldReason,
  type SubmissionLegalHold,
  type SubmissionPillar,
  type SubmissionRecord,
  type SubmissionRecordBacking,
  type SubmissionRecordComment,
  type SubmissionRecordCommitment,
  type SubmissionRecordData,
  type SubmissionRecordDecision,
  type SubmissionRecordSubmissionData,
  type SubmissionRecordWard,
  type SubmissionRecordWardSpread,
  type SubmissionSource,
  type SubmissionType,
  type SubmissionWardStatus,
  type WithdrawnCommitmentMarker,
} from './entities.ts';

export {
  COMMENT_PAGE_DEFAULT_LIMIT,
  COMMENT_PAGE_MAX_LIMIT,
  DECISION_WINDOW_DAYS,
  DRAFT_RETENTION_DAYS,
  SIMILARITY_THRESHOLD,
  SIMILAR_CANDIDATE_LIMIT,
  SUBMISSION_AUTHORITY_MAX_LENGTH,
  SUBMISSION_BODY_MAX_LENGTH,
  SUBMISSION_BODY_MIN_LENGTH,
  SUBMISSION_LOCATION_MAX_LENGTH,
  SUBMISSION_REFERENCE_PATTERN,
  countsInPublicRecord,
  decisionDueAt,
  draftExpiresAt,
  initialSubmissionStatus,
  isCostBand,
  isDraftExpired,
  isLocationScope,
  isOverdue,
  isSubmissionDraftStatus,
  isSubmissionPillar,
  isSubmissionReference,
  isSubmissionStatus,
  isSubmissionType,
  normaliseSubmissionText,
  readBody,
  readCommentLimit,
  readContainsNamedEntity,
  readCostBand,
  readLocationScope,
  readLocationText,
  readPillar,
  readResponsibleAuthority,
  readSimilarSubmissionChoice,
  readSubmissionType,
  similarityScore,
  submissionTokens,
} from './policies.ts';

export type {
  NewSubmission,
  RecordedSubmissionAnswer,
  SimilarSubmissionResult,
  SubmissionAnalyticsEvent,
  SubmissionAnalyticsPort,
  SubmissionCommitmentPort,
  SubmissionDraftPort,
  SubmissionIdempotencyPort,
  SubmissionLegalHoldPort,
  SubmissionMemberPort,
  SubmissionMemberState,
  SubmissionPort,
  SubmissionPorts,
  SubmissionQueuedWritePort,
  SubmissionRateLimitPort,
  SubmissionReadingReason,
  SubmissionRecordPort,
  SubmissionRecordQuery,
  SubmissionSearchPort,
} from './ports.ts';

export {
  SUBMISSION_BOUNDARY_OPERATIONS,
  handleSubmissionBoundary,
  type DelegatedSubmissionOperation,
  type DelegatedSubmissionOperations,
  type SubmissionBoundaryCaller,
  type SubmissionBoundaryDeps,
  type SubmissionBoundaryOperation,
  type SubmissionBoundaryRequest,
  type SubmissionBoundaryResponse,
} from './boundary.ts';

export {
  saveSubmissionDraft,
  readDraftFields,
  requireMemberCaller,
  type DraftSaveQueued,
  type DraftSaved,
  type SaveSubmissionDraftInput,
  type SaveSubmissionDraftResult,
} from './use-cases/save-submission-draft.ts';
export {
  discardSubmissionDraft,
  type DiscardSubmissionDraftInput,
  type DiscardSubmissionDraftResult,
  type DraftDiscarded,
} from './use-cases/discard-submission-draft.ts';
export {
  publishSubmission,
  readPublicationFields,
  validatePublication,
  type PublicationQueued,
  type PublishSubmissionInput,
  type PublishSubmissionResult,
  type PublishedSubmission,
} from './use-cases/publish-submission.ts';
export {
  withdrawSubmission,
  type WithdrawSubmissionInput,
  type WithdrawSubmissionResult,
  type WithdrawalResultOk,
} from './use-cases/withdraw-submission.ts';
export {
  readSubmissionRecord,
  type ReadSubmissionRecordInput,
  type ReadSubmissionRecordResult,
} from './use-cases/read-submission-record.ts';
export {
  listWardSubmissions,
  type ListWardSubmissionsInput,
  type ListWardSubmissionsResult,
} from './use-cases/list-ward-submissions.ts';
export {
  findSimilarSubmissions,
  type FindSimilarSubmissionsInput,
  type FindSimilarSubmissionsResult,
} from './use-cases/find-similar-submissions.ts';

export * from './backing/index.ts';
