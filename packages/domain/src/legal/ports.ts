/**
 * The effects the legal use cases cannot perform themselves (`C-022`, `C-053`, `C-054`, `C-073`).
 *
 * One interface per aggregate the review touches: the held submission or comment, the legal review
 * rows, the requester's display name, the reviewer's availability, the facts a defamation claim turns
 * on, and the author's notice. Every write that must commit together - the review decision and the
 * item status it produces - is one method, so a repository adapter can hold them in one transaction
 * and the domain cannot leave a half-applied case behind.
 *
 * The audit append, analytics emitter, clock, identifier generator and read cache arrive in the same
 * bundle, so no use case reaches for an ambient dependency (`packages/domain/AGENTS.md` Discipline).
 */
import type { AuditAppendPort } from '../audit/index.ts';
import type { CacheInvalidationPort } from '../ports/cache.ts';
import type { ClockPort } from '../ports/clock.ts';
import type { IdentifierPort } from '../ports/identifiers.ts';
import type { CommentStatus } from '../discourse/entities.ts';
import type { SubmissionStatus } from '../submissions/entities.ts';
import type {
  LegalAnalyticsEvent,
  LegalCaseType,
  LegalCommentItem,
  LegalDecisionStatus,
  LegalReasonCategory,
  LegalReview,
  LegalReviewStatus,
  LegalSubmissionItem,
} from './entities.ts';

/** One new case, before it is written (`C-022`, and the declaration paths `C-014`/`C-019` share). */
export interface NewLegalReview {
  readonly id: string;
  readonly submissionId?: string;
  readonly commentId?: string;
  readonly requestedById: string;
  readonly reason: string;
  readonly status: 'open';
  readonly requestedAt: string;
  readonly reviewAt: string;
  /** The note a declared submission carries while the case is open; absent for a report. */
  readonly publicNote?: string;
  /** The media a report named, in order; absent or `[]` for a report about the text alone (`C-022`). */
  readonly reportedAttachmentIds?: readonly string[];
}

/** One case as the queue port joins it: the review, the held text and the requester's display name. */
export interface LegalCaseRecord {
  readonly review: LegalReview;
  /** The submission or comment exactly as written. */
  readonly heldText: string;
  /** A display name, never a real name or a member identifier (`C-053`). */
  readonly requestedByDisplayName: string;
}

/** One page of the legal queue, with the count the header prints. */
export interface LegalQueuePage {
  readonly cases: readonly LegalCaseRecord[];
  readonly openCount: number;
  readonly nextCursor: string | null;
}

/** The `C-053` read, as the port receives it. */
export interface LegalQueueQuery {
  /** The review state to filter by; absent means the use case's default of `open`. */
  readonly status?: LegalReviewStatus;
  readonly cursor?: string;
  readonly limit: number;
  /** The instant `daysOpen` is measured at, from the injected clock. */
  readonly at: string;
}

/** The decision the review row and the item status are written with, as one unit (`C-054`). */
export interface LegalDecisionWriteInput {
  readonly reviewId: string;
  readonly status: Exclude<LegalReviewStatus, 'open'>;
  /**
   * The category the decision publishes (`C-054`).
   *
   * Optional on the port so an adapter built before the revision still satisfies the signature; the
   * decision use case always supplies it, and every decision it writes carries one.
   */
  readonly reasonCategory?: LegalReasonCategory;
  readonly reviewerId: string;
  readonly outcomeReason: string;
  readonly publicNote: string;
  readonly decidedAt: string;
  /** Present when the case concerns a submission; the status the item moves to in the same write. */
  readonly submissionStatus?: SubmissionStatus;
  /** Present when the case concerns a comment; the status the item moves to in the same write. */
  readonly commentStatus?: CommentStatus;
  /**
   * The legal-duty media deletion, when the reviewer recorded one (`C-054`).
   *
   * The adapter deletes the stored media and every derived variant and records `mediaDeletedAt` inside
   * the same write, so the review can never claim a deletion that did not happen. `attachmentIds` names
   * the rows whose stored media is removed; the rows themselves stay, because the removal is the record.
   */
  readonly mediaDeletion?: {
    readonly at: string;
    readonly attachmentIds: readonly string[];
  };
}

/** The review and item state a decision produced. */
export interface LegalDecisionWrite {
  readonly review: LegalReview;
  readonly submission: LegalSubmissionItem | null;
  readonly comment: LegalCommentItem | null;
  /** The media the write moved: how many attachments the parent carries and how many lost their media. */
  readonly media?: {
    readonly attachmentCount: number;
    readonly deletedCount: number;
  };
}

/**
 * The legal review rows (`schema.md` LegalReview).
 *
 * `findOpenForItem` reads the case a report would duplicate; `create` writes one; `decide` writes the
 * decision and the item status together, because a takedown that moved the item without recording the
 * decision - or the reverse - is exactly the state `FEAT-014` exists to prevent.
 */
export interface LegalReviewPort {
  findById(reviewId: string): Promise<LegalReview | null>;

  /** The open case for one item, or `null` when none is open. */
  findOpenForItem(input: {
    readonly submissionId?: string;
    readonly commentId?: string;
  }): Promise<LegalReview | null>;

  create(input: NewLegalReview): Promise<LegalReview>;

  /** One page of the queue, oldest case first, with the held text and requester display name joined. */
  readQueue(query: LegalQueueQuery): Promise<LegalQueuePage>;

  /** Writes the decision and the item status it produces. */
  decide(input: LegalDecisionWriteInput): Promise<LegalDecisionWrite>;

  /** Records a review date brought forward on an open case (`screens/18-legal-review.md`). */
  setReviewAt(input: {
    readonly reviewId: string;
    readonly reviewAt: string;
  }): Promise<LegalReview>;
}

/** The held submission, as a report checks it exists (`schema.md` Submission). */
export interface LegalSubmissionPort {
  findById(submissionId: string): Promise<LegalSubmissionItem | null>;
}

/** One attachment a submission carries, as the legal decision and a report see it (`C-022`, `C-054`). */
export interface LegalSubmissionMedia {
  readonly attachmentId: string;
  /** Set once the law required the media itself removed (`C-054`). */
  readonly mediaDeletedAt?: string;
}

/**
 * The media a submission carries (`FEAT-015`, `C-022`, `C-054`, `C-075`).
 *
 * `invalidateForSubmission` is the `C-075` media invalidation: every cached variant of every attachment
 * must be unreachable before a decision returns, so a cached thumbnail never outlives a takedown. The
 * adapter throws when it cannot confirm the removal; the decision then does not answer success.
 */
export interface LegalMediaPort {
  listForSubmission(submissionId: string): Promise<readonly LegalSubmissionMedia[]>;

  /** Confirms every cached variant of these attachments is unreachable. @throws when it cannot. */
  invalidateForSubmission(input: {
    readonly submissionId: string;
    readonly attachmentIds: readonly string[];
  }): Promise<void>;
}

/** The held comment, as a report checks it exists (`schema.md` Comment). */
export interface LegalCommentPort {
  findById(commentId: string): Promise<LegalCommentItem | null>;
}

/** Whether a legal reviewer is on duty (`C-053` `reviewerAvailable`). */
export interface LegalReviewerPort {
  isAvailable(): Promise<boolean>;
}

/**
 * The facts a release of a defamation hold turns on (`C-054`).
 *
 * `schema.md` records no claim type and no director approval on `LegalReview`, so both arrive as
 * declared facts the adapter holds rather than being inferred from free text. The rule is the
 * domain's: releasing a hold that follows a defamation claim needs the campaign director.
 */
export interface LegalClaimPort {
  isDefamationClaim(reviewId: string): Promise<boolean>;
  hasDirectorApproval(reviewId: string): Promise<boolean>;
}

/** The limiter in front of a content report (`C-022` `RATE_LIMITED`). */
export interface LegalRateLimitPort {
  consume(input: {
    readonly bucket: string;
    readonly subject: { readonly kind: 'member'; readonly value: string };
  }): Promise<{ readonly allowed: boolean; readonly retryAfterSeconds: number }>;
}

/**
 * The author's outcome notice (`C-054` `notice`).
 *
 * The legal boundary says the author is told (`FEAT-014`); the template set `C-076` freezes carries no
 * legal-outcome template, so the intent is port-shaped here and the adapter resolves the delivery. A
 * notice that cannot be queued never undoes a decision that has already been recorded.
 */
export interface LegalNoticePort {
  notifyOutcome(input: {
    readonly recipientMemberId: string;
    readonly reviewId: string;
    readonly caseType: LegalCaseType;
    readonly outcome: LegalDecisionStatus;
    readonly at: string;
  }): Promise<{ readonly queued: boolean; readonly channel: 'sms' | 'in_product' }>;
}

/** One previously answered legal request (`C-001` idempotency). */
export interface RecordedLegalAnswer {
  readonly fingerprint: string;
  readonly result: unknown;
}

/** The durable idempotency store, as this module uses it (`C-001`). */
export interface LegalIdempotencyPort {
  read(key: string): Promise<RecordedLegalAnswer | null>;
  /** Stores the answer, stamped with the caller's clock so the 24-hour window is the record's own. */
  record(key: string, answer: RecordedLegalAnswer, at: string): Promise<void>;
}

/**
 * Emits one product event (`C-089`).
 *
 * A rejection never fails the action that produced it: the state change is recorded and the event is
 * the emitter's to buffer, not a reason to refuse a decision the reviewer has already made.
 */
export interface LegalAnalyticsPort {
  /** @throws when the analytics store did not take the event. */
  emit(event: LegalAnalyticsEvent): Promise<void>;
}

/** The port bundle every legal use case receives. */
export interface LegalPorts {
  readonly legalReviews: LegalReviewPort;
  readonly submissions: LegalSubmissionPort;
  readonly comments: LegalCommentPort;
  readonly reviewers: LegalReviewerPort;
  readonly claims: LegalClaimPort;
  readonly rateLimits: LegalRateLimitPort;
  readonly notices: LegalNoticePort;
  readonly idempotency: LegalIdempotencyPort;
  /**
   * The media a submission carries (`FEAT-015`, `C-022`, `C-054`).
   *
   * Optional because a composition root that predates media still serves the queue and comment cases;
   * absent, a report cannot name media and a legal-duty deletion is answered `SERVICE_DEGRADED` rather
   * than recorded without an effect.
   */
  readonly media?: LegalMediaPort;
  /**
   * The read cache a decision clears (`C-075`).
   *
   * Optional because a composition root may run the review without one; absent, a write behaves as a
   * cache that cannot answer: it proceeds and clears nothing.
   */
  readonly cache?: CacheInvalidationPort;
  readonly audit: AuditAppendPort;
  readonly analytics: LegalAnalyticsPort;
  readonly clock: ClockPort;
  readonly identifiers: IdentifierPort;
}
