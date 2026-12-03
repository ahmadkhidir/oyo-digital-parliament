/**
 * The effects the submission use cases cannot perform themselves.
 *
 * One interface per aggregate the use cases read or write: the member's ward and display name, the
 * draft, the submission and its public read, the search projection, the similar-submission corpus, the
 * legal hold and the commitment marker a withdrawal leaves. The cache invalidator, audit append, analytics
 * emitter, clock, identifier generator and idempotency store arrive in the same bundle so a use case never
 * reaches for an ambient dependency (`C-012` to `C-015`, `C-023`, `C-072`, `C-075`,
 * `packages/domain/AGENTS.md` Discipline).
 *
 * These are declared beside the rules for the same reason the ward module declares its own: the module
 * must compile on its own, and a `packages/db` adapter satisfies them structurally without importing
 * this file.
 */
import type { AnalyticsPayloads } from '../analytics/events.ts';
import type { AuditAppendPort } from '../audit/index.ts';
import type { CacheInvalidationPort } from '../ports/cache.ts';
import type { ClockPort } from '../ports/clock.ts';
import type { IdentifierPort } from '../ports/identifiers.ts';
import type { AttachmentRecord } from '../attachment/entities.ts';
import type {
  SimilarSubmissionCandidate,
  Submission,
  SubmissionDraft,
  SubmissionFailureCode,
  SubmissionFieldReason,
  SubmissionLegalHold,
  SubmissionPillar,
  SubmissionRecordData,
  SubmissionType,
  SubmissionWardStatus,
  WithdrawnCommitmentMarker,
} from './entities.ts';

/** The caller's own member facts a submission needs (`schema.md` Member). */
export interface SubmissionMemberState {
  readonly id: string;
  readonly wardId?: string;
  readonly wardStatus: SubmissionWardStatus;
  /** The name the platform publishes; never the member's real name (`C-001` personal data). */
  readonly displayName: string;
  /** The member's locale, carried on the events `C-089` declares. */
  readonly locale: 'en-NG' | 'yo-NG';
  /** True when the account was anonymised after deletion (`Member.deletedAt` is set). */
  readonly deleted: boolean;
}

/** Reads the caller's ward and published name. Narrower than the identity member port by design. */
export interface SubmissionMemberPort {
  get(memberId: string): Promise<SubmissionMemberState | null>;
}

/** One page of comments (`C-023` `commentCursor`, `commentLimit`). */
export interface SubmissionRecordQuery {
  readonly reference: string;
  readonly commentCursor?: string;
  readonly commentLimit: number;
}

/** Reads the published record assembled from Submission, Ward, Decision, Commitment and Comment rows. */
export interface SubmissionRecordPort {
  /** Reads by public reference; `null` when no such submission exists. */
  read(query: SubmissionRecordQuery): Promise<SubmissionRecordData | null>;
}

/** A submission before its public reference is allocated. */
export type NewSubmission = Omit<Submission, 'reference'>;

/** The submission itself, as the draft, publication and withdrawal write it. */
export interface SubmissionPort {
  /**
   * Inserts one submission and allocates its `ODP-######` reference atomically.
   *
   * The reference is permanent and unique across the record; the adapter allocates it under a lock so
   * two simultaneous publications cannot take one number (`C-014`).
   */
  create(input: NewSubmission): Promise<Submission>;

  /** Reads one submission by its public reference, or `null`. */
  findByReference(reference: string): Promise<Submission | null>;

  /**
   * Sets `status: withdrawn` and `withdrawnAt`.
   *
   * @returns `false` when the row is already withdrawn or absent, which the use case reports as a
   *   conflict rather than overwriting (`C-015`).
   */
  markWithdrawn(input: {
    readonly submissionId: string;
    readonly withdrawnAt: string;
  }): Promise<boolean>;

  /** Counts every backing row the submission ever gathered, whatever its current state (`C-015`). */
  countBackings(submissionId: string): Promise<number>;

  /** The member's own submissions in one ward, for the similarity corpus (`C-072` `findSimilar`). */
  listForSimilarity(input: {
    readonly wardId: string;
    readonly excludeAuthorId: string;
    readonly limit: number;
  }): Promise<readonly Submission[]>;

  /**
   * Reads one ward's published submissions newest first (`C-072` `listByWard`).
   *
   * Only submissions on the public record are listed: a draft is private, and a withdrawn, withheld or
   * out-of-area record is not what a ward list shows (`C-023`, `C-038`).
   */
  listByWard(input: {
    readonly wardId: string;
    readonly cursor?: string;
    readonly limit: number;
  }): Promise<{
    readonly submissions: readonly Submission[];
    readonly nextCursor: string | null;
  }>;
}

/** One draft, written only by its author (`C-012`, `C-013`). */
export interface SubmissionDraftPort {
  findById(draftId: string): Promise<SubmissionDraft | null>;

  create(draft: SubmissionDraft): Promise<void>;

  update(draft: SubmissionDraft): Promise<void>;

  /**
   * Removes one draft row.
   *
   * `C-013` says a discarded draft is not recoverable, and `schema.md` gives the entity no discarded
   * status, so the discard is the one removal the record allows - and it removes nothing public.
   *
   * @returns `false` when the row was no longer there.
   */
  discard(draftId: string): Promise<boolean>;
}

/**
 * Keeps the full-text projection in step with the record (`C-038`, `NFR-009`).
 *
 * The projection is derived and rebuildable, but a publication that is not indexed is a record a
 * search cannot find, so the write fails with the projection (`SERVICE_DEGRADED`).
 */
export interface SubmissionSearchPort {
  /** Adds or refreshes one published submission's projection row. */
  indexPublished(submission: Submission, refreshedAt: string): Promise<void>;

  /** Removes a submission's projection row once it stops being searchable (`C-038`). */
  remove(submissionId: string): Promise<void>;
}

/** A legal case against a submission, as the withdrawal rule sees it (`C-015`). */
export interface SubmissionLegalHoldPort {
  findOpenForSubmission(submissionId: string): Promise<SubmissionLegalHold | null>;

  /**
   * Opens the case a declared allegation creates (`C-014`: a withheld submission carries
   * `legalReviewId`). The review is `open`; only a legal reviewer decides it (`C-054`).
   *
   * @returns The `lrv_` identifier of the opened case.
   */
  openForDeclaration(input: {
    /** The `lrv_` identifier the use case minted (`C-001`). */
    readonly reviewId: string;
    readonly submissionId: string;
    readonly requestedById: string;
    readonly reason: string;
    /** The sentence the ledger publishes while the case is undecided. */
    readonly publicNote: string;
    readonly requestedAt: string;
  }): Promise<string>;
}

/**
 * The draft's attachments at publication (`C-014`, `FEAT-015`, `C-058`).
 *
 * Optional because a caller with no media store has no attachments to check; when supplied, publication
 * applies the attachment gate, adopts the draft's media into the new submission in the same transaction,
 * and reports a scan match on its own scan-held path (`packages/domain` owns the rule, this port only
 * supplies rows and performs the one permitted parent move).
 */
export interface SubmissionAttachmentPort {
  /** Every attachment a draft holds, in position order (`C-014`, `C-094`). */
  listForDraft(draftId: string): Promise<readonly AttachmentRecord[]>;

  /**
   * Moves every attachment held by the draft to the submission (`C-014`, `C-058`).
   *
   * The one permitted parent change; the media row is not copied or deleted. Called inside the
   * publication's transaction, before the draft is discarded.
   *
   * @returns The identifiers adopted, in position order.
   */
  adoptForSubmission(input: {
    readonly draftId: string;
    readonly submissionId: string;
  }): Promise<readonly string[]>;
}

/** The commitment marker a withdrawal leaves on the register (`C-015`, `FEAT-008`). */
export interface SubmissionCommitmentPort {
  /**
   * Marks the commitment created by a decision on this submission as withdrawn by its author.
   *
   * The commitment stays in the register; nothing is deleted (`FEAT-008`).
   *
   * @returns The marker, or `null` when no commitment exists.
   */
  markWithdrawnByAuthor(input: {
    readonly submissionId: string;
    readonly withdrawnAt: string;
  }): Promise<WithdrawnCommitmentMarker | null>;
}

/** One previously answered request (`C-001` idempotency). */
export interface RecordedSubmissionAnswer {
  readonly fingerprint: string;
  readonly result: unknown;
}

/** The durable idempotency store, as this module uses it (`C-001`, ADR-002). */ export interface SubmissionIdempotencyPort {
  read(key: string): Promise<RecordedSubmissionAnswer | null>;
  /** Stores the answer, stamped with the caller's clock so the 24-hour window is the record's own. */
  record(key: string, answer: RecordedSubmissionAnswer, at: string): Promise<void>;
}

/**
 * The limiter in front of publication (`C-014`: `RATE_LIMITED` per account and per ward, `NFR-027`).
 *
 * A store that cannot answer must not become an unhandled exception and must not silently admit, so the
 * use case answers `SERVICE_DEGRADED` when `consume` throws.
 */
export interface SubmissionRateLimitPort {
  consume(input: {
    readonly bucket: string;
    readonly subject: { readonly kind: 'member' | 'ward'; readonly value: string };
  }): Promise<{ readonly allowed: boolean; readonly retryAfterSeconds: number }>;
}

/** The durable queue a publication falls back to when the primary store will not take it (`C-001`). */ export interface SubmissionQueuedWritePort {
  enqueue(input: {
    readonly kind: string;
    readonly idempotencyKey: string;
    readonly at: string;
    /**
     * The queued write's fields.
     *
     * Unlike a data request's queue entry, a publication's entry carries the resident's own text:
     * `C-001` promises that submitted text is never discarded, and `FEAT-003` makes those words the
     * submission. It is still never a name, a telephone number or a member identifier.
     */
    readonly payload: Readonly<Record<string, string>>;
  }): Promise<{
    readonly queuedWriteId: string;
    readonly acceptedAt: string;
    readonly replayBy: string;
  }>;
}

/** One submission event the module emits, named and shaped as `analytics.md` declares. */
export type SubmissionAnalyticsEvent = {
  readonly subject: { readonly kind: 'member'; readonly memberId: string };
  readonly locale?: 'en-NG' | 'yo-NG';
} & (
  | {
      readonly name: 'submission_drafted';
      readonly properties: AnalyticsPayloads['submission_drafted'] & {
        readonly type: SubmissionType;
        readonly pillar: SubmissionPillar;
      };
    }
  | {
      readonly name: 'submission_published';
      readonly properties: AnalyticsPayloads['submission_published'];
    }
  | {
      readonly name: 'submission_publish_failed';
      readonly properties: AnalyticsPayloads['submission_publish_failed'] & {
        readonly failure_code: SubmissionFailureCode;
      };
      /** `C-089` requires a correlation identifier on a failure event. */
      readonly correlationId: string;
    }
);

/** Emits one product event (`C-089`). A rejection never fails the write that produced it. */
export interface SubmissionAnalyticsPort {
  /** @throws when the analytics store did not take the event. */
  emit(event: SubmissionAnalyticsEvent): Promise<void>;
}

/** The port bundle every submission use case receives. */
export interface SubmissionPorts {
  readonly members: SubmissionMemberPort;
  readonly drafts: SubmissionDraftPort;
  readonly submissions: SubmissionPort;
  readonly records: SubmissionRecordPort;
  readonly search: SubmissionSearchPort;
  readonly legalHolds: SubmissionLegalHoldPort;
  /**
   * The draft's attachments at publication (`C-014`, `FEAT-015`, `C-058`).
   *
   * Absent, publication has no media to gate and adopts nothing; supplied, the attachment gate always
   * runs and a draft's media is adopted in the publication's transaction.
   */
  readonly attachments?: SubmissionAttachmentPort;
  readonly commitments: SubmissionCommitmentPort;
  readonly idempotency: SubmissionIdempotencyPort;
  readonly rateLimits: SubmissionRateLimitPort;
  readonly queuedWrites: SubmissionQueuedWritePort;
  /**
   * The read cache a publication or a withdrawal clears (`C-075`).
   *
   * Optional because the public record's read bundle composes every write port as a refusal and needs
   * no invalidator; the deployable's write paths supply the one instance the platform builds. Absent,
   * a write behaves as a cache that cannot answer: it proceeds and clears nothing.
   */
  readonly cache?: CacheInvalidationPort;
  readonly audit: AuditAppendPort;
  readonly analytics: SubmissionAnalyticsPort;
  readonly clock: ClockPort;
  readonly identifiers: IdentifierPort;
}

/** A field-level refusal token a use case can re-expose without importing the entities module. */
export type SubmissionReadingReason = SubmissionFieldReason;

/** One similarity answer, as `C-072` `findSimilar` returns it. */
export interface SimilarSubmissionResult {
  readonly candidates: readonly SimilarSubmissionCandidate[];
}
