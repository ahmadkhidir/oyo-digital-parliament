# .contracts

The frozen boundaries between parties: resident and server, member and staff, service and service,
worker and record. `docs/OyoDigitalParliament/` owns the specification and its entities; this
directory owns the wire shape — method, path, auth, status codes, error payloads and guarantees.

One interface, one file, named `C-###-<slug>.<ext>`. The format follows the surface profile: OpenAPI
3.1 for HTTP/JSON, structured markdown for a library or a CLI surface. `AGENTS.md` carries the profile
rules, the status vocabulary, the lifecycle and the conformance commands.

`schemas/<Entity>.json` holds the 33 entity schemas emitted from `docs/OyoDigitalParliament/schema.md`.
They are generated: regenerate with `scaffold.mjs entities --emit` and never edit one by hand.

**Contract version:** 2.10.0

## Version history

Append-only. Each row records what that version changed; an accepted version is never rewritten, and a
later correction is a new row rather than an edit to an older one.

| Version | Change |
|---|---|
| 1.0.0 | First frozen set, `C-001` to `C-090`. |
| 1.1.0 | Adds `C-091` operational health probes. Reconciles the `C-001` identifier pattern with the identifiers this document prints. Aligns `C-077` with `C-089` and `C-090`: one event-name spelling, one audit result shape, and the correlation identifier carried beside the audit entity rather than on it. Defines the two result shapes `C-077` left open. Replaces the last abbreviated value in `C-011` with a timestamp. |
| 1.2.0 | Settles the identifier prefix record under `C-001`. `C-063` prints `sqt_` for a SessionQuestion and `C-001` prints `qwr_` and `cur_`, so every printed identifier has a three-letter prefix. `C-019` keeps `cmt_` for the Comment and the `C-043` family prints `com_` for the Commitment; `C-057` prints `rvd_` so the ResidenceReview no longer shares `rsv_` with the Reservation; the `C-027` family prints `rcd_` for the ReportCard. Adds the complete prefix table to `C-001`, against which the platform identifier factory is asserted. |
| 1.3.0 | Adds `C-092` staff authentication: the public sign-in challenge, second-factor verification, one-time enrolment, the staff session read and staff sign-out, with the lockout, timeout, idempotency and audit rules ADR-004 requires, and the staff cookie recorded in `C-001`. Enumerates `C-010`'s candidate `source` as `model`, `exact` or `alias` and gives `C-071`'s `matchType` the same three values. Defines `C-055`'s `candidateWards` scope and `C-056`'s `submissionsUnchanged`, and states that a re-description by a member whose ward is already recorded queues the description and keeps the ward. States that a confirmation records `fallback` as its source on the deterministic path and `model` when `C-080` produced the set. Corrects `C-068` so a new staff account is created unenrolled and only `C-092` sets enrolment, and adds the staff actions to `C-090`. |
| 1.4.0 | Adds `C-093` operator credential and second-factor reset: one operator resets another staff user's password and factor, clears the lockout, ends that user's sessions and requires re-enrolment before any admin screen, with the reset audited and no credential returned. Bans self-reset without a second operator and makes a repeat idempotent. Adds `staff.credential_reset` and `staff.credential_reset_refused` to `C-090`, and records the reset as the session-ending event `C-092` names. |
| 1.5.0 | Reconciles the identity entries with the implementation. `C-001` admits `REUSED_WITH_DIFFERENT_PAYLOAD` to the field-reason set it already printed, records the `scd_` prefix for StaffCredential, and defines `attemptsRemaining` beside `retryAfterSeconds` on a refusal. `C-003` names `attemptsRemaining` on the incorrect-code and cooldown answers. `C-008` drops a sign-out scope the entry never defined. `C-032` defines each `heldItems` entry. `C-035` drops the unused `note`, because `outcomeReason` and `legalHoldNote` already record a deferred or refused request and no schema column is added. `C-092` names the `scd_` credential identifier and states that a repeated enrolment confirmation never replays the recovery codes. |
| 1.6.0 | Holds one account per number. `C-002` drops the shared-number declaration from its request and applies the already-registered refusal to every number held on an account; `C-003` refuses a verification whose number has come to belong to an account and drops `sharedNumber` from its member payload; `C-005` drops `accountCount` and `accountChoiceRequired`; `C-006` drops `memberId` from its request and `sharedNumber` from its member payload; `C-032`, `C-058` and `C-070` drop `sharedNumber`, and `C-058` no longer describes two accounts sharing a number. Gives the legal hold a structured review date: `C-035` returns it when a hold is detected, `C-036` names it on the legal-hold failure, `C-032` and `C-066` carry it on a deferred request, and `C-067` requires and records it on a defer. |
| 1.6.1 | Aligns `C-092`'s staff sign-in surfaces with the screen specification. The password step is `/staff/sign-in`, and second-factor verification and enrolment are both `/staff/2fa`, replacing the three `/admin/*` paths and every `nextScreen` and `recoveryPath` they printed. |
| 1.6.2 | Gives the rate-limit triple a form a server action can carry. An HTTP response carries `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset`; a server action, which has no response-header channel, carries the same triple as `meta.rateLimit` in its action envelope, with `resetAt` in RFC 3339 form. |
| 1.6.3 | Corrects `1.6.2` for actions that answer by redirect. Such an action has no body, so it carries no envelope and no rate-limit triple; only an action that returns an answer carries `meta.rateLimit`. |
| 1.6.4 | Gives the ward review queue its second work type. `C-055` takes a `work` value of `descriptions` (the unchanged unresolved-description list) or `residences`, which lists members whose ward is resolved and whose residence is not yet accepted, oldest registration first. |
| 1.6.5 | Requires the reason on a refused residence review. `C-057` makes `notes` required when the decision is a rejection, matching the screen's rule that a refusal cannot be recorded without a stated reason, and leaves it optional on an acceptance. |
| 2.0.0 | Structural migration to the `.contracts/` directory: one file per interface, OpenAPI 3.1 for HTTP/JSON and structured markdown for library, RPC and job surfaces, with the 31 entity schemas emitted from `schema.md`. No field name, enum value, status code, error code or behaviour changed. |
| 2.1.0 | Names the entities `C-069` reads and writes: `FeatureFlag`, the `ModelEvaluation` that authorises enabling a model flag, and the `StaffUser` recorded as the last change. States that `flag` is `FeatureFlag.name`, that the stored row rather than a cache is the authority on a flag's state, and that `fallback` is a release value rather than stored state. Emits `schemas/FeatureFlag.json`. `C-069` carries `frozen-revision-1`. No field, enum, status code, error code or behaviour changed. |
| 2.2.0 | Narrows `C-086` to the render verification it performs. A pass renders the five declared public surfaces through the reporting boundary and reports `pagesRendered`, `pagesFailed` and `oldestRenderedAt`; it no longer claims to write the read cache or report `bytesWritten`, because the application exposes no page-cache producer to satisfy either. States that the read path owns caching and invalidation, keeps the suppression refusal, and states that `SERVICE_DEGRADED` means nothing could be rendered. `C-086` carries `frozen-revision-1`. No other field or behaviour changed. |
| 2.3.0 | Settles the worker envelope, replay and event-count rules. `C-083` states that `eventsEmitted` counts every overdue submission a run announced while `newlyOverdue` counts only those that crossed the threshold, so its example agrees with its prose (`7` and `2`), and names the claimed-but-uncompleted run key as a `SERVICE_DEGRADED` replay that emits nothing. `C-086` gains the same `RUN_KEY_ALREADY_COMPLETED` replay refusal and declares the `AUDIT_APPEND_FAILED` and `RUN_LEDGER_UNAVAILABLE` causes the shipped pass already answers. `C-089` defines the `sys_` subject a scheduled run files its events under, `C-001` records the `sys_` prefix, and `C-090` admits the system actor. `C-083`, `C-001`, `C-089` and `C-090` carry `frozen-revision-1`; `C-086` carries `frozen-revision-2`. No field name, enum value, status code, error code or behaviour changed. |
| 2.4.0 | Drops the unused `month` filter from `C-025`, matching screen 09: the public ledger publishes the whole record over the period it states, with no resident-selectable month. `C-025` carries `frozen-revision-1`. No other field, status code, error code or behaviour changed. |
| 2.5.0 | Requires a stated reason on every commitment status change. `C-045` makes `reason` (`REQUIRED`) mandatory for all four destinations rather than only `slipped` and `dropped`, as screen 08 and `FEAT-007` state. `C-045` carries `frozen-revision-1`. No other field, status code, error code or behaviour changed. |
| 2.6.0 | Gives the decision queue its own state. `C-040` gains `awaiting` — every submission that still owes an answer, with due and overdue work together and decided, out-of-area, withdrawn and legally withheld submissions left out — and makes it the state the queue opens on, so a screen no longer has to reach for `all` and list decided work beside it. `all` keeps its meaning as the explicit history view. `C-040` carries `frozen-revision-1`. No other field, status code, error code or behaviour changed. |
| 2.7.0 | States that search returns the submission's current status. `C-038` now guarantees a decision publication (`C-043`) or revision (`C-044`) refreshes the submission's search document inside its own transaction from the authoritative submission, so a decided submission never remains `awaiting_decision` in a result. Drops the `screens/08-commitment-register.md` anchor, which declares no search control, and keeps `screens/01-record-home.md`, which declares it. `C-038` carries `frozen-revision-1`. No field, status code, error code or behaviour changed. |
| 2.8.0 | States the submission record's degraded read truthfully. `C-023` answers `SERVICE_DEGRADED` with `cause:"SUBMISSION_STORE_UNAVAILABLE"` when the primary store cannot be read, and drops the claim that the last rendered page is served from a `READ_CACHE` with its `asAt`: the deployable exposes no page-cache producer for the record read, so no stale page is held to serve. Names the primary store as the record's source and keeps the held or taken-down `200`. `C-023` carries `frozen-revision-1`. No other field, status code, error code or behaviour changed. |
| 2.9.0 | Carries evidence attachments through the record and the legal boundaries. Adds `C-094` — upload, processing state, removal and the authorised media read — with the `att_` attachment identifier, the accepted formats and limits, idempotent upload, processing and scan states, and the refusal codes; `C-001` records the `att` prefix. `C-014` names the attachments on publication, refuses an undescribed, unprocessed or unscanned one, and creates a scan-held submission withheld; `C-023` returns the attachments and their same-origin media paths, and returns none for a withheld or taken-down submission; `C-054` withholds, takes down and restores the whole submission with its media and records a legal-duty media deletion in `mediaDeletedAt`; `C-067` copies media into an export, discards a member's draft media, and retains published media with the submission on deletion; `C-075` invalidates media and thumbnail entries; `C-076` carries the author's media notice; `C-089` names EVT-049 to EVT-053; `C-090` records media acceptance, the scan hold and the legal-duty deletion. `C-001`, `C-023`, `C-089` and `C-090` carry `frozen-revision-2`; `C-014`, `C-054`, `C-067`, `C-075` and `C-076` carry `frozen-revision-1`; `C-094` is frozen. No other field, status code, error code or behaviour changed. |
| 2.10.0 | Carries attachments through the draft, the report, My Record, the reports and assisted intake. `C-013` discards a draft's attachments with it, deleting each stored image or video and every derived variant, so an abandoned upload leaves no partial media. `C-022` takes the reported media by identifier on a submission-level report, refuses one that is not an attachment of the named submission, and names it on the case in `reportedAttachmentIds`. `C-024` and `C-025` return a `media` indicator per entry stating whether the submission behind it carries images, a video or both, and a withheld ledger entry carries none. `C-032` returns each submission's attachments in position order with the descriptions the member wrote and the scan state, and `media.scanHeld` marks a submission the scan holds. `C-058` takes `draftId` and `attachmentIds` and publishes the captures with the submission, keeping them with a held draft, and `C-059` replays a queued intake's captures with it, answering `held` while a capture is not yet ready rather than publishing without it. `C-013`, `C-022`, `C-024`, `C-032`, `C-058` and `C-059` carry `frozen-revision-1`; `C-025` carries `frozen-revision-2`. No other field, status code, error code or behaviour changed. |

## Profiles in use

| Surface | Profile | Files |
|---|---|---|
| HTTP / JSON | OpenAPI 3.1 | `api/openapi.yaml`, `api/paths/C-###-<slug>.yaml` |
| Library, RPC, server action | structured markdown | `lib/C-###-<slug>.md` |
| CLI or scheduled job | structured markdown | `cli/C-###-<slug>.md` |

## Contract index

| ID | Interface | Boundary | Entities | File |
|---|---|---|---|---|
| C-001 | Shared request, response and failure conventions | Cross-cutting conventions | — | [C-001-shared-request-response-and-failure-conventions.md](lib/C-001-shared-request-response-and-failure-conventions.md) |
| C-002 | Registration submission and code dispatch | Public action | Member, PendingRegistration | [C-002-registration-submission-and-code-dispatch.md](lib/C-002-registration-submission-and-code-dispatch.md) |
| C-003 | Registration code verification and account creation | Public action | Member, PendingRegistration | [C-003-registration-code-verification-and-account-creation.md](lib/C-003-registration-code-verification-and-account-creation.md) |
| C-004 | Registration code resend | Public action | PendingRegistration | [C-004-registration-code-resend.md](lib/C-004-registration-code-resend.md) |
| C-005 | Sign-in code request | Public action | Member | [C-005-sign-in-code-request.md](lib/C-005-sign-in-code-request.md) |
| C-006 | Sign-in code verification and session start | Public action | Member | [C-006-sign-in-code-verification-and-session-start.md](lib/C-006-sign-in-code-verification-and-session-start.md) |
| C-007 | Session read | Public HTTP | Session, StaffUser, Member | [C-007-session-read.yaml](api/paths/C-007-session-read.yaml) |
| C-008 | Sign-out | Member session action | Member | [C-008-sign-out.md](lib/C-008-sign-out.md) |
| C-009 | Ward list read | Public HTTP | Ward | [C-009-ward-list-read.yaml](api/paths/C-009-ward-list-read.yaml) |
| C-010 | Ward candidate suggestion | Member session HTTP | Ward | [C-010-ward-candidate-suggestion.yaml](api/paths/C-010-ward-candidate-suggestion.yaml) |
| C-011 | Ward confirmation and unresolved queueing | Member session action | Member, Ward, WardDescriptionReview | [C-011-ward-confirmation-and-unresolved-queueing.md](lib/C-011-ward-confirmation-and-unresolved-queueing.md) |
| C-012 | Submission draft save | Member session action | SubmissionDraft, Submission, Member, Ward | [C-012-submission-draft-save.md](lib/C-012-submission-draft-save.md) |
| C-013 | Submission draft discard | Member session HTTP | SubmissionDraft, Attachment | [C-013-submission-draft-discard.yaml](api/paths/C-013-submission-draft-discard.yaml) |
| C-014 | Submission publication | Member session action | Submission, SubmissionDraft, Member, Ward | [C-014-submission-publication.md](lib/C-014-submission-publication.md) |
| C-015 | Submission withdrawal | Member session action | Submission, Member | [C-015-submission-withdrawal.md](lib/C-015-submission-withdrawal.md) |
| C-016 | Similar submission suggestion | Member session HTTP | Submission, Ward | [C-016-similar-submission-suggestion.yaml](api/paths/C-016-similar-submission-suggestion.yaml) |
| C-017 | Backing creation | Member session action | Backing, Submission, Member | [C-017-backing-creation.md](lib/C-017-backing-creation.md) |
| C-018 | Backing withdrawal | Member session HTTP | Backing, Submission | [C-018-backing-withdrawal.yaml](api/paths/C-018-backing-withdrawal.yaml) |
| C-019 | Comment publication | Member session action | Comment, Submission, Member | [C-019-comment-publication.md](lib/C-019-comment-publication.md) |
| C-020 | Comment withdrawal by author | Member session HTTP | Comment | [C-020-comment-withdrawal-by-author.yaml](api/paths/C-020-comment-withdrawal-by-author.yaml) |
| C-021 | Appeal submission | Member session action | Appeal, Comment, Member | [C-021-appeal-submission.md](lib/C-021-appeal-submission.md) |
| C-022 | Content report submission | Member session action | LegalReview, Comment, Submission, Member, Attachment | [C-022-content-report-submission.md](lib/C-022-content-report-submission.md) |
| C-023 | Submission record read | Public HTTP | Submission, Ward, Decision, Commitment, Comment | [C-023-submission-record-read.yaml](api/paths/C-023-submission-record-read.yaml) |
| C-024 | Commitment register read | Public HTTP | Commitment, Submission, Ward, Attachment | [C-024-commitment-register-read.yaml](api/paths/C-024-commitment-register-read.yaml) |
| C-025 | Public ledger read | Public HTTP | Submission, Ward, Decision, LegalReview, Attachment | [C-025-public-ledger-read.yaml](api/paths/C-025-public-ledger-read.yaml) |
| C-026 | Ward report read | Public HTTP | Ward, WardReportSnapshot, WardPillarSnapshot | [C-026-ward-report-read.yaml](api/paths/C-026-ward-report-read.yaml) |
| C-027 | Quarterly report card read | Public HTTP | ReportCard, CommitmentStatusChange, WardReportSnapshot | [C-027-quarterly-report-card-read.yaml](api/paths/C-027-quarterly-report-card-read.yaml) |
| C-028 | Session detail and record read | Public HTTP | Session, Reservation, SessionQuestion | [C-028-session-detail-and-record-read.yaml](api/paths/C-028-session-detail-and-record-read.yaml) |
| C-029 | Session reservation | Member session action | Reservation, Session, Member | [C-029-session-reservation.md](lib/C-029-session-reservation.md) |
| C-030 | Session reservation cancellation | Member session HTTP | Reservation, Session | [C-030-session-reservation-cancellation.yaml](api/paths/C-030-session-reservation-cancellation.yaml) |
| C-031 | Session question submission | Member session action | SessionQuestion, Session, Member | [C-031-session-question-submission.md](lib/C-031-session-question-submission.md) |
| C-032 | My Record read | Member session HTTP | Member, Ward, Consent, Submission, Decision, Backing, DataRequest, Attachment | [C-032-my-record-read.yaml](api/paths/C-032-my-record-read.yaml) |
| C-033 | Profile correction | Member session action | Member | [C-033-profile-correction.md](lib/C-033-profile-correction.md) |
| C-034 | Consent update | Member session action | Consent, Member | [C-034-consent-update.md](lib/C-034-consent-update.md) |
| C-035 | Data request creation | Member session action | DataRequest, Member | [C-035-data-request-creation.md](lib/C-035-data-request-creation.md) |
| C-036 | Export file download | Member session HTTP | DataRequest | [C-036-export-file-download.yaml](api/paths/C-036-export-file-download.yaml) |
| C-037 | Privacy notice read | Public HTTP | — | [C-037-privacy-notice-read.yaml](api/paths/C-037-privacy-notice-read.yaml) |
| C-038 | In-product search | Public HTTP | Submission, Ward | [C-038-in-product-search.yaml](api/paths/C-038-in-product-search.yaml) |
| C-039 | Language preference update | Public action | Member, PendingRegistration | [C-039-language-preference-update.md](lib/C-039-language-preference-update.md) |
| C-040 | Decision queue read | Staff session HTTP | Submission, Ward, StaffUser, DecisionDraft | [C-040-decision-queue-read.yaml](api/paths/C-040-decision-queue-read.yaml) |
| C-041 | Decision reservation | Staff session action | DecisionDraft, Decision, Submission, StaffUser | [C-041-decision-reservation.md](lib/C-041-decision-reservation.md) |
| C-042 | Decision reservation release | Staff session HTTP | DecisionDraft | [C-042-decision-reservation-release.yaml](api/paths/C-042-decision-reservation-release.yaml) |
| C-043 | Decision publication | Staff session action | Decision, Commitment, Submission | [C-043-decision-publication.md](lib/C-043-decision-publication.md) |
| C-044 | Decision revision | Staff session action | Decision, Commitment, Submission | [C-044-decision-revision.md](lib/C-044-decision-revision.md) |
| C-045 | Commitment status change | Staff session action | Commitment, CommitmentStatusChange | [C-045-commitment-status-change.md](lib/C-045-commitment-status-change.md) |
| C-046 | Delivery evidence record | Staff session action | DeliveryEvidence, Commitment | [C-046-delivery-evidence-record.md](lib/C-046-delivery-evidence-record.md) |
| C-047 | Budget-line candidate read | Staff session HTTP | BudgetLineMatch, Commitment | [C-047-budget-line-candidate-read.yaml](api/paths/C-047-budget-line-candidate-read.yaml) |
| C-048 | Budget-line decision | Staff session action | BudgetLineMatch, Commitment | [C-048-budget-line-decision.md](lib/C-048-budget-line-decision.md) |
| C-049 | Moderation queue read | Staff session HTTP | ModerationAction, Comment, Rule, Appeal | [C-049-moderation-queue-read.yaml](api/paths/C-049-moderation-queue-read.yaml) |
| C-050 | Moderation action | Staff session action | ModerationAction, Comment, Rule, Appeal | [C-050-moderation-action.md](lib/C-050-moderation-action.md) |
| C-051 | Appeal queue read | Staff session HTTP | Appeal, Rule, ModerationAction | [C-051-appeal-queue-read.yaml](api/paths/C-051-appeal-queue-read.yaml) |
| C-052 | Appeal decision and case reassignment | Staff session action | Appeal, ModerationAction, Comment | [C-052-appeal-decision-and-case-reassignment.md](lib/C-052-appeal-decision-and-case-reassignment.md) |
| C-053 | Legal review queue read | Staff session HTTP | LegalReview | [C-053-legal-review-queue-read.yaml](api/paths/C-053-legal-review-queue-read.yaml) |
| C-054 | Legal decision and takedown | Staff session action | LegalReview, Submission, Comment, Decision | [C-054-legal-decision-and-takedown.md](lib/C-054-legal-decision-and-takedown.md) |
| C-055 | Ward description review queue read | Staff session HTTP | WardDescriptionReview, Member, Ward, Submission | [C-055-ward-description-review-queue-read.yaml](api/paths/C-055-ward-description-review-queue-read.yaml) |
| C-056 | Ward description resolution | Staff session action | WardDescriptionReview, Member, Ward | [C-056-ward-description-resolution.md](lib/C-056-ward-description-resolution.md) |
| C-057 | Residence review record | Staff session action | ResidenceReview, Member, Ward | [C-057-residence-review-record.md](lib/C-057-residence-review-record.md) |
| C-058 | Assisted intake publication | Staff session action | Submission, SubmissionDraft, Member, Consent, Ward, Attachment | [C-058-assisted-intake-publication.md](lib/C-058-assisted-intake-publication.md) |
| C-059 | Assisted intake offline replay | Staff session HTTP | Member, Consent, Submission, SubmissionDraft, Ward, Attachment | [C-059-assisted-intake-offline-replay.yaml](api/paths/C-059-assisted-intake-offline-replay.yaml) |
| C-060 | Report card preparation read | Staff session HTTP | ReportCard, WardReportSnapshot, Commitment, CommitmentStatusChange | [C-060-report-card-preparation-read.yaml](api/paths/C-060-report-card-preparation-read.yaml) |
| C-061 | Report card publication | Staff session action | ReportCard, WardReportSnapshot, WardPillarSnapshot | [C-061-report-card-publication.md](lib/C-061-report-card-publication.md) |
| C-062 | Report card correction | Staff session action | ReportCard | [C-062-report-card-correction.md](lib/C-062-report-card-correction.md) |
| C-063 | Session question selection | Staff session action | SessionQuestion, Session | [C-063-session-question-selection.md](lib/C-063-session-question-selection.md) |
| C-064 | Session question answer | Staff session action | SessionQuestion, Session | [C-064-session-question-answer.md](lib/C-064-session-question-answer.md) |
| C-065 | Session record publication | Staff session action | Session, SessionQuestion | [C-065-session-record-publication.md](lib/C-065-session-record-publication.md) |
| C-066 | Data request queue read | Staff session HTTP | DataRequest | [C-066-data-request-queue-read.yaml](api/paths/C-066-data-request-queue-read.yaml) |
| C-067 | Data request resolution | Staff session action | DataRequest, Member | [C-067-data-request-resolution.md](lib/C-067-data-request-resolution.md) |
| C-068 | Staff account and role administration | Staff session action | StaffUser, StaffCredential | [C-068-staff-account-and-role-administration.md](lib/C-068-staff-account-and-role-administration.md) |
| C-069 | Feature flag administration | Staff session action | FeatureFlag, ModelEvaluation, StaffUser | [C-069-feature-flag-administration.md](lib/C-069-feature-flag-administration.md) |
| C-092 | Staff authentication and staff session | Public and staff actions | StaffUser, StaffCredential, AuditEvent | [C-092-staff-authentication-and-staff-session.md](lib/C-092-staff-authentication-and-staff-session.md) |
| C-070 | Identity and access boundary | Internal RPC | Member, StaffUser, Consent | [C-070-identity-and-access-boundary.md](lib/C-070-identity-and-access-boundary.md) |
| C-071 | Ward reference boundary | Internal RPC | Ward, WardDescriptionReview | [C-071-ward-reference-boundary.md](lib/C-071-ward-reference-boundary.md) |
| C-072 | Submission boundary | Internal RPC | Submission, SubmissionDraft, Backing, Ward | [C-072-submission-boundary.md](lib/C-072-submission-boundary.md) |
| C-073 | Discourse boundary | Internal RPC | Comment, Rule, ModerationAction, Appeal, Submission | [C-073-discourse-boundary.md](lib/C-073-discourse-boundary.md) |
| C-074 | Decision and commitment boundary | Internal RPC | Decision, Commitment, CommitmentStatusChange, Submission | [C-074-decision-and-commitment-boundary.md](lib/C-074-decision-and-commitment-boundary.md) |
| C-075 | Reporting boundary | Internal RPC | Ward, Commitment, Submission, Decision, ReportCard, WardReportSnapshot, WardPillarSnapshot | [C-075-reporting-boundary.md](lib/C-075-reporting-boundary.md) |
| C-076 | Notification boundary | Internal RPC | Member | [C-076-notification-boundary.md](lib/C-076-notification-boundary.md) |
| C-077 | Audit and analytics boundary | Internal RPC | AuditEvent | [C-077-audit-and-analytics-boundary.md](lib/C-077-audit-and-analytics-boundary.md) |
| C-078 | Inference Gateway invocation envelope | Internal RPC | — | [C-078-inference-gateway-invocation-envelope.md](lib/C-078-inference-gateway-invocation-envelope.md) |
| C-079 | `similar_submission` capability | Internal RPC | Submission, Ward | [C-079-similar-submission-capability.md](lib/C-079-similar-submission-capability.md) |
| C-080 | `ward_candidate` capability | Internal RPC | Ward | [C-080-ward-candidate-capability.md](lib/C-080-ward-candidate-capability.md) |
| C-081 | `moderation_routing` capability | Internal RPC | Comment | [C-081-moderation-routing-capability.md](lib/C-081-moderation-routing-capability.md) |
| C-082 | `budget_line_extraction` capability | Internal RPC | Commitment, BudgetLineMatch | [C-082-budget-line-extraction-capability.md](lib/C-082-budget-line-extraction-capability.md) |
| C-083 | Twenty-one-day overdue check job | Worker job | Submission, Decision, Commitment | [C-083-twenty-one-day-overdue-check-job.md](cli/C-083-twenty-one-day-overdue-check-job.md) |
| C-084 | Quarterly report card generation job | Worker job | ReportCard, WardReportSnapshot, WardPillarSnapshot, BudgetLineMatch | [C-084-quarterly-report-card-generation-job.md](cli/C-084-quarterly-report-card-generation-job.md) |
| C-085 | Backing anomaly review job | Worker job | Backing, Submission | [C-085-backing-anomaly-review-job.md](cli/C-085-backing-anomaly-review-job.md) |
| C-086 | Cache pre-warming job | Worker job | Ward, Submission, Commitment, ReportCard | [C-086-cache-pre-warming-job.md](cli/C-086-cache-pre-warming-job.md) |
| C-087 | Backup verification job | Worker job | Commitment | [C-087-backup-verification-job.md](cli/C-087-backup-verification-job.md) |
| C-088 | Handover and archive job | Worker job | Member, Submission, Comment, Decision, Commitment | [C-088-handover-and-archive-job.md](cli/C-088-handover-and-archive-job.md) |
| C-089 | Analytics event envelope | Internal RPC | — | [C-089-analytics-event-envelope.md](lib/C-089-analytics-event-envelope.md) |
| C-090 | Audit event envelope | Internal RPC | AuditEvent | [C-090-audit-event-envelope.md](lib/C-090-audit-event-envelope.md) |
| C-091 | Operational health probes | Operational probe | — | [C-091-operational-health-probes.yaml](api/paths/C-091-operational-health-probes.yaml) |
| C-093 | Staff credential and second-factor reset | Staff session action | StaffUser, StaffCredential | [C-093-staff-credential-and-second-factor-reset.md](lib/C-093-staff-credential-and-second-factor-reset.md) |
| C-094 | Evidence attachment upload and processing | Member, staff and public HTTP | Attachment, SubmissionDraft, Submission | [C-094-evidence-attachment-upload-and-processing.yaml](api/paths/C-094-evidence-attachment-upload-and-processing.yaml) |
