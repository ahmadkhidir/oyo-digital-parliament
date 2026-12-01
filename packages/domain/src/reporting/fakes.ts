/**
 * In-memory ports for the reporting tests. Test-only: nothing here is exported from the module barrel.
 *
 * The fakes answer fixed pages and record the query they were asked, so a use-case test proves the
 * validation, the label derivation and the failure path it names without a database. `packages/db`
 * proves the SQL side separately.
 */
import type { ClockPort } from '../ports/clock.ts';
import type {
  CommitmentRegisterQuery,
  CommitmentRegisterRead,
  PublicLedgerQuery,
  PublicLedgerRead,
  ReportingCacheRead,
  ReportingCacheRequest,
  ReportingReadCachePort,
  ReportingPorts,
  SearchQuery,
  SearchRead,
} from './ports.ts';

/** The fixed instant every fake answers with (`C-001` form). */
export const FAKE_NOW = '2026-11-25T10:00:00Z';

/** What a test passes in. */
export interface ReportingHarnessOptions {
  readonly register?: Partial<CommitmentRegisterRead>;
  readonly ledger?: Partial<PublicLedgerRead>;
  readonly search?: Partial<SearchRead>;
  /** The wards `NOT_FOUND` must not fire for. */
  readonly knownWards?: readonly string[];
  /** Makes the register store refuse, for `C-024`'s `SERVICE_DEGRADED`. */
  readonly registerUnavailable?: boolean;
  /** Makes the ledger store refuse, for `C-025`'s `SERVICE_DEGRADED`. */
  readonly ledgerUnavailable?: boolean;
  /** Makes the search index refuse, for `C-038`'s degraded answer. */
  readonly searchUnavailable?: boolean;
  /** Makes the ward lookup refuse. */
  readonly wardsUnavailable?: boolean;
  /** Moves the clock, for the `asAt` and overdue cases. */
  readonly now?: string;
  /** The read cache, when the test proves a copy was served (`C-075`). */
  readonly cache?: ReportingReadCachePort;
}

/** The ports and the queries a test may inspect afterwards. */
export interface ReportingHarness {
  readonly ports: ReportingPorts;
  readonly registerQueries: CommitmentRegisterQuery[];
  readonly ledgerQueries: PublicLedgerQuery[];
  readonly searchQueries: SearchQuery[];
}

/** Builds the fake ports. */
export function createReportingHarness(options: ReportingHarnessOptions = {}): ReportingHarness {
  const registerQueries: CommitmentRegisterQuery[] = [];
  const ledgerQueries: PublicLedgerQuery[] = [];
  const searchQueries: SearchQuery[] = [];
  const knownWards = new Set(options.knownWards ?? []);

  const clock: ClockPort = {
    now: () => new Date(options.now ?? FAKE_NOW),
  };

  const ports: ReportingPorts = {
    clock,
    ...(options.cache === undefined ? {} : { cache: options.cache }),
    wards: {
      async exists(wardId) {
        if (options.wardsUnavailable === true) throw new Error('ward store unavailable');
        return knownWards.has(wardId);
      },
    },
    registers: {
      async readCommitmentRegister(query) {
        registerQueries.push(query);
        if (options.registerUnavailable === true) throw new Error('register unavailable');
        return {
          totals: {
            committed: 0,
            delivered: 0,
            slipped: 0,
            dropped: 0,
            ...options.register?.totals,
          },
          resultCount: options.register?.resultCount ?? 0,
          commitments: options.register?.commitments ?? [],
          nextCursor: options.register?.nextCursor ?? null,
          hasMore: options.register?.hasMore ?? false,
        };
      },
    },
    ledger: {
      async readPublicLedger(query) {
        ledgerQueries.push(query);
        if (options.ledgerUnavailable === true) throw new Error('ledger unavailable');
        return {
          totals: { declined: 0, unanswered: 0, withheld: 0, ...options.ledger?.totals },
          entries: options.ledger?.entries ?? [],
          nextCursor: options.ledger?.nextCursor ?? null,
          hasMore: options.ledger?.hasMore ?? false,
        };
      },
    },
    search: {
      async search(query) {
        searchQueries.push(query);
        if (options.searchUnavailable === true) throw new Error('search index unavailable');
        return {
          results: options.search?.results ?? [],
          resultCount: options.search?.resultCount ?? 0,
          nextCursor: options.search?.nextCursor ?? null,
          hasMore: options.search?.hasMore ?? false,
        };
      },
    },
  };

  return { ports, registerQueries, ledgerQueries, searchQueries };
}

/**
 * What one cached reporting read is looked up by.
 *
 * Deliberately mirrors the real scheme: the filters are the key, and the instant the read happened
 * at is not — that instant is stamped into the value, so a copy served later still states when its
 * figures were true.
 */
function cacheKeyOf(read: ReportingCacheRead): string {
  const query = read.query;
  const rest =
    read.kind === 'commitment_register'
      ? [read.query.pillar ?? '', read.query.status ?? '', read.query.localGovernmentArea ?? '']
      : [];
  return [
    read.kind,
    query.wardId ?? '',
    query.cursor ?? '',
    String(query.limit),
    ...rest,
  ].join('|');
}

/** The read cache a test proves a hit on. */
export interface FakeReportingCache extends ReportingReadCachePort {
  /** The reads that reached the authority, in the order they were asked for. */
  readonly misses: ReportingCacheRead[];
}

/** A cache that keeps what it was given and counts the reads that missed. */
export function createFakeReportingCache(): FakeReportingCache {
  const entries = new Map<string, unknown>();
  const misses: ReportingCacheRead[] = [];

  return {
    misses,
    async read<T>(request: ReportingCacheRequest<T>): Promise<T> {
      const key = cacheKeyOf(request.read);
      if (entries.has(key)) return entries.get(key) as T;
      misses.push(request.read);
      const value = await request.load();
      entries.set(key, value);
      return value;
    },
  };
}
