/**
 * The discourse domain types (`schema.md` Comment, Rule, ModerationAction, Appeal; `C-019`, `C-020`,
 * `C-073`).
 *
 * Field names and enum spellings mirror `schema.md` verbatim, so the projection to `packages/db` and
 * to the wire stays a rename-free mapping. A comment is attributed by the pseudonymous member
 * identifier the record holds and by the display name the public page already publishes; a real name,
 * a telephone number and a declared age never appear here (`packages/domain/AGENTS.md` Discipline).
 */

/** `Comment.status` — removal is a state change, never a delete (`C-020`, `C-073`). */
export const COMMENT_STATUSES = [
  'published',
  'removed',
  'held_for_legal',
  'restored',
  'withdrawn',
] as const;
export type CommentStatus = (typeof COMMENT_STATUSES)[number];

/**
 * `Comment.routingFlag` — the advisory label that orders the moderator's queue.
 *
 * It never changes a status on its own and is never returned to a public client (`C-019`, `C-081`).
 */
export const COMMENT_ROUTING_FLAGS = [
  'ordinary',
  'abuse_or_threat',
  'named_allegation',
  'spam',
] as const;
export type CommentRoutingFlag = (typeof COMMENT_ROUTING_FLAGS)[number];

/** `ModerationAction.action` (`schema.md`). */
export const MODERATION_ACTIONS = [
  'remove',
  'restore',
  'hold_for_legal',
  'release_from_legal',
] as const;
export type ModerationActionKind = (typeof MODERATION_ACTIONS)[number];

/** `ModerationAction.reviewStatus` (`schema.md`). A removal starts `open`. */
export const MODERATION_REVIEW_STATUSES = [
  'not_reviewable',
  'open',
  'upheld',
  'reversed',
  'invalid',
] as const;
export type ModerationReviewStatus = (typeof MODERATION_REVIEW_STATUSES)[number];

/** `Appeal.status` (`schema.md`). */
export const APPEAL_STATUSES = ['open', 'upheld', 'reversed', 'reassigned'] as const;
export type AppealStatus = (typeof APPEAL_STATUSES)[number];

/** The staff roles the discourse surfaces reach (`C-049` to `C-054`, `C-073`). */
export const DISCOURSE_STAFF_ROLES = [
  'moderator',
  'external_reviewer',
  'legal_reviewer',
  'operator',
  'response_staff',
  'ward_organiser',
] as const;
export type DiscourseStaffRole = (typeof DISCOURSE_STAFF_ROLES)[number];

/**
 * Who is asking.
 *
 * A member posts and withdraws their own comment; a staff session reads the moderation shapes and
 * attaches an advisory label; the inference component attaches a label as `system`. The form is a
 * discriminated union so a use case cannot read `memberId` off a staff caller by accident, and the
 * role and ownership checks run inside the use case rather than in a caller that might forget
 * (`packages/domain/AGENTS.md` Discipline).
 */
export type DiscourseCaller =
  | { readonly kind: 'public'; readonly correlationId?: string }
  | { readonly kind: 'member'; readonly memberId: string; readonly correlationId?: string }
  | {
      readonly kind: 'staff';
      readonly staffId: string;
      readonly role: DiscourseStaffRole;
      readonly correlationId?: string;
    }
  | { readonly kind: 'system'; readonly actorId: string; readonly correlationId?: string };

/** The `C-001` failure codes a discourse operation can return. */
export type DiscourseFailureCode =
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
export type DiscourseFieldReason =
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
export interface DiscourseFailureMeta {
  /** `C-020`: the date an open legal review is next looked at. */
  readonly reviewDate?: string;
  /** `C-001`: the page a refused caller is sent to. */
  readonly recoveryPath?: string;
  /** `C-001`: the request's retry window, in seconds. */
  readonly retryAfterSeconds?: number;
}

/** A refused discourse operation, in the `C-001` shape the web layer wraps into an error envelope. */
export interface DiscourseFailure {
  readonly ok: false;
  readonly code: DiscourseFailureCode;
  /** Stable upper-snake token naming the specific reason. */
  readonly cause: string;
  /** One sentence for the operator; never echoes the refused value back. */
  readonly message: string;
  readonly fields: Readonly<Record<string, DiscourseFieldReason>>;
  readonly meta?: DiscourseFailureMeta;
}

/** Builds a refusal. Kept next to the shapes so every use case reports the same parts. */
export function discourseFailure(
  code: DiscourseFailureCode,
  cause: string,
  message: string,
  fields: Readonly<Record<string, DiscourseFieldReason>> = {},
  meta?: DiscourseFailureMeta,
): DiscourseFailure {
  return meta === undefined
    ? { ok: false, code, cause, message, fields }
    : { ok: false, code, cause, message, fields, meta };
}

/** One member's contribution to the discussion under a submission (`schema.md` Comment). */
export interface Comment {
  readonly id: string;
  readonly submissionId: string;
  readonly authorId: string;
  readonly body: string;
  readonly status: CommentStatus;
  readonly routingFlag?: CommentRoutingFlag;
  readonly createdAt: string;
}

/** A comment before it is written; the status is decided by publication (`C-019`). */
export interface NewComment {
  readonly id: string;
  readonly submissionId: string;
  readonly authorId: string;
  readonly body: string;
  readonly status: CommentStatus;
  readonly routingFlag?: CommentRoutingFlag;
  readonly createdAt: string;
}

/** One published discussion rule (`schema.md` Rule). */
export interface Rule {
  readonly id: string;
  readonly code: string;
  readonly title: string;
  readonly text: string;
  readonly active: boolean;
  readonly createdAt: string;
}

/** A removal, restoration or hold applied to a comment (`schema.md` ModerationAction). */
export interface ModerationAction {
  readonly id: string;
  readonly commentId: string;
  readonly moderatorId: string;
  readonly action: ModerationActionKind;
  readonly ruleId?: string;
  readonly reason: string;
  readonly reviewStatus: ModerationReviewStatus;
  readonly assignedReviewerId?: string;
  readonly reviewerId?: string;
  readonly reviewReason?: string;
  readonly reviewedAt?: string;
  readonly occurredAt: string;
}

/** A member's challenge to a removal, decided outside the campaign (`schema.md` Appeal). */
export interface Appeal {
  readonly id: string;
  readonly commentId: string;
  readonly memberId: string;
  readonly reason: string;
  readonly status: AppealStatus;
  readonly assignedReviewerId?: string;
  readonly reviewerId?: string;
  readonly outcomeReason?: string;
  readonly createdAt: string;
  readonly decidedAt?: string;
}

/** The submission facts a comment publication or a boundary read needs (`schema.md` Submission). */
export interface CommentSubmissionView {
  readonly id: string;
  /** The short public reference the record page uses, `^ODP-[0-9]{6}$`. */
  readonly reference: string;
  readonly status: 'awaiting_decision' | 'decided' | 'withdrawn' | 'withheld' | 'out_of_area';
  /** The ward the submission was published in, for the per-ward comment cap (`NFR-027`). */
  readonly wardId?: string;
  /**
   * Whether the thread is closed (`FEAT-006`).
   *
   * `C-019` refuses a post with `THREAD_LOCKED`, but `schema.md` gives no entity a lock column, so the
   * fact arrives through this view rather than a stored field in this module. The specification gap is
   * reported; the refusal it declares is implemented.
   */
  readonly discussionLocked: boolean;
}

/** The open legal case a comment is under, as withdrawal sees it (`C-020`). */
export interface CommentLegalHold {
  readonly reviewId: string;
  /** The date the open case is next looked at, returned in `meta.reviewDate`. */
  readonly reviewAt: string;
}

/** One page of a submission's comments, for the internal read (`C-073` `listComments`). */
export interface CommentPage {
  readonly comments: readonly Comment[];
  readonly nextCursor: string | null;
}

/** One open removal as the moderation log reads it (`FEAT-011`, `screens/17-moderation-log.md`). */
export interface OpenRemoval {
  readonly moderationAction: ModerationAction;
  readonly comment: Comment;
  /** The cited rule in full; absent only for the invalid no-rule case the review restores. */
  readonly rule: Rule | null;
}

/**
 * The public answer to a published or held comment (`C-019`).
 *
 * `routingFlag` is deliberately absent: `C-019` says it is never returned to the public client, only
 * whether one was applied.
 */
export interface PostedComment {
  readonly ok: true;
  readonly queued?: false;
  readonly comment: {
    readonly id: string;
    readonly submissionId: string;
    readonly authorId: string;
    readonly body: string;
    readonly status: CommentStatus;
    readonly createdAt: string;
    /** Present when the comment starts `held_for_legal` (`C-019`). */
    readonly legalReviewId?: string;
  };
  readonly routingFlagApplied: boolean;
}

/** The `WRITE_QUEUED` answer (`C-001`, `C-019`). */
export interface CommentQueued {
  readonly ok: true;
  readonly queued: true;
  readonly queuedWriteId: string;
  readonly acceptedAt: string;
  readonly replayBy: string;
  readonly durable: true;
}

/** The `C-019` result, or the refusal that stopped it. */
export type PostCommentResult = PostedComment | CommentQueued | DiscourseFailure;

/** The `C-020` answer: the withdrawn row and how many later comments remain readable. */
export interface CommentWithdrawn {
  readonly ok: true;
  readonly comment: {
    readonly id: string;
    readonly status: 'withdrawn';
  };
  readonly repliesRetained: number;
}

/** The `C-073` answer to attaching an advisory label: the row, with its status untouched. */
export interface RoutingFlagAttached {
  readonly ok: true;
  readonly comment: Comment;
  /** True when this call attached a new label; false when the same label already stood. */
  readonly changed: boolean;
}

/** The `C-020` result, or the refusal that stopped it. */
export type WithdrawCommentResult = CommentWithdrawn | DiscourseFailure;
