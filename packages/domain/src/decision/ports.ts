/**
 * The effects the decision use cases cannot perform themselves (`C-040` to `C-045`, `C-074`).
 *
 * One port per aggregate the use cases read or write: the case being answered, the reservation, the
 * decision and its revisions, the commitment a commit creates, the queue and answer-rate read, the
 * durable idempotency store and the queue that carries the author's notice. The audit append, the
 * analytics emitter, the cache invalidator, the clock and the identifier generator arrive in the same
 * bundle so a use case never reaches for an ambient dependency.
 *
 * The ports are declared here, beside the rules, for the reason the submission module declares its
 * own: the module compiles on its own, and a `packages/db` adapter satisfies them structurally
 * without importing this file.
 */
import type { AnalyticsPayloads } from '../analytics/events.ts';
import type { AuditAppendPort } from '../audit/index.ts';
import type { OutboundQueuePort } from '../notifications/index.ts';
import type { CacheInvalidationPort } from '../ports/cache.ts';
import type { ClockPort } from '../ports/clock.ts';
import type { IdentifierPort } from '../ports/identifiers.ts';
import type {
  Commitment,
  Decision,
  DecisionCase,
  DecisionDraft,
  DecisionDraftHolder,
  DecisionQueuePage,
  DecisionQueueState,
  OverdueSubmission,
} from './entities.ts';

/** The case a decision answers, read by public reference or by submission identifier. */
export interface DecisionCasePort {
  findByReference(reference: string): Promise<DecisionCase | null>;
  findCaseById(submissionId: string): Promise<DecisionCase | null>;
}

/** The draft that is saved, with the reservation the use case computed. */
export interface DecisionDraftSave {
  readonly draft: DecisionDraft;
  readonly at: string;
}

/**
 * The outcome of saving a reservation, decided in one conditional write.
 *
 * `held` names the colleague whose live reservation blocks the caller; the use case turns it into
 * `C-041`'s `CONFLICT_RESERVED`. A repository must make the read and the write one atomic step, or
 * two staff could both hold the same case.
 */
export type DecisionDraftSaveOutcome =
  | { readonly kind: 'saved'; readonly draft: DecisionDraft }
  | { readonly kind: 'held'; readonly holder: DecisionDraftHolder };

/** The reservation, as `C-041`, `C-042` and `C-040` read and write it. */
export interface DecisionDraftPort {
  findDraftById(draftId: string): Promise<DecisionDraft | null>;

  /** The live reservation for a submission at an instant, if any (`C-040`, `C-041`). */
  findLiveForSubmission(input: {
    readonly submissionId: string;
    readonly at: string;
  }): Promise<DecisionDraftHolder | null>;

  /** The caller's own live draft for a submission, if any (`C-041`). */
  findLiveForStaff(input: {
    readonly submissionId: string;
    readonly staffId: string;
    readonly at: string;
  }): Promise<DecisionDraft | null>;

  /**
   * Creates or extends the caller's reservation for twenty-four hours.
   *
   * @returns `held` when a colleague's reservation is still live, rather than creating a second one.
   */
  save(input: DecisionDraftSave): Promise<DecisionDraftSaveOutcome>;

  /**
   * Discards one draft row, releasing the reservation (`C-042`).
   *
   * The draft is private working state, not the record: `C-042` says the draft text is discarded, so
   * removing the row is the contract's own instruction. Nothing published is touched.
   *
   * @returns `false` when the row was no longer there.
   */
  discard(draftId: string): Promise<boolean>;

  /** Discards every draft held for a submission once a decision is published (`C-043`). */
  discardForSubmission(submissionId: string): Promise<void>;
}

/** What a publication writes, as one unit of work (`C-043`). */
export interface PublishDecisionRecord {
  readonly decision: Decision;
  /** The commitment a commit creates; `null` for a decline or a refer. */
  readonly commitment: Commitment | null;
  /** The instant the submission becomes `decided`. */
  readonly decidedAt: string;
  /** The draft consumed by this publication, when one was named. */
  readonly discardDraftId?: string;
}

/** What a revision writes, as one unit of work (`C-044`). */
export interface ReviseDecisionRecord {
  readonly decision: Decision;
  /**
   * The commitment after the revision.
   *
   * A revised commit updates the existing row rather than creating a second one, so the repository
   * upserts on `submission_id` and keeps the status history the register already carries. `null` when
   * the revision is a decline or a refer, which leaves any existing commitment in place untouched.
   */
  readonly commitment: Commitment | null;
  /** The instant the existing commitment is touched, when the revision changed it. */
  readonly at: string;
}

/** The outcome of a publication or revision (`C-043`, `C-044`). */
export type DecisionWriteOutcome =
  | {
      readonly kind: 'published';
      readonly decision: Decision;
      readonly commitment: Commitment | null;
    }
  /** A live decision already answers the submission (`C-043` `CONFLICT_ALREADY_DECIDED`). */
  | { readonly kind: 'live_exists'; readonly decision: Decision }
  /** The named supersession is no longer the tip (`C-044` `STALE_SUPERSESSION`). */
  | { readonly kind: 'stale' };

/** The decision rows the boundary reads and writes. */
export interface DecisionPort {
  /** The live decision: the row no other row names as superseded (`ADR-002`). */
  findLive(submissionId: string): Promise<Decision | null>;

  /** The live decision for a submission, by the identifier `C-044` supersedes. */
  findVersion(decisionId: string): Promise<Decision | null>;

  /** All versions for one submission, newest first. */
  listVersions(submissionId: string): Promise<readonly Decision[]>;

  /** Inserts the first decision and its commitment, and marks the submission decided. */
  publish(input: PublishDecisionRecord): Promise<DecisionWriteOutcome>;

  /** Inserts the next version, superseding the live one, and updates an existing commitment. */
  revise(input: ReviseDecisionRecord): Promise<DecisionWriteOutcome>;
}

/** The commitment a decision created, as the revision reads it (`C-044`). */
export interface DecisionCommitmentPort {
  findForSubmission(submissionId: string): Promise<Commitment | null>;
}

/** The queue and answer-rate read (`C-040`, `C-074`). */
export interface DecisionQueuePort {
  readQueue(query: {
    readonly state: DecisionQueueState;
    readonly wardId?: string;
    readonly localGovernmentArea?: string;
    readonly cursor?: string;
    readonly limit: number;
    readonly at: string;
  }): Promise<DecisionQueuePage>;

  readAnswerRate(input: {
    readonly periodStart: string;
    readonly periodEnd: string;
    readonly at: string;
  }): Promise<{
    readonly answeredWithin21Days: number;
    readonly eligible: number;
    readonly excludedOutOfArea: number;
    readonly excludedWithdrawnBeforeDecision: number;
    readonly withheldInDenominator: number;
  }>;

  listOverdue(input: {
    readonly at: string;
    readonly limit: number;
  }): Promise<readonly OverdueSubmission[]>;
}

/** One previously answered request (`C-001` idempotency). */
export interface RecordedDecisionAnswer {
  readonly fingerprint: string;
  readonly result: unknown;
}

/** The durable idempotency store, as this module uses it (`C-001`, ADR-002). */
export interface DecisionIdempotencyPort {
  read(key: string): Promise<RecordedDecisionAnswer | null>;
  /** Stores the answer, stamped with the caller's clock so the 24-hour window is the record's own. */
  record(key: string, answer: RecordedDecisionAnswer, at: string): Promise<void>;
}

/** One decision event the module emits, named and shaped as `analytics.md` declares. */
export type DecisionAnalyticsEvent = {
  readonly subject: { readonly kind: 'staff'; readonly staffId: string };
} & (
  | {
      readonly name: 'decision_published';
      readonly properties: AnalyticsPayloads['decision_published'];
    }
  | {
      readonly name: 'decision_draft_saved';
      readonly properties: AnalyticsPayloads['decision_draft_saved'];
    }
);

/** Emits one product event (`C-089`). A rejection never fails the write that produced it. */
export interface DecisionAnalyticsPort {
  /** @throws when the analytics store did not take the event. */
  emit(event: DecisionAnalyticsEvent): Promise<void>;
}

/** The port bundle every decision use case receives. */
export interface DecisionPorts {
  readonly cases: DecisionCasePort;
  readonly drafts: DecisionDraftPort;
  readonly decisions: DecisionPort;
  readonly commitments: DecisionCommitmentPort;
  readonly queue: DecisionQueuePort;
  readonly idempotency: DecisionIdempotencyPort;
  /** The queue the author's `decision_published` notice is written to (`C-043`, `C-076`). */
  readonly notices: OutboundQueuePort;
  readonly cache: CacheInvalidationPort;
  readonly audit: AuditAppendPort;
  readonly analytics: DecisionAnalyticsPort;
  readonly clock: ClockPort;
  readonly identifiers: IdentifierPort;
}
