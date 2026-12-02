/**
 * The effects the moderation use cases cannot perform themselves (`C-049` to `C-052`, `C-073`).
 *
 * One interface per aggregate the review touches: the comment rows, the published rules, the moderation
 * log, the appeals, the legal hold, the submission whose page a reversal makes stale, and the fact that a
 * reviewer is the subject of a comment. Every write that must commit together - a moderation action and
 * the comment status it produces - is one method, so a repository adapter can hold them in one
 * transaction and the domain cannot leave a half-applied case behind.
 *
 * The audit append, analytics emitter, clock, identifier generator and read cache arrive in the same
 * bundle, so no use case reaches for an ambient dependency (`packages/domain/AGENTS.md` Discipline).
 */
import type { AuditAppendPort } from '../audit/index.ts';
import type { CacheInvalidationPort } from '../ports/cache.ts';
import type { ClockPort } from '../ports/clock.ts';
import type { IdentifierPort } from '../ports/identifiers.ts';
import type { OutboundQueuePort } from '../notifications/index.ts';
import type {
  Appeal,
  AppealStatus,
  Comment,
  CommentStatus,
  ModerationAction,
  ModerationActionKind,
  ModerationReviewStatus,
  Rule,
} from '../discourse/entities.ts';
import type { ModerationAnalyticsEvent } from './entities.ts';

/** One open removal as the queue port joins it: the action, its comment, the cited rule and any appeal. */
export interface ModerationCaseRecord {
  readonly moderationAction: ModerationAction;
  readonly comment: Comment;
  /** The cited rule in full; `null` for the invalid removal that cited none (`FEAT-011`). */
  readonly rule: Rule | null;
  readonly appeal: Appeal | null;
  /** The acting moderator's display name; a staff name is not a member's personal data (`C-049`). */
  readonly moderatorDisplayName: string;
}

/** One page of the moderation queue, with the counts the header prints. */
export interface ModerationCasePage {
  readonly cases: readonly ModerationCaseRecord[];
  readonly openCount: number;
  readonly pastFiveDaysCount: number;
  readonly nextCursor: string | null;
}

/** The `C-049` read, as the port receives it. */
export interface ModerationQueueQuery {
  /** The review state to filter by; absent means every state, or `open` by the use case's default. */
  readonly reviewStatus?: ModerationReviewStatus;
  /** Whether decided cases are included (`C-049` `includeDecided`). */
  readonly includeDecided: boolean;
  /** Set for a moderator's own removal log; absent for the external reviewer's full view. */
  readonly moderatorId?: string;
  readonly cursor?: string;
  readonly limit: number;
  /** The instant the five-day window is measured at, from the injected clock. */
  readonly at: string;
}

/** One appeal as the appeal queue joins it, with the removal it concerns. */
export interface AppealCaseRecord {
  readonly appeal: Appeal;
  /** The removal's rule code and time; `ruleCode` is `null` for a removal that cited none. */
  readonly moderationAction: {
    readonly ruleCode: string | null;
    readonly occurredAt: string;
  } | null;
}

/** One page of the appeal queue, with the overdue count the header prints. */
export interface AppealCasePage {
  readonly appeals: readonly AppealCaseRecord[];
  readonly overdueCount: number;
  readonly nextCursor: string | null;
}

/** The `C-051` read, as the port receives it. */
export interface AppealQueueQuery {
  readonly status?: AppealStatus;
  readonly cursor?: string;
  readonly limit: number;
  /** The instant the five-day window is measured at, from the injected clock. */
  readonly at: string;
}

/** A moderation action and the comment status it produces, written as one unit (`C-050`). */
export interface NewModerationAction {
  readonly id: string;
  readonly commentId: string;
  readonly moderatorId: string;
  readonly action: ModerationActionKind;
  readonly ruleId?: string;
  readonly reason: string;
  readonly reviewStatus: ModerationReviewStatus;
  readonly occurredAt: string;
  /** The status the comment moves to in the same write; removal is a state change, never a delete. */
  readonly resultingCommentStatus: CommentStatus;
  /**
   * The open removal this action resolves, when it undoes one.
   *
   * A restoration closes the removal it reverses in the same write, so the queue never keeps showing a
   * removal whose comment already went back (`C-049`, `C-050`).
   */
  readonly resolvesActionId?: string;
}

/** The action and comment a write produced. */
export interface ModerationActionWrite {
  readonly action: ModerationAction;
  readonly comment: Comment;
}

/** The reviewer's decision on one action (`C-052`). */
export interface ModerationReviewDecision {
  readonly actionId: string;
  readonly reviewStatus: Extract<ModerationReviewStatus, 'upheld' | 'reversed' | 'invalid'>;
  readonly reviewerId: string;
  readonly reviewReason: string;
  readonly reviewedAt: string;
  /** Present when the decision also moves the comment, as a reversal does. */
  readonly resultingCommentStatus?: CommentStatus;
}

/**
 * The moderation log (`schema.md` ModerationAction).
 *
 * `listForComment` and `findOpenForComment` read the log; `record` and `recordReview` write an action and
 * the comment status it produces as one unit, because a removal that changed the comment without
 * recording the action - or the reverse - is exactly the case `screens/17-moderation-log.md` exists to
 * prevent.
 *
 * A removal whose comment is no longer `removed` - restored, held for legal review or withdrawn - is not
 * an open case: the screen says a held comment is not counted as a removal until the legal reviewer
 * decides, and the queue's counts must agree with the rows it prints.
 */
export interface ModerationActionPort {
  /** Every action on one comment, oldest first. */
  listForComment(commentId: string): Promise<readonly ModerationAction[]>;

  /** The removal still awaiting review, or `null` when the comment has none. */
  findOpenForComment(commentId: string): Promise<ModerationAction | null>;

  /** One page of the queue, one case per removal, ordered by the five-day window and counted at `at`. */
  readQueue(query: ModerationQueueQuery): Promise<ModerationCasePage>;

  /** Writes an action and the comment status it produces. */
  record(input: NewModerationAction): Promise<ModerationActionWrite>;

  /** Records a reviewer's decision, moving the comment where the decision changes it. */
  recordReview(input: ModerationReviewDecision): Promise<ModerationActionWrite>;

  /**
   * Moves the case to another reviewer (`C-052` `reassigned`).
   *
   * The review stays `open`, so the case remains in the second reviewer's queue (`FEAT-011`).
   */
  assign(input: {
    readonly actionId: string;
    readonly assignedReviewerId: string;
  }): Promise<ModerationAction>;
}

/** The comment rows (`schema.md` Comment). Writes go through the action port so they commit together. */
export interface ModerationCommentPort {
  findById(commentId: string): Promise<Comment | null>;
}

/** The published discussion rules (`schema.md` Rule). */
export interface ModerationRulePort {
  /** One rule by identifier; a retired rule still resolves, and the use case refuses it (`C-050`). */
  findById(ruleId: string): Promise<Rule | null>;
}

/** A new appeal, before it is written (`C-021`). */
export interface NewAppeal {
  readonly id: string;
  readonly commentId: string;
  readonly memberId: string;
  readonly reason: string;
  readonly status: 'open';
  readonly createdAt: string;
}

/** The appeals queue and the appeal rows (`schema.md` Appeal). */
export interface ModerationAppealPort {
  findById(appealId: string): Promise<Appeal | null>;

  /** Every appeal on one comment, oldest first, for the duplicate check and the removal's rule. */
  listForComment(commentId: string): Promise<readonly Appeal[]>;

  /** One page of the reviewer's queue, ordered by the five-day window. */
  readQueue(query: AppealQueueQuery): Promise<AppealCasePage>;

  create(input: NewAppeal): Promise<Appeal>;

  /** Records an upheld or reversed decision; a reassignment is {@link reassign}. */
  decide(input: {
    readonly appealId: string;
    readonly status: Extract<AppealStatus, 'upheld' | 'reversed'>;
    readonly reviewerId: string;
    readonly outcomeReason: string;
    readonly decidedAt: string;
  }): Promise<Appeal>;

  /** Moves an open appeal to the named second reviewer; the case stays open (`C-052`). */
  reassign(input: {
    readonly appealId: string;
    readonly assignedReviewerId: string;
  }): Promise<Appeal>;
}

/** The open legal case a held comment sits under (`schema.md` LegalReview, `C-053`). */
export interface ModerationLegalHold {
  readonly reviewId: string;
  readonly reviewAt: string;
}

/** The legal review seam the moderation action uses (`C-050`, `C-053`). */
export interface ModerationLegalReviewPort {
  /** The open case for a comment, or `null` when none is open. */
  findOpenForComment(commentId: string): Promise<ModerationLegalHold | null>;

  /**
   * Opens the case a `hold_for_legal` action requires.
   *
   * The reason is a stable token rather than the moderator's sentence, so the legal queue never becomes
   * a second copy of the held text (`C-090` `reason` rule, applied here for the same reason).
   *
   * @returns The `lrv_` identifier of the opened case.
   */
  open(input: {
    readonly reviewId: string;
    readonly commentId: string;
    readonly requestedById: string;
    readonly reason: string;
    readonly requestedAt: string;
  }): Promise<string>;

  /** Closes an open case when the moderator releases the hold (`C-050` `release_from_legal`). */
  release(input: {
    readonly reviewId: string;
    readonly commentId: string;
    readonly releasedById: string;
    readonly releasedAt: string;
  }): Promise<void>;
}

/**
 * Whether the acting staff member is the subject of a comment (`C-050`, `C-052`).
 *
 * The fact cannot be derived from the comment text without reading it as a person, so it arrives as a
 * declared fact the adapter holds (a conflict recorded against the case, the comment naming the reviewer,
 * or an equivalent recorded relationship). The rule is the domain's: a moderator who is the subject
 * recuses, and a reviewer who is the subject cannot decide the case.
 */
export interface ModerationSubjectPort {
  isSubjectOfComment(input: {
    readonly commentId: string;
    readonly staffId: string;
  }): Promise<boolean>;
}

/** The submission whose public page a moderation write makes stale (`C-075`). */
export interface ModerationSubmissionPort {
  /** Reads by identifier; `null` when no such submission exists. */
  findById(
    submissionId: string,
  ): Promise<{ readonly id: string; readonly reference: string } | null>;
}

/** One previously answered moderation request (`C-001` idempotency). */
export interface RecordedModerationAnswer {
  readonly fingerprint: string;
  readonly result: unknown;
}

/** The durable idempotency store, as this module uses it (`C-001`). */
export interface ModerationIdempotencyPort {
  read(key: string): Promise<RecordedModerationAnswer | null>;
  /** Stores the answer, stamped with the caller's clock so the 24-hour window is the record's own. */
  record(key: string, answer: RecordedModerationAnswer, at: string): Promise<void>;
}

/**
 * Emits one product event (`C-089`).
 *
 * A rejection never fails the action that produced it: the state change is recorded and the event is the
 * emitter's to buffer, not a reason to refuse a removal the reviewer has already made.
 */
export interface ModerationAnalyticsPort {
  /** @throws when the analytics store did not take the event. */
  emit(event: ModerationAnalyticsEvent): Promise<void>;
}

/** The port bundle every moderation use case receives. */
export interface ModerationPorts {
  readonly comments: ModerationCommentPort;
  readonly rules: ModerationRulePort;
  readonly moderationActions: ModerationActionPort;
  readonly appeals: ModerationAppealPort;
  readonly legalReviews: ModerationLegalReviewPort;
  readonly subjects: ModerationSubjectPort;
  readonly submissions: ModerationSubmissionPort;
  readonly idempotency: ModerationIdempotencyPort;
  /**
   * The outbound queue an appeal outcome is written to (`C-076` `appeal_decided`).
   *
   * `FEAT-011` requires the author to be told, and the notice is queued rather than sent so a failed
   * queue never undoes a decision.
   */
  readonly notices: OutboundQueuePort;
  /**
   * The read cache a decision clears (`C-075`).
   *
   * Optional because a composition root may run the review without one; absent, a write behaves as a
   * cache that cannot answer: it proceeds and clears nothing.
   */
  readonly cache?: CacheInvalidationPort;
  readonly audit: AuditAppendPort;
  readonly analytics: ModerationAnalyticsPort;
  readonly clock: ClockPort;
  readonly identifiers: IdentifierPort;
}
