/**
 * The legal domain types (`FEAT-014`, `C-022`, `C-053`, `C-054`).
 *
 * A legal review is the record of a submission or comment held for legal exposure, the reviewer's
 * decision and the public note that keeps the ledger honest. The module reads the `Submission`,
 * `Comment` and `LegalReview` vocabulary `schema.md` already declares, so a projection to `packages/db`
 * or to the wire stays a rename-free mapping (`packages/domain/AGENTS.md` Structure).
 *
 * Every shape here is a staff-facing projection or an item reference. The queue carries the held text,
 * the requester's display name and the reason it was raised; it never carries a member identifier, a
 * real name, a telephone number or a ward. A decision result names the item by its public reference
 * and identifier, never by its author (`screens/18-legal-review.md`).
 */
import type { AnalyticsPayloads } from '../analytics/events.ts';
import type { CommentStatus, DiscourseCaller } from '../discourse/entities.ts';
import type { SubmissionStatus } from '../submissions/entities.ts';

/**
 * Who is asking.
 *
 * A member reports content; a legal reviewer reads the queue and decides a case. The form is the
 * discourse caller's, reused rather than respelled so the `C-073` boundary can hand the same session
 * to either module without a translation layer. A role check runs inside each use case, never in a
 * caller that might forget (`packages/domain/AGENTS.md` Discipline).
 */
export type LegalCaller = DiscourseCaller;

/** `LegalReview.status` - `open` until a reviewer decides; every outcome is a state change (`C-054`). */
export const LEGAL_REVIEW_STATUSES = ['open', 'cleared', 'withheld', 'takedown'] as const;
export type LegalReviewStatus = (typeof LEGAL_REVIEW_STATUSES)[number];

/** The three outcomes a reviewer may record; `open` is a state, not a decision (`C-054`). */
export const LEGAL_DECISION_STATUSES = ['cleared', 'withheld', 'takedown'] as const;
export type LegalDecisionStatus = (typeof LEGAL_DECISION_STATUSES)[number];

/** `LegalReview.reasonCategory` - the category a decision publishes (`C-054`, `schema.md`). */
export const LEGAL_REASON_CATEGORIES = [
  'named_allegation',
  'content_standards',
  'illegal_content',
  'other',
] as const;
export type LegalReasonCategory = (typeof LEGAL_REASON_CATEGORIES)[number];

/** Whether the case concerns a submission or a comment (`C-022`, `C-053`). */
export const LEGAL_CASE_TYPES = ['submission', 'comment'] as const;
export type LegalCaseType = (typeof LEGAL_CASE_TYPES)[number];

/** The `C-001` failure codes a legal operation can return. */
export type LegalFailureCode =
  | 'VALIDATION_FAILED'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN_ROLE'
  | 'NOT_FOUND'
  | 'CONFLICT_ALREADY_DECIDED'
  | 'POLICY_VIOLATION'
  | 'RATE_LIMITED'
  | 'LEGAL_HOLD'
  | 'SERVICE_DEGRADED';

/**
 * A field-level reason token from the `C-001` set.
 *
 * `EXACTLY_ONE_OF` is the token `C-022` attaches to `submissionId` and `commentId`, because exactly one
 * of the two must be set. It is spelled here as the frozen contract spells it; `C-001`'s list of field
 * tokens omits it, which is reported as a contract gap rather than silently renamed.
 */
export type LegalFieldReason =
  | 'REQUIRED'
  | 'PATTERN_MISMATCH'
  | 'OUT_OF_BAND'
  | 'TOO_SHORT'
  | 'TOO_LONG'
  | 'ENUM_MISMATCH'
  | 'UNKNOWN_FIELD'
  | 'NOT_FOUND'
  | 'REUSED_WITH_DIFFERENT_PAYLOAD'
  | 'EXACTLY_ONE_OF';

/** Recovery metadata a refusal carries where its contract defines one (`C-001`). */
export interface LegalFailureMeta {
  /** `C-001`: the page a refused caller is sent to. */
  readonly recoveryPath?: string;
  /** `C-001`: the request's retry window, in seconds. */
  readonly retryAfterSeconds?: number;
  /** `C-022`: the open case that stopped a second report. */
  readonly existingLegalReviewId?: string;
  /** `C-022`: the date the open case is next looked at. */
  readonly reviewDate?: string;
  /** `C-054`: the outcome a restore reverses. */
  readonly restoredFrom?: Exclude<LegalReviewStatus, 'open' | 'cleared'>;
  /** `C-054`: the approval a release of a defamation hold still needs. */
  readonly approvalBy?: 'campaign_director';
  /** `C-053`: the last successful queue count a degraded read prints. */
  readonly lastSuccessfulAt?: string;
}

/** A refused legal operation, in the `C-001` shape the web layer wraps into an error envelope. */
export interface LegalFailure {
  readonly ok: false;
  readonly code: LegalFailureCode;
  /** Stable upper-snake token naming the specific reason. */
  readonly cause: string;
  /** One sentence for the operator; never echoes the refused value back. */
  readonly message: string;
  readonly fields: Readonly<Record<string, LegalFieldReason>>;
  readonly meta?: LegalFailureMeta;
}

/** Builds a refusal. Kept beside the shapes so every use case reports the same parts. */
export function legalFailure(
  code: LegalFailureCode,
  cause: string,
  message: string,
  fields: Readonly<Record<string, LegalFieldReason>> = {},
  meta?: LegalFailureMeta,
): LegalFailure {
  return meta === undefined
    ? { ok: false, code, cause, message, fields }
    : { ok: false, code, cause, message, fields, meta };
}

/** Whether a value is a legal refusal, for the boundary's status mapping. */
export function isLegalFailure(value: unknown): value is LegalFailure {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    record['ok'] === false &&
    typeof record['code'] === 'string' &&
    typeof record['cause'] === 'string' &&
    typeof record['message'] === 'string'
  );
}

/** One submission or comment held for legal exposure (`schema.md` LegalReview). */
export interface LegalReview {
  readonly id: string;
  /** References the Submission under review, when the case concerns a submission. */
  readonly submissionId?: string;
  /** References the Comment under review, when the case concerns a comment. */
  readonly commentId?: string;
  readonly requestedById: string;
  readonly reason: string;
  readonly status: LegalReviewStatus;
  /** The category a decision publishes; absent while the case is open (`C-054`). */
  readonly reasonCategory?: LegalReasonCategory;
  readonly reviewerId?: string;
  readonly outcomeReason?: string;
  readonly publicNote?: string;
  /** When the submission's attached media was deleted under a legal duty (`C-054`). */
  readonly mediaDeletedAt?: string;
  /**
   * The identifiers of the media a report named, in the order it gave them (`C-022`).
   *
   * A contract field rather than an entity property: a case names the reported media, it never carries
   * them, and `schema.md` gives the review no column for the list.
   */
  readonly reportedAttachmentIds?: readonly string[];
  readonly requestedAt: string;
  /** When the open case is next looked at; thirty days after `requestedAt` unless brought forward. */
  readonly reviewAt: string;
  readonly decidedAt?: string;
}

/** The item a case concerns, as the decision and the queue need it. */
export interface LegalSubmissionItem {
  readonly id: string;
  readonly reference: string;
  readonly authorId: string;
  readonly body: string;
  readonly status: SubmissionStatus;
}

/** The comment a case concerns, as the decision and the queue need it. */
export interface LegalCommentItem {
  readonly id: string;
  readonly submissionId: string;
  readonly authorId: string;
  readonly body: string;
  readonly status: CommentStatus;
}

/** One case as the legal reviewer's queue reads it (`C-053`, `screens/18-legal-review.md`). */
export interface LegalCaseRow {
  readonly id: string;
  readonly submissionId: string | null;
  readonly commentId: string | null;
  /** The submission or comment exactly as written. Returned to the legal reviewer only. */
  readonly heldText: string;
  /** The requester's display name; never a real name, a number or a member identifier. */
  readonly requestedByDisplayName: string;
  readonly reason: string;
  readonly status: LegalReviewStatus;
  readonly requestedAt: string;
  /** Whole days between `requestedAt` and the decision, or the read, whichever came first. */
  readonly daysOpen: number;
}

/** The `C-053` answer. */
export interface LegalQueueRead {
  readonly ok: true;
  /** Cases awaiting a decision in the reader's scope. */
  readonly openCount: number;
  /** False when no legal reviewer is on duty; the queue then says the delay is published. */
  readonly reviewerAvailable: boolean;
  readonly cases: readonly LegalCaseRow[];
  readonly nextCursor: string | null;
}

/** The `C-053` result, or the refusal that stopped it. */
export type ReadLegalReviewQueueResult = LegalQueueRead | LegalFailure;

/**
 * The `C-022` answer: the case a report raised.
 *
 * `idempotentReplay` is set when the same member reports the same item while its case is still open;
 * the recorded case is returned and no second row is written.
 */
export interface ContentReported {
  readonly ok: true;
  readonly legalReview: {
    readonly id: string;
    readonly submissionId: string | null;
    readonly commentId: string | null;
    readonly requestedById: string;
    readonly reason: string;
    /** The reported media identifiers; `[]` when the report was about the text alone (`C-022`). */
    readonly reportedAttachmentIds?: readonly string[];
    readonly status: 'open';
    readonly requestedAt: string;
  };
  readonly idempotentReplay?: true;
}

/** The `C-022` result, or the refusal that stopped it. */
export type ReportContentResult = ContentReported | LegalFailure;

/** The decided review and the item state the decision produced, as `C-054` returns them. */
export interface LegalDecisionResult {
  readonly ok: true;
  readonly legalReview: {
    readonly id: string;
    readonly status: Exclude<LegalReviewStatus, 'open'>;
    readonly reasonCategory: LegalReasonCategory;
    readonly reviewerId: string;
    readonly outcomeReason: string;
    readonly publicNote: string;
    /** The time a legal-duty deletion was recorded, or `null` (`C-054`, `schema.md`). */
    readonly mediaDeletedAt: string | null;
    readonly decidedAt: string;
  };
  /**
   * The submission the case concerned, when it was a submission.
   *
   * A withheld or taken-down submission stays in the ledger, so `ledgerEligible` remains true; that is
   * what makes a takedown a state change rather than a delete (`C-054`, `screens/09-public-ledger.md`).
   */
  readonly submission: {
    readonly reference: string;
    readonly status: SubmissionStatus;
    readonly ledgerEligible: true;
  } | null;
  readonly comment: {
    readonly id: string;
    readonly status: CommentStatus;
  } | null;
  /**
   * The media this decision moved with its submission (`C-054`).
   *
   * `visibility` is the submission's visibility: `private` on a withhold or takedown, `public` on a
   * restore or clear, `deleted` when the legal duty removed the media. `attachmentCount` and
   * `deletedCount` are contract fields, not entity properties.
   */
  readonly media: {
    readonly visibility: 'public' | 'private' | 'deleted';
    readonly attachmentCount: number;
    readonly deletedCount: number;
  };
  readonly notice: {
    readonly queued: boolean;
    readonly channel: 'sms' | 'in_product';
  };
  /** Present when the decision restores an item that was withheld or taken down (`C-054`). */
  readonly restoredFrom?: Exclude<LegalReviewStatus, 'open' | 'cleared'>;
}

/** The `C-054` result, or the refusal that stopped it. */
export type DecideLegalReviewResult = LegalDecisionResult | LegalFailure;

/** The `C-054` date change: the open case with the review date the reviewer brought forward. */
export interface LegalReviewDateSet {
  readonly ok: true;
  readonly legalReview: {
    readonly id: string;
    readonly status: 'open';
    readonly reviewAt: string;
  };
}

/** The review-date result, or the refusal that stopped it. */
export type SetLegalReviewDateResult = LegalReviewDateSet | LegalFailure;

/** The legal events the module emits, named and shaped as `analytics.md` declares. */
export type LegalAnalyticsEvent = (
  | {
      readonly name: 'legal_review_requested';
      readonly properties: AnalyticsPayloads['legal_review_requested'];
    }
  | {
      readonly name: 'legal_review_decided';
      readonly properties: AnalyticsPayloads['legal_review_decided'];
    }
  | {
      readonly name: 'takedown_published';
      readonly properties: AnalyticsPayloads['takedown_published'];
    }
  | {
      readonly name: 'media_withheld';
      readonly properties: AnalyticsPayloads['media_withheld'];
    }
  | {
      readonly name: 'media_restored';
      readonly properties: AnalyticsPayloads['media_restored'];
    }
  | {
      readonly name: 'media_deleted_under_legal_duty';
      readonly properties: AnalyticsPayloads['media_deleted_under_legal_duty'];
    }
) & {
  readonly subject:
    | { readonly kind: 'staff'; readonly staffId: string }
    | { readonly kind: 'member'; readonly memberId: string };
  readonly locale?: 'en-NG' | 'yo-NG';
};
