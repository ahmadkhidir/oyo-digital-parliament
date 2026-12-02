/**
 * The legal module (`FEAT-014`, `C-022`, `C-053`, `C-054`).
 *
 * It owns the queue the legal reviewer reads, the report a member raises, the four decisions - clear,
 * withhold, take down and restore - and the review date a hold carries. It never deletes a submission
 * or comment, never publishes a note that repeats the allegation, and never releases a defamation hold
 * without the campaign director (`packages/domain/AGENTS.md` Discipline).
 *
 * The shared `Comment` and `Submission` vocabulary reaches the package root from its own module, so
 * this barrel exports only what the legal surfaces add.
 */
export {
  LEGAL_CASE_TYPES,
  LEGAL_DECISION_STATUSES,
  LEGAL_REASON_CATEGORIES,
  LEGAL_REVIEW_STATUSES,
  isLegalFailure,
  legalFailure,
  type ContentReported,
  type DecideLegalReviewResult,
  type LegalAnalyticsEvent,
  type LegalCaller,
  type LegalCaseRow,
  type LegalCaseType,
  type LegalCommentItem,
  type LegalDecisionResult,
  type LegalDecisionStatus,
  type LegalFailure,
  type LegalFailureCode,
  type LegalFailureMeta,
  type LegalFieldReason,
  type LegalQueueRead,
  type LegalReasonCategory,
  type LegalReview,
  type LegalReviewDateSet,
  type LegalReviewStatus,
  type LegalSubmissionItem,
  type ReadLegalReviewQueueResult,
  type ReportContentResult,
  type SetLegalReviewDateResult,
} from './entities.ts';

export {
  DATE_TIME_PATTERN,
  LEGAL_OUTCOME_REASON_MAX_LENGTH,
  LEGAL_PUBLIC_NOTE_MAX_LENGTH,
  LEGAL_QUEUE_DEFAULT_LIMIT,
  LEGAL_QUEUE_MAX_LIMIT,
  LEGAL_REASON_MAX_LENGTH,
  LEGAL_RESTORED_NOTE,
  LEGAL_REVIEWED_NOTE,
  LEGAL_REVIEW_WINDOW_DAYS,
  PUBLIC_NOTE_OVERLAP_WORDS,
  caseTypeOf,
  commentStatusForDecision,
  daysBetween,
  daysOpenOf,
  daysWithheldOf,
  isCommentId,
  isLegalDecisionStatus,
  isLegalReasonCategory,
  isLegalReviewId,
  isLegalReviewStatus,
  isOpenLegalReview,
  isReviewDateAllowed,
  isSubmissionId,
  legalReviewDateOf,
  mediaVisibilityForDecision,
  publicNoteForDecision,
  publicNoteRepeatsAllegation,
  readDateTime,
  restoredFromOf,
  submissionStatusForDecision,
} from './policies.ts';

export type {
  LegalCaseRecord,
  LegalClaimPort,
  LegalCommentPort,
  LegalDecisionWrite,
  LegalDecisionWriteInput,
  LegalIdempotencyPort,
  LegalMediaPort,
  LegalNoticePort,
  LegalPorts,
  LegalQueuePage,
  LegalQueueQuery,
  LegalRateLimitPort,
  LegalReviewerPort,
  LegalReviewPort,
  LegalSubmissionMedia,
  LegalSubmissionPort,
  NewLegalReview,
  RecordedLegalAnswer,
} from './ports.ts';

export {
  decideLegalReview,
  readLegalReviewQueue,
  reportContent,
  setLegalReviewDate,
  type DecideLegalReviewInput,
  type ReadLegalReviewQueueInput,
  type ReportContentInput,
  type SetLegalReviewDateInput,
} from './use-cases/index.ts';
