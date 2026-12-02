/**
 * The repository export surface (`packages/db/AGENTS.md` Structure).
 *
 * One repository per domain port. Only this barrel is exported from the package root; an entity
 * module is never a repository.
 */
export {
  analyticsRetentionInstant,
  createAnalyticsEventRepository,
  type AnalyticsEventRepository,
} from './analytics-event.repository.ts';
export {
  createAttachmentRepository,
  type AttachmentAdvance,
  type AttachmentContentType,
  type AttachmentCount,
  type AttachmentFailureCode,
  type AttachmentKind,
  type AttachmentOwner,
  type AttachmentParent,
  type AttachmentProcessingState,
  type AttachmentQueueItem,
  type AttachmentQueueRead,
  type AttachmentQueueState,
  type AttachmentRecord,
  type AttachmentRequeue,
  type AttachmentRepository,
  type AttachmentScanState,
  type CreatedAttachment,
  type DeletedAttachmentMedia,
  type NewAttachment,
  type ProcessedMedia,
} from './attachment/attachment.repository.ts';
export { createBackingRepository, type BackingRepository } from './backing/backing.repository.ts';
export {
  createCommitmentRepository,
  type CommitmentRepository,
} from './commitment/commitment.repository.ts';
export {
  createDecisionRepository,
  type DecisionRepository,
} from './decision/decision.repository.ts';
export {
  createDiscourseRepository,
  type DiscourseRepository,
} from './discourse/discourse.repository.ts';
export {
  createLegalReviewRepository,
  type LegalReviewRepository,
} from './legal/legal.repository.ts';
export {
  createModerationRepository,
  type ModerationRepository,
} from './moderation/moderation.repository.ts';
export {
  createAuditEventRepository,
  readAuditEventsForEntity,
  type AuditEventRepository,
} from './audit-event.repository.ts';
export { createConsentRepository, type ConsentRepository } from './consent.repository.ts';
export {
  createFeatureFlagRepository,
  createModelEvaluationRepository,
  type FeatureFlagRepository,
  type ModelEvaluationRepository,
} from './feature-flag/index.ts';
export {
  createDataRequestRepository,
  type DataRequestRepository,
  type DataRequestTransition,
} from './data-request.repository.ts';
export {
  createMemberContentRepository,
  type MemberContentRepository,
} from './member-content.repository.ts';
export { createMemberRepository, type MemberRepository } from './member.repository.ts';
export {
  createOutboundNotificationRepository,
  type OutboundNotificationRepository,
} from './outbound-notification.repository.ts';
export {
  createPendingRegistrationRepository,
  type PendingRegistrationRepository,
} from './pending-registration.repository.ts';
export { createReportingRepository, type ReportingRepository } from './reporting/index.ts';
export { createStaffUserRepository, type StaffUserRepository } from './staff-user.repository.ts';
export {
  createSubmissionDraftRepository,
  type SubmissionDraftRepository,
} from './submissions/submission-draft.repository.ts';
export {
  createSubmissionIdempotencyRepository,
  type SubmissionIdempotencyRepository,
} from './submissions/submission-idempotency.repository.ts';
export {
  createSubmissionRepository,
  type SubmissionRepository,
} from './submissions/submission.repository.ts';
export {
  createSubmissionSearchRepository,
  type SubmissionSearchRepository,
} from './submissions/submission-search.repository.ts';
export {
  createStaffCredentialRepository,
  type StaffCredentialRepository,
  type StaffCredentialSeams,
} from './staff-credential.repository.ts';
export {
  createWardDescriptionReviewRepository,
  type WardDescriptionReviewRepository,
} from './ward-description-review.repository.ts';
export { createWardRepository, type WardRepository } from './ward.repository.ts';
export {
  createWardResidenceReviewRepository,
  type WardResidenceReviewRepository,
} from './ward-residence-review.repository.ts';
export {
  createWardResolutionRepository,
  type WardResolutionRepository,
} from './ward-resolution.repository.ts';
