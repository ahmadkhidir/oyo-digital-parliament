/**
 * The public record's read cache (`C-075`, `C-086`; `NFR-001`, `NFR-003`).
 *
 * This is the seam between the reporting use cases, which say *what* they want cached, and
 * `@odp/platform`, which owns the key scheme, the generation a publication bumps and the one expiry
 * each family carries. Nothing here composes a key: `reportingReadKey` does, so the read path and the
 * writes that invalidate it cannot drift apart.
 *
 * Two properties are load-bearing:
 *
 * - **The copy is the read, not the page.** The value cached is what the use case read — its rows,
 *   its totals and the as-at instant they were counted at — so the same copy serves both launch
 *   locales and a cached figure always states the moment it is true at rather than implying it is
 *   current.
 * - **A deeper page is not a hot read.** A cursor-addressed page names one row, so `reportingReadKey`
 *   refuses it and it is read from the authority; only the page a reader opens is cached.
 *
 * The cache never fails a read. An unreachable Redis, an evicted entry or a variant the scheme
 * refuses all end at the authority read the caller supplied (`packages/platform`'s read-through).
 *
 * @module lib/cache/reporting-read-cache
 */
import type { ReportingCacheRequest, ReportingReadCachePort } from '@odp/domain';
import {
  createReadThroughCache,
  reportingReadKey,
  type Platform,
  type PlatformConfig,
  type ReadThroughCache,
} from '@odp/platform';
import type { CacheFamily } from '@odp/domain';

/** The configured expiry per family, as `PlatformConfig` carries it. */
type CacheTtlConfig = PlatformConfig['cache'];

/**
 * `C-009`: the fixed variant the ward reference a filter offers is cached under. It carries no filter
 * of its own, so the token never varies.
 */
const WARD_CHOICES_VARIANT = 'ward-choices';

/** The expiry one family carries, from the configuration rather than a literal in this area. */
function ttlSecondsFor(family: CacheFamily, cache: CacheTtlConfig): number {
  switch (family) {
    case 'public_page':
      return cache.publicPageSeconds;
    case 'ward_report':
      return cache.wardReportSeconds;
    case 'commitment_register':
      return cache.commitmentRegisterSeconds;
    case 'public_ledger':
      return cache.publicLedgerSeconds;
    case 'search_results':
      return cache.searchSeconds;
  }
}

/** Everything this process reads through the cache. */
export interface RecordReadCache {
  /** The reporting reads' cache port (`C-024`, `C-025`; `C-075`). */
  readonly reporting: ReportingReadCachePort;
  /**
   * The ward reference a register or ledger filter offers (`C-009`), cached as one whole-family copy.
   *
   * The reference is seeded reference data, so it has no write of its own to invalidate it; the
   * configured public-page expiry bounds it instead, which is why the family is `public_page` rather
   * than a second family the specification does not declare.
   */
  wardChoices<T>(load: () => Promise<T>): Promise<T>;
}

/** The store and the configuration one cache bundle reads through. */
function createRecordReadCache(
  cache: ReadThroughCache,
  ttl: CacheTtlConfig,
): RecordReadCache {
  return {
    reporting: {
      async read<T>(request: ReportingCacheRequest<T>): Promise<T> {
        const key = reportingReadKey(request.read);
        if (key === null) return request.load();
        return cache.read({
          family: key.family,
          variant: key.variant,
          ttlSeconds: ttlSecondsFor(key.family, ttl),
          load: request.load,
        });
      },
    },

    wardChoices<T>(load: () => Promise<T>): Promise<T> {
      return cache.read({
        family: 'public_page',
        variant: WARD_CHOICES_VARIANT,
        ttlSeconds: ttl.publicPageSeconds,
        load,
      });
    },
  };
}

/** One bundle per platform bundle, so one process holds one set of fills and one store. */
const bundles = new WeakMap<Platform, RecordReadCache>();

/**
 * The cache this process reads the record through.
 *
 * @param platform - The process-wide platform bundle; the cache store and the configured expiries
 *   come from it, so an area reads neither `process.env` nor a literal lifetime.
 */
export function recordReadCacheFor(platform: Platform): RecordReadCache {
  const existing = bundles.get(platform);
  if (existing !== undefined) return existing;
  const created = createRecordReadCache(
    createReadThroughCache(platform.cache),
    platform.config.cache,
  );
  bundles.set(platform, created);
  return created;
}
