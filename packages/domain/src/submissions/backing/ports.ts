/**
 * The effects the backing use cases cannot perform themselves (`C-017`, `C-018`, `C-085`).
 *
 * One port per aggregate the use cases read or write: the member's ward and identity state, the
 * submission being backed, and the backing rows themselves. The limiter, idempotency store, durable
 * queue, audit append, analytics emitter, clock and identifier generator are the submission module's
 * own ports, reused rather than restated, because a backing write obeys the same `C-001` and `C-089`
 * conventions as a publication.
 *
 * The ports are declared beside the rules they serve, as the rest of the package does. They are
 * structural, so a `packages/db` adapter satisfies them without importing this file.
 */
import type { AnalyticsPayloads } from '../../analytics/events.ts';
import type { AuditAppendPort } from '../../audit/index.ts';
import type { ClockPort } from '../../ports/clock.ts';
import type { IdentifierPort } from '../../ports/identifiers.ts';
import type {
  SubmissionIdempotencyPort,
  SubmissionQueuedWritePort,
  SubmissionRateLimitPort,
} from '../ports.ts';
import type {
  Backing,
  BackingDayActivity,
  BackingMemberView,
  BackingSubmissionView,
  BackingTally,
  NewBacking,
} from './entities.ts';

/** Reads the caller's ward and identity state, and when the account was created (`C-017`, `C-085`). */
export interface BackingMemberPort {
  /** `null` when no such member exists. */
  get(memberId: string): Promise<BackingMemberView | null>;
}

/** Reads the submission a backing is recorded against. */
export interface BackingSubmissionPort {
  /** Reads by public reference; `null` when no such submission exists. */
  findByReference(reference: string): Promise<BackingSubmissionView | null>;
}

/** The window an anomaly read covers (`C-085`). */
export interface BackingActivityQuery {
  readonly submissionId: string;
  /** The start of the trailing day. */
  readonly from: string;
  /** The instant the read was taken. */
  readonly to: string;
  /** Accounts created on or after this instant are counted as "created in the last seven days". */
  readonly newAccountSince: string;
}

/** The backing rows themselves (`schema.md` Backing). */
export interface BackingPort {
  /**
   * Writes one active backing.
   *
   * @returns `null` when the member already holds an active backing for the submission, which the
   *   database's partial unique index decides, so two simultaneous writes cannot both succeed
   *   (`C-017` `CONFLICT_DUPLICATE_BACKING`).
   */
  create(input: NewBacking): Promise<Backing | null>;

  /** Reads one backing by identifier, whatever its state. */
  findById(backingId: string): Promise<Backing | null>;

  /**
   * Reads the member's most recent backing for a submission, whatever its state.
   *
   * Withdrawal never deletes a row and a member may back again after withdrawing, so the newest row is
   * the one the member's own action addresses (`C-018`).
   */
  findLatestForMember(input: {
    readonly submissionId: string;
    readonly memberId: string;
  }): Promise<Backing | null>;

  /**
   * Sets one active backing to `withdrawn`.
   *
   * @returns The withdrawn row, or `null` when it was not active any more, which the use case reports
   *   as a conflict rather than overwriting (`C-018`).
   */
  markWithdrawn(backingId: string): Promise<Backing | null>;

  /**
   * Sets one active backing to `voided` after anomaly review (`C-085`).
   *
   * @returns The voided row, or `null` when it was not active any more.
   */
  markVoided(backingId: string): Promise<Backing | null>;

  /** The active count, its Checked share and the ward spread (`C-017` `counts`, `FEAT-005`). */
  tally(submissionId: string): Promise<BackingTally>;

  /** The activity inside the anomaly window, for the concentration rule (`C-085`). */
  readDayActivity(input: BackingActivityQuery): Promise<BackingDayActivity>;
}

/** One backing event the module emits, named and shaped as `analytics.md` declares (`C-089`). */
export type BackingAnalyticsEvent = {
  /** The member the backing belongs to; the emitter replaces it with the pseudonymous token. */
  readonly subject: { readonly kind: 'member'; readonly memberId: string };
  readonly locale?: 'en-NG' | 'yo-NG';
} & (
  | {
      readonly name: 'backing_recorded';
      readonly properties: AnalyticsPayloads['backing_recorded'];
    }
  | {
      readonly name: 'backing_withdrawn';
      readonly properties: AnalyticsPayloads['backing_withdrawn'];
    }
  | {
      readonly name: 'backing_voided';
      readonly properties: AnalyticsPayloads['backing_voided'];
    }
);

/** Emits one product event (`C-089`). A rejection never fails the write that produced it. */
export interface BackingAnalyticsPort {
  /** @throws when the analytics store did not take the event. */
  emit(event: BackingAnalyticsEvent): Promise<void>;
}

/** The port bundle every backing use case receives. */
export interface BackingPorts {
  readonly members: BackingMemberPort;
  readonly submissions: BackingSubmissionPort;
  readonly backings: BackingPort;
  readonly idempotency: SubmissionIdempotencyPort;
  readonly rateLimits: SubmissionRateLimitPort;
  readonly queuedWrites: SubmissionQueuedWritePort;
  readonly audit: AuditAppendPort;
  readonly analytics: BackingAnalyticsPort;
  readonly clock: ClockPort;
  readonly identifiers: IdentifierPort;
}
