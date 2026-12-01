/**
 * The effects the reporting use cases cannot perform themselves (`C-024`, `C-025`, `C-038`).
 *
 * Three read models and one existence check, declared beside the rules so the module compiles on its
 * own and `packages/db` satisfies them structurally. A reporting read never writes: there is no
 * repository for a figure, only for the rows a figure is counted from.
 */
import type { ClockPort } from '../ports/clock.ts';
import type {
  CommitmentRegisterRow,
  DecisionCommitmentStatus,
  DecisionPillar,
  ReportingWard,
} from './entities.ts';

/** The `C-024` query after the use case has validated it. */
export interface CommitmentRegisterQuery {
  readonly wardId?: string;
  readonly localGovernmentArea?: string;
  readonly pillar?: DecisionPillar;
  readonly status?: DecisionCommitmentStatus;
  readonly cursor?: string;
  readonly limit: number;
  /** The instant the totals are true at, supplied by the caller's clock. */
  readonly at: string;
}

/** The `C-024` answer before the use case stamps `asAt`. */
export interface CommitmentRegisterRead {
  readonly totals: {
    readonly committed: number;
    readonly delivered: number;
    readonly slipped: number;
    readonly dropped: number;
  };
  /** The number of commitments matching the filters, not the number on this page. */
  readonly resultCount: number;
  readonly commitments: readonly CommitmentRegisterRow[];
  readonly nextCursor: string | null;
  readonly hasMore: boolean;
}

/** One ledger row's facts, before the use case derives its label (`C-025`). */
export interface LedgerRow {
  readonly reference: string;
  readonly ward: ReportingWard | null;
  readonly submittedAt: string;
  readonly status: 'awaiting_decision' | 'decided' | 'withdrawn' | 'withheld' | 'out_of_area';
  /** True when any decision version on this submission is a decline. */
  readonly hasDeclineDecision: boolean;
  readonly liveDecision: {
    readonly type: 'commit' | 'decline' | 'refer';
    readonly reason: string;
    readonly signatoryDisplayName: string;
    readonly publishedAt: string;
  } | null;
  /** The public note of the latest legal review, when that review withheld or took the item down. */
  readonly legalNote: string | null;
}

/** The `C-025` query after the use case has validated it. */
export interface PublicLedgerQuery {
  readonly wardId?: string;
  readonly cursor?: string;
  readonly limit: number;
  /** The instant the twenty-one-day rule is applied at, supplied by the caller's clock. */
  readonly at: string;
}

/** The `C-025` answer before the use case derives labels and stamps `asAt`. */
export interface PublicLedgerRead {
  readonly totals: {
    readonly declined: number;
    readonly unanswered: number;
    readonly withheld: number;
  };
  readonly entries: readonly LedgerRow[];
  readonly nextCursor: string | null;
  readonly hasMore: boolean;
}

/** The `C-038` query after the use case has validated it. */
export interface SearchQuery {
  readonly q: string;
  readonly wardId?: string;
  readonly pillar?: DecisionPillar;
  readonly cursor?: string;
  readonly limit: number;
}

/** One projection row the search returns (`C-038`). */
export interface SearchRow {
  readonly reference: string;
  /** The published body, from which the use case derives the title. */
  readonly body: string;
  readonly snippet: string;
  readonly pillar: DecisionPillar;
  readonly wardId?: string;
  readonly status: 'awaiting_decision' | 'decided' | 'withdrawn' | 'withheld' | 'out_of_area';
  readonly rank: number;
}

/** The `C-038` answer, before the use case derives titles and the fallback path. */
export interface SearchRead {
  readonly results: readonly SearchRow[];
  readonly resultCount: number;
  readonly nextCursor: string | null;
  readonly hasMore: boolean;
}

/** Whether a ward the caller filtered on exists (`C-024` `NOT_FOUND`). */
export interface ReportingWardPort {
  exists(wardId: string): Promise<boolean>;
}

/** The commitment register read (`C-024`). */
export interface CommitmentRegisterPort {
  readCommitmentRegister(query: CommitmentRegisterQuery): Promise<CommitmentRegisterRead>;
}

/** The public ledger read (`C-025`). */
export interface PublicLedgerPort {
  readPublicLedger(query: PublicLedgerQuery): Promise<PublicLedgerRead>;
}

/** The full-text search read (`C-038`). */
export interface ReportingSearchPort {
  search(query: SearchQuery): Promise<SearchRead>;
}

/**
 * One reporting read the cache may hold (`C-075`, `C-086`; `NFR-001`, `NFR-003`).
 *
 * The use case that performs the read names it here with the filters it was asked for. The family,
 * the key scheme and its generation live in `packages/platform`'s `keys.ts`, so this module states
 * *what* was read and the adapter decides *where* it is stored and when it stops being served.
 */
export type ReportingCacheRead =
  | { readonly kind: 'commitment_register'; readonly query: CommitmentRegisterQuery }
  | { readonly kind: 'public_ledger'; readonly query: PublicLedgerQuery };

/**
 * One cached reporting read.
 *
 * `load` is the authoritative read: it runs on a miss, on an eviction and whenever the cache cannot
 * answer, so the copy in Redis is never the only copy of a published fact.
 */
export interface ReportingCacheRequest<T> {
  /** The read that produced the value, with the filters it was asked for. */
  readonly read: ReportingCacheRead;
  /** Reads the authority. Runs on a miss and on a cache that cannot answer. */
  readonly load: () => Promise<T>;
}

/**
 * The read cache in front of the public pages (`C-075`, `C-086`).
 *
 * A cached copy is never the record: a miss, an eviction or an unreachable Redis falls back to
 * `load`. The value a use case caches carries the instant it was read at, so a figure that outlives
 * its source is rendered with its own as-at date and never as current (`C-024`, `C-025`).
 *
 * A publication, a revision and a commitment change bump the generation of the family they affect,
 * which makes every older copy unreachable in one write; the expiry bounds anything that changes
 * without a declared family (`packages/platform`'s `invalidate.ts`, `keys.ts`).
 */
export interface ReportingReadCachePort {
  read<T>(request: ReportingCacheRequest<T>): Promise<T>;
}

/** The port bundle every reporting use case receives. */
export interface ReportingPorts {
  readonly registers: CommitmentRegisterPort;
  readonly ledger: PublicLedgerPort;
  readonly search: ReportingSearchPort;
  readonly wards: ReportingWardPort;
  readonly clock: ClockPort;
  /**
   * The read cache the deployable supplies (`C-075`). Omitted, every read goes to the repository:
   * correct, and uncached. The pre-warm job (`C-086`) fills it by calling the same reads.
   */
  readonly cache?: ReportingReadCachePort;
}
