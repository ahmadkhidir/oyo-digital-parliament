/**
 * The effects the discourse use cases cannot perform themselves (`C-019`, `C-020`, `C-073`).
 *
 * One interface per aggregate the use cases read or write: the submission a comment hangs under, the
 * comment rows, the published rules, the moderation log and the legal hold. The limiter, idempotency
 * store, durable queue, audit append, analytics emitter, clock and identifier generator arrive in the
 * same bundle so a use case never reaches for an ambient dependency (`packages/domain/AGENTS.md`
 * Discipline).
 *
 * These ports are declared beside the rules for the same reason the other modules declare theirs: the
 * module compiles on its own, and a `packages/db` adapter satisfies them structurally without importing
 * this file.
 */
import type { AnalyticsPayloads } from '../analytics/events.ts';
import type { AuditAppendPort } from '../audit/index.ts';
import type { CacheInvalidationPort } from '../ports/cache.ts';
import type { ClockPort } from '../ports/clock.ts';
import type { IdentifierPort } from '../ports/identifiers.ts';
import type {
  Comment,
  CommentLegalHold,
  CommentPage,
  CommentRoutingFlag,
  CommentSubmissionView,
  ModerationAction,
  NewComment,
  Rule,
} from './entities.ts';

/** Reads the submission a comment hangs under (`schema.md` Submission). */
export interface DiscourseSubmissionPort {
  /** Reads by public reference; `null` when no such submission exists. */
  findByReference(reference: string): Promise<CommentSubmissionView | null>;

  /** Reads by identifier, for a write that holds the submission's identifier rather than its reference. */
  findById(submissionId: string): Promise<CommentSubmissionView | null>;
}

/** The comment rows themselves (`schema.md` Comment). */
export interface DiscourseCommentPort {
  /** Writes one comment in the status publication decided; never a status change afterwards. */
  create(input: NewComment): Promise<Comment>;

  /** Reads one comment by identifier, whatever its status. */
  findById(commentId: string): Promise<Comment | null>;

  /**
   * Sets a comment to `withdrawn`, keeping its text.
   *
   * Removal is a state change: `C-020` says the row is marked withdrawn and never deleted, because the
   * moderation and legal record depend on the text.
   *
   * @returns The withdrawn row, or `null` when it was no longer withdrawable.
   */
  markWithdrawn(commentId: string): Promise<Comment | null>;

  /** One page of a submission's comments, newest first, whatever their statuses (`C-073`). */
  listForSubmission(input: {
    readonly submissionId: string;
    readonly cursor?: string;
    readonly limit: number;
  }): Promise<CommentPage>;

  /**
   * How many comments on the same submission were written after this one.
   *
   * `C-020` returns `repliesRetained`, and `FEAT-006` requires the replies to stay readable beneath a
   * withdrawn note. `schema.md` gives Comment no parent reference, so the discussion is flat and the
   * later comments are the replies the note sits above.
   */
  countLaterComments(input: {
    readonly submissionId: string;
    readonly createdAt: string;
  }): Promise<number>;

  /**
   * Attaches the advisory routing label without touching the status (`C-019`, `C-081`).
   *
   * @returns The updated comment, or `null` when no such comment exists.
   */
  attachRoutingFlag(input: {
    readonly commentId: string;
    readonly routingFlag: CommentRoutingFlag;
  }): Promise<Comment | null>;
}

/** The published discussion rules (`schema.md` Rule). */
export interface DiscourseRulePort {
  /** Every rule, active and retired, because a retired rule stays readable in past removals. */
  list(): Promise<readonly Rule[]>;

  /** One rule by identifier, for the moderation log's cited rule. */
  findById(ruleId: string): Promise<Rule | null>;
}

/** The moderation log as the discourse boundary reads it (`C-073` `listOpenRemovals`). */
export interface DiscourseModerationPort {
  /** Removals whose review is still open, earliest first, for the five-day window (`FEAT-011`). */
  listOpen(): Promise<readonly ModerationAction[]>;
}

/** The legal case a held comment opens (`C-019`, `C-020`, `FEAT-014`). */
export interface DiscourseLegalReviewPort {
  /** The open case for a comment, or `null` when none is open. */
  findOpenForComment(commentId: string): Promise<CommentLegalHold | null>;

  /**
   * Opens the case a named person or company creates (`C-019`: a held comment carries
   * `legalReviewId`). The review is `open`; only a legal reviewer decides it (`C-054`).
   *
   * @returns The `lrv_` identifier of the opened case.
   */
  openForCommentDeclaration(input: {
    /** The `lrv_` identifier the use case minted (`C-001`). */
    readonly reviewId: string;
    readonly commentId: string;
    readonly requestedById: string;
    readonly reason: string;
    readonly requestedAt: string;
  }): Promise<string>;
}

/** One previously answered request (`C-001` idempotency). */
export interface RecordedDiscourseAnswer {
  readonly fingerprint: string;
  readonly result: unknown;
}

/** The durable idempotency store, as this module uses it (`C-001`). */
export interface DiscourseIdempotencyPort {
  read(key: string): Promise<RecordedDiscourseAnswer | null>;
  /** Stores the answer, stamped with the caller's clock so the 24-hour window is the record's own. */
  record(key: string, answer: RecordedDiscourseAnswer, at: string): Promise<void>;
}

/**
 * The limiter in front of comment publication (`C-019` `RATE_LIMITED`, `NFR-027`).
 *
 * The caps are per account and per ward. A store that cannot answer must not become an unhandled
 * exception and must not silently admit, so the use case answers `SERVICE_DEGRADED` when `consume`
 * throws.
 */
export interface DiscourseRateLimitPort {
  consume(input: {
    readonly bucket: string;
    readonly subject: { readonly kind: 'member' | 'ward'; readonly value: string };
  }): Promise<{ readonly allowed: boolean; readonly retryAfterSeconds: number }>;
}

/** The durable queue a publication falls back to when the primary store will not take it (`C-019`). */
export interface DiscourseQueuedWritePort {
  enqueue(input: {
    readonly kind: string;
    readonly idempotencyKey: string;
    readonly at: string;
    /**
     * The member the queued write acts for, carried beside the payload rather than inside it.
     *
     * The payload holds the resident's own words, because `C-001` promises submitted text is never
     * discarded; the actor reference is structured metadata, never a name or a telephone number.
     */
    readonly memberId: string;
    readonly payload: Readonly<Record<string, string>>;
  }): Promise<{
    readonly queuedWriteId: string;
    readonly acceptedAt: string;
    readonly replayBy: string;
  }>;
}

/** One discourse event the module emits, named and shaped as `analytics.md` declares. */
export type DiscourseAnalyticsEvent = {
  readonly subject: { readonly kind: 'member'; readonly memberId: string };
  readonly locale?: 'en-NG' | 'yo-NG';
} & (
  | {
      readonly name: 'comment_posted';
      readonly properties: AnalyticsPayloads['comment_posted'];
    }
  | {
      readonly name: 'comment_held_for_legal';
      readonly properties: AnalyticsPayloads['comment_held_for_legal'];
    }
  | {
      readonly name: 'legal_review_requested';
      readonly properties: AnalyticsPayloads['legal_review_requested'];
    }
);

/** Emits one product event (`C-089`). A rejection never fails the write that produced it. */
export interface DiscourseAnalyticsPort {
  /** @throws when the analytics store did not take the event. */
  emit(event: DiscourseAnalyticsEvent): Promise<void>;
}

/** The port bundle every discourse use case receives. */
export interface DiscoursePorts {
  readonly submissions: DiscourseSubmissionPort;
  readonly comments: DiscourseCommentPort;
  readonly rules: DiscourseRulePort;
  readonly moderationActions: DiscourseModerationPort;
  readonly legalReviews: DiscourseLegalReviewPort;
  readonly idempotency: DiscourseIdempotencyPort;
  readonly rateLimits: DiscourseRateLimitPort;
  readonly queuedWrites: DiscourseQueuedWritePort;
  /**
   * The read cache a comment write clears (`C-075`).
   *
   * Optional because the internal boundary can compose a bundle without an invalidator; absent, a write
   * behaves as a cache that cannot answer: it proceeds and clears nothing.
   */
  readonly cache?: CacheInvalidationPort;
  readonly audit: AuditAppendPort;
  readonly analytics: DiscourseAnalyticsPort;
  readonly clock: ClockPort;
  readonly identifiers: IdentifierPort;
}
