/**
 * The effects the commitment use cases cannot perform themselves (`C-045`, `C-074`).
 *
 * The commitment write, the live decision it belongs to, the case it answers, the durable idempotency
 * store, the cache invalidator, the audit append, the analytics emitter, the clock and the identifier
 * generator. Declared beside the rules so the module compiles on its own and `packages/db`
 * satisfies them structurally.
 */
import type { AnalyticsPayloads } from '../analytics/events.ts';
import type { AuditAppendPort } from '../audit/index.ts';
import type { CacheInvalidationPort } from '../ports/cache.ts';
import type { ClockPort } from '../ports/clock.ts';
import type { IdentifierPort } from '../ports/identifiers.ts';
import type {
  Commitment,
  CommitmentCase,
  CommitmentDecision,
  CommitmentStatus,
  CommitmentStatusChange,
} from './entities.ts';

/** What a status change writes (`C-045`). */
export interface CommitmentStatusChangeWrite {
  /** The `csc_` identifier the use case minted (`C-001`). */
  readonly changeId: string;
  readonly commitmentId: string;
  /** The status the caller saw; the write only applies if the row still holds it. */
  readonly fromStatus: CommitmentStatus;
  readonly toStatus: CommitmentStatus;
  readonly reason: string;
  readonly changedById: string;
  readonly changedAt: string;
}

/** The outcome of one conditional status change. */
export type CommitmentStatusChangeOutcome =
  | {
      readonly kind: 'changed';
      readonly commitment: Commitment;
      readonly statusChange: CommitmentStatusChange;
    }
  /** The row moved between the read and the write; the caller re-reads and tries again. */
  | { readonly kind: 'moved'; readonly commitment: Commitment }
  | { readonly kind: 'missing' };

/** The commitment aggregate, as this module reads and writes it. */
export interface CommitmentPort {
  findById(commitmentId: string): Promise<Commitment | null>;

  findBySubmission(submissionId: string): Promise<Commitment | null>;

  /**
   * Inserts one commitment.
   *
   * @returns `null` when a commitment already exists for the decision or the submission, which the
   *   use case reports as a conflict rather than creating a second one.
   */
  create(record: Commitment): Promise<Commitment | null>;

  /** Moves one commitment and records the change in the same step. */
  changeStatus(input: CommitmentStatusChangeWrite): Promise<CommitmentStatusChangeOutcome>;
}

/** The live decision a standalone commitment is created under (`C-074`). */
export interface CommitmentDecisionPort {
  findLive(submissionId: string): Promise<CommitmentDecision | null>;
}

/** The case a standalone commitment answers (`C-074`). */
export interface CommitmentCasePort {
  findCaseById(submissionId: string): Promise<CommitmentCase | null>;
}

/** One previously answered request (`C-001` idempotency). */
export interface RecordedCommitmentAnswer {
  readonly fingerprint: string;
  readonly result: unknown;
}

/** The durable idempotency store, as this module uses it (`C-001`, ADR-002). */
export interface CommitmentIdempotencyPort {
  read(key: string): Promise<RecordedCommitmentAnswer | null>;
  record(key: string, answer: RecordedCommitmentAnswer, at: string): Promise<void>;
}

/** One commitment event the module emits (`analytics.md`, `C-089`). */
export type CommitmentAnalyticsEvent = {
  readonly name: 'commitment_status_changed';
  readonly properties: AnalyticsPayloads['commitment_status_changed'];
  readonly subject: { readonly kind: 'staff'; readonly staffId: string };
};

/** Emits one product event. A rejection never fails the write that produced it. */
export interface CommitmentAnalyticsPort {
  /** @throws when the analytics store did not take the event. */
  emit(event: CommitmentAnalyticsEvent): Promise<void>;
}

/** The port bundle every commitment use case receives. */
export interface CommitmentPorts {
  readonly commitments: CommitmentPort;
  readonly decisions: CommitmentDecisionPort;
  readonly cases: CommitmentCasePort;
  readonly idempotency: CommitmentIdempotencyPort;
  readonly cache: CacheInvalidationPort;
  readonly audit: AuditAppendPort;
  readonly analytics: CommitmentAnalyticsPort;
  readonly clock: ClockPort;
  readonly identifiers: IdentifierPort;
}
