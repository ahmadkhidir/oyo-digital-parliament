/**
 * The submission domain types (`schema.md` Submission, SubmissionDraft, Backing and the public read).
 *
 * Field names and enum spellings mirror `schema.md` verbatim, so the projection to `packages/db` and
 * to the wire stays a rename-free mapping (`packages/domain/AGENTS.md` Structure). Nothing here carries
 * a member's real name, telephone number or declared age: a published submission is attributed by the
 * display name the platform already publishes, and by the pseudonymous member identifier nowhere that
 * a public reader can see (`C-001` personal data).
 */

/** `Submission.type` and `SubmissionDraft.type` (`schema.md`, `FEAT-003`). */
export const SUBMISSION_TYPES = ['issue', 'proposal'] as const;
export type SubmissionType = (typeof SUBMISSION_TYPES)[number];

/** `Submission.pillar` — the seven manifesto pillars, which double as the category. */
export const SUBMISSION_PILLARS = [
  'local_government_autonomy',
  'infrastructure',
  'health',
  'education',
  'economy_and_jobs',
  'agriculture_and_minerals',
  'security',
] as const;
export type SubmissionPillar = (typeof SUBMISSION_PILLARS)[number];

/** `Submission.costBand` — a stated band, never a figure the resident must invent. */
export const COST_BANDS = [
  'under_5m',
  '5m_to_20m',
  '20m_to_100m',
  '100m_to_500m',
  'over_500m',
  'unknown',
] as const;
export type CostBand = (typeof COST_BANDS)[number];

/** `Submission.locationScope` — whether the location resolves inside Oyo State. */
export const LOCATION_SCOPES = ['in_state', 'out_of_state'] as const;
export type LocationScope = (typeof LOCATION_SCOPES)[number];

/** `Submission.status`. Overdue is derived from `submittedAt` and this field, never stored. */
export const SUBMISSION_STATUSES = [
  'awaiting_decision',
  'decided',
  'withdrawn',
  'withheld',
  'out_of_area',
] as const;
export type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number];

/** `Submission.source` — how the submission was recorded. */
export const SUBMISSION_SOURCES = ['web', 'assisted_intake'] as const;
export type SubmissionSource = (typeof SUBMISSION_SOURCES)[number];

/** `SubmissionDraft.status` — a private draft, or one held by the assisted-intake allowance. */
export const SUBMISSION_DRAFT_STATUSES = ['draft', 'held_for_review'] as const;
export type SubmissionDraftStatus = (typeof SUBMISSION_DRAFT_STATUSES)[number];

/** The choice the Similar Submission sheet records (`FEAT-003`, `C-014`). */
export const SIMILAR_SUBMISSION_CHOICES = ['backed', 'continued'] as const;
export type SimilarSubmissionChoice = (typeof SIMILAR_SUBMISSION_CHOICES)[number];

/** `Decision.type`, as the submission record shows it (`C-023`). */
export const DECISION_TYPES = ['commit', 'decline', 'refer'] as const;
export type DecisionType = (typeof DECISION_TYPES)[number];

/** `Commitment.status`, as the submission record shows it (`C-023`). */
export const COMMITMENT_STATUSES = ['committed', 'delivered', 'slipped', 'dropped'] as const;
export type CommitmentStatus = (typeof COMMITMENT_STATUSES)[number];

/** `Comment.status` — removal is a state change, never a delete (`C-073`). */
export const COMMENT_STATUSES = [
  'published',
  'removed',
  'held_for_legal',
  'restored',
  'withdrawn',
] as const;
export type CommentStatus = (typeof COMMENT_STATUSES)[number];

/** `Member.wardStatus`, as a submission carries it (`schema.md`). */
export type SubmissionWardStatus = 'resolved' | 'unresolved';

/** One issue or proposal tabled by a resident against a ward (`schema.md` Submission). */
export interface Submission {
  readonly id: string;
  /** The short public reference, matching `^ODP-[0-9]{6}$`. */
  readonly reference: string;
  readonly authorId: string;
  readonly recorderId?: string;
  readonly wardId?: string;
  readonly wardStatus: SubmissionWardStatus;
  readonly type: SubmissionType;
  readonly body: string;
  readonly pillar: SubmissionPillar;
  readonly locationText: string;
  readonly locationScope: LocationScope;
  readonly costBand?: CostBand;
  readonly responsibleAuthority?: string;
  readonly status: SubmissionStatus;
  readonly containsNamedEntity: boolean;
  readonly source: SubmissionSource;
  /** Publication time, which starts the twenty-one-day clock. */
  readonly submittedAt: string;
  readonly withdrawnAt?: string;
}

/**
 * A private partial submission (`schema.md` SubmissionDraft).
 *
 * Every field but the status and the timestamps is optional: a resident may save a draft after typing
 * one character, and `FEAT-003` requires that the draft is restored as they left it. `authorId` is
 * absent while no member exists, such as an assisted-intake draft for a resident who has not yet
 * given a valid telephone number (`FEAT-004`, `C-095`); it is set when the member is created and
 * linked before publication, and never a fabricated member.
 */
export interface SubmissionDraft {
  readonly id: string;
  /** References the Member who will author the submission; absent while no member exists. */
  readonly authorId?: string;
  readonly recorderId?: string;
  readonly wardId?: string;
  readonly wardStatus: SubmissionWardStatus;
  readonly type?: SubmissionType;
  readonly body?: string;
  readonly pillar?: SubmissionPillar;
  readonly locationText?: string;
  readonly locationScope?: LocationScope;
  readonly costBand?: CostBand;
  readonly responsibleAuthority?: string;
  readonly containsNamedEntity?: boolean;
  readonly status: SubmissionDraftStatus;
  readonly heldReason?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** When the draft is discarded if nobody returns (`NFR` data lifecycle: thirty days). */
  readonly expiresAt: string;
}

/** The roles a caller may hold, as `StaffUser.role` spells them. */
export const SUBMISSION_CALLER_ROLES = [
  'member',
  'ward_organiser',
  'response_staff',
  'moderator',
  'external_reviewer',
  'legal_reviewer',
  'operator',
] as const;
export type SubmissionCallerRole = (typeof SUBMISSION_CALLER_ROLES)[number];

/**
 * Who is asking.
 *
 * A member call names the session's member; a staff call names the staff user and the role the
 * session holds; `public` is the unauthenticated record read (`C-023`). The form is a discriminated
 * union so a use case cannot read `memberId` off a staff caller by accident.
 */
export type SubmissionCaller =
  | { readonly kind: 'public'; readonly correlationId?: string }
  | { readonly kind: 'member'; readonly memberId: string; readonly correlationId?: string }
  | {
      readonly kind: 'staff';
      readonly staffId: string;
      readonly role: Exclude<SubmissionCallerRole, 'member'>;
      readonly correlationId?: string;
    };

/** The `C-001` failure codes the submission use cases can return. */
export type SubmissionFailureCode =
  | 'VALIDATION_FAILED'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN_ROLE'
  | 'NOT_FOUND'
  | 'CONFLICT_ALREADY_DECIDED'
  | 'POLICY_VIOLATION'
  | 'RATE_LIMITED'
  | 'LEGAL_HOLD'
  | 'SERVICE_DEGRADED';

/** A field-level reason token from the frozen `C-001` set. */
export type SubmissionFieldReason =
  | 'REQUIRED'
  | 'PATTERN_MISMATCH'
  | 'OUT_OF_BAND'
  | 'TOO_SHORT'
  | 'TOO_LONG'
  | 'ENUM_MISMATCH'
  | 'IMMUTABLE'
  | 'ALREADY_SET'
  | 'UNKNOWN_FIELD'
  | 'NOT_FOUND'
  | 'REUSED_WITH_DIFFERENT_PAYLOAD';

/** Recovery metadata a refusal carries where its contract defines one (`C-001`). */
export interface SubmissionFailureMeta {
  /** `C-015`: the date an open legal review is next looked at. */
  readonly reviewDate?: string;
  /** `C-001`: the page a refused caller is sent to. */
  readonly recoveryPath?: string;
  /** `C-001`: the request's retry window, in seconds. */
  readonly retryAfterSeconds?: number;
}

/** A refused submission operation, in the `C-001` shape the web layer wraps into an error envelope. */
export interface SubmissionFailure {
  readonly ok: false;
  readonly code: SubmissionFailureCode;
  /** Stable upper-snake token naming the specific reason. */
  readonly cause: string;
  /** One sentence for the operator; never echoes the refused value back. */
  readonly message: string;
  readonly fields: Readonly<Record<string, SubmissionFieldReason>>;
  readonly meta?: SubmissionFailureMeta;
}

/** Builds a refusal. Kept next to the shapes so every use case reports the same parts. */
export function submissionFailure(
  code: SubmissionFailureCode,
  cause: string,
  message: string,
  fields: Readonly<Record<string, SubmissionFieldReason>> = {},
  meta?: SubmissionFailureMeta,
): SubmissionFailure {
  return meta === undefined
    ? { ok: false, code, cause, message, fields }
    : { ok: false, code, cause, message, fields, meta };
}

/** A ward as the public record shows it (`C-023`). */
export interface SubmissionRecordWard {
  readonly id: string;
  readonly name: string;
  readonly localGovernmentArea: string;
}

/** One ward's share of a submission's backings (`C-023` `wardSpread`). */
export interface SubmissionRecordWardSpread {
  readonly wardId: string;
  readonly count: number;
}

/**
 * The backing summary on the public record (`C-017`, `C-023`).
 *
 * `published` means the counts are shown; `under_review` means the concentration rule in `C-085`
 * holds them until the anomaly case closes.
 */
export interface SubmissionRecordBacking {
  readonly backingCount: number;
  readonly checkedBackingCount: number;
  readonly countState: 'published' | 'under_review';
  readonly wardSpread: readonly SubmissionRecordWardSpread[];
}

/** The live decision as the record shows it (`C-023`, `schema.md` Decision). */
export interface SubmissionRecordDecision {
  readonly id: string;
  readonly version: number;
  readonly type: DecisionType;
  readonly reason: string;
  readonly authority?: string;
  readonly signatoryDisplayName: string;
  readonly supersedesDecisionId?: string;
  readonly publishedAt: string;
}

/** The commitment created by an accepted decision (`C-023`, `schema.md` Commitment). */
export interface SubmissionRecordCommitment {
  readonly id: string;
  readonly owner: string;
  readonly costBand: CostBand;
  readonly targetDate: string;
  readonly status: CommitmentStatus;
  readonly statusReason?: string;
  readonly withdrawnByAuthor: boolean;
  readonly pillar: SubmissionPillar;
  readonly budgetLineReference?: string;
  readonly budgetLineAmount?: number;
  readonly budgetLineConfirmedById?: string;
  readonly updatedAt: string;
}

/** One published comment as the record shows it (`C-023`, `schema.md` Comment). */
export interface SubmissionRecordComment {
  readonly id: string;
  readonly body: string;
  readonly authorDisplayName: string;
  readonly status: CommentStatus;
  readonly createdAt: string;
}

/** The submission half of the public record, before `overdue` is derived (`C-023`). */
export interface SubmissionRecordSubmissionData {
  readonly id: string;
  readonly reference: string;
  readonly authorDisplayName: string;
  readonly recorderDisplayName?: string;
  readonly ward?: SubmissionRecordWard;
  readonly type: SubmissionType;
  /** Empty when the submission is withheld or taken down (`C-023`). */
  readonly body: string;
  readonly pillar: SubmissionPillar;
  readonly locationText: string;
  readonly locationScope: LocationScope;
  readonly costBand?: CostBand;
  readonly responsibleAuthority?: string;
  readonly status: SubmissionStatus;
  readonly source: SubmissionSource;
  readonly submittedAt: string;
  readonly withdrawnAt?: string;
  readonly backing: SubmissionRecordBacking;
}

/**
 * What the public record read assembles from the record (`C-023`).
 *
 * `overdue` is computed by the use case from `submittedAt`, `status` and the injected clock; it is
 * absent here because a stored flag would be a second source of truth (`FEAT-007`).
 */
export interface SubmissionRecordData {
  readonly submission: SubmissionRecordSubmissionData;
  readonly decision: SubmissionRecordDecision | null;
  readonly supersededDecisions: readonly SubmissionRecordDecision[];
  readonly commitment: SubmissionRecordCommitment | null;
  /** The published legal note when an item is withheld or taken down, else absent. */
  readonly legalNote: string | null;
  readonly discussion: {
    readonly locked: boolean;
    readonly comments: readonly SubmissionRecordComment[];
    readonly nextCursor: string | null;
  };
}

/** The `C-023` answer: the record with its derived overdue state. */
export interface SubmissionRecord extends Omit<SubmissionRecordData, 'submission'> {
  readonly submission: SubmissionRecordSubmissionData & { readonly overdue: boolean };
}

/** One candidate the Similar Submission sheet offers (`C-072` `findSimilar`, `C-079`). */
export interface SimilarSubmissionCandidate {
  readonly submissionId: string;
  readonly reference: string;
  /** The existing submission's words, so the sheet can show what is already on the record. */
  readonly body: string;
  readonly backingCount: number;
  /** 0 to 1; the ordering is the contract, the number is advisory (`C-079`). */
  readonly similarityScore: number;
  readonly rank: number;
}

/** A legal case open against a submission (`schema.md` LegalReview, `C-015`). */
export interface SubmissionLegalHold {
  readonly reviewId: string;
  /** The date the open case is next looked at, as `C-015` returns it in `meta.reviewDate`. */
  readonly reviewAt: string;
}

/** The commitment marker a withdrawal leaves on the register (`C-015`, `FEAT-008`). */
export interface WithdrawnCommitmentMarker {
  readonly id: string;
  readonly withdrawnByAuthor: true;
  readonly authorWithdrawnAt: string;
}
