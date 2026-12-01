/**
 * Reading through the cache (`NFR-001`, `NFR-003`, `C-075`, `C-086`).
 *
 * The public record is read far more often than it is written, and the two reads a resident lands on
 * — the record home and the ledger — are the ones the NFR budgets hold to 60 and 30 concurrent
 * readers. This adapter is the copy those reads are served from.
 *
 * Its whole job is to answer one of two ways and never a third:
 *
 * - **a copy**, when the family's current generation holds one. The copy is the value the read
 *   produced, unchanged, so the as-at instant inside it travels with it and a figure that outlives
 *   its source is rendered with its own date rather than as current;
 * - **the authority**, when anything about the cache cannot answer — no entry, an expired entry, a
 *   generation the store refuses, a Redis that is down, a variant outside the scheme. `C-075` is
 *   explicit that the copy is never the record, so every one of those paths ends at the caller's own
 *   read rather than at an empty result or a permanent stale page.
 *
 * Two properties make it safe to put in front of a public page:
 *
 * - **Generation, not pattern.** The key embeds the family's generation (`keys.ts`), so a
 *   publication, a decision and a commitment change make every superseded copy unreachable in one
 *   write. Nothing is scanned, and a copy is never served across a publication.
 * - **One fill per key.** Concurrent readers that miss together wait on a single authoritative read
 *   instead of stampeding PostgreSQL, which is what a cold page at 60 readers would otherwise do.
 *
 * It carries no business rule: it does not decide what a page means, when a figure is stale or which
 * read is hot. Those are the reporting use cases' and `keys.ts`'s decisions.
 *
 * @module adapters/cache/redis/read-through
 */
import type { CacheFamily } from '../../../../../domain/src/ports/cache.ts';
import type { CacheStore } from '../../../ports/cache-store.ts';
import { currentGeneration } from './invalidate.ts';
import { RECORD_SCOPE, cacheKey } from './keys.ts';

/** One read to serve from the cache, with the loader that fills it. */
export interface ReadThroughRequest<T> {
  /** The read family, which owns the generation that invalidates this copy. */
  readonly family: CacheFamily;
  /** The fixed-vocabulary variant within the family (`keys.ts` builds these). */
  readonly variant: string;
  /** The copy's lifetime in whole seconds, from the configured expiry for the family. */
  readonly ttlSeconds: number;
  /** The authoritative read. Runs on a miss, and whenever the cache cannot answer. */
  readonly load: () => Promise<T>;
}

/** The cache the read path serves from. */
export interface ReadThroughCache {
  /** @returns The cached copy, or what `load` answered when there is none to serve. */
  read<T>(request: ReadThroughRequest<T>): Promise<T>;
}

/** What one cached copy is stored as, so a copy can be told from a value that failed to decode. */
interface Envelope<T> {
  readonly v: T;
}

/** Require a positive whole second: an entry without an expiry is a defect, not a long life. */
function requireTtl(ttlSeconds: number): number {
  if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds < 1) {
    throw new TypeError('a cached read needs a positive whole-second lifetime');
  }
  return ttlSeconds;
}

/** The cached copy, or `undefined` when the entry cannot be read back as one. */
function decode<T>(raw: string): T | undefined {
  try {
    const parsed = JSON.parse(raw) as Envelope<T> | null;
    return parsed === null ? undefined : parsed.v;
  } catch {
    // A truncated or foreign entry is a cold copy: the authority read rebuilds it.
    return undefined;
  }
}

/**
 * Create the read-through cache over a store.
 *
 * @param store - The cache store. Every entry it receives has an explicit expiry.
 */
export function createReadThroughCache(store: CacheStore): ReadThroughCache {
  /** The fills in flight, so concurrent readers of one cold key share one authoritative read. */
  const fills = new Map<string, Promise<unknown>>();

  /** The key one copy lives under, or `null` when the cache cannot name it. */
  const keyFor = async (family: CacheFamily, variant: string): Promise<string | null> => {
    try {
      const generation = await currentGeneration(store, family, RECORD_SCOPE);
      return cacheKey({ family, scope: RECORD_SCOPE, generation, variant });
    } catch {
      // An unreachable store, or a variant outside the fixed vocabulary: read the authority.
      return null;
    }
  };

  const fill = async <T>(key: string, request: ReadThroughRequest<T>): Promise<T> => {
    const existing = fills.get(key);
    if (existing !== undefined) return existing as Promise<T>;

    const task = (async (): Promise<T> => {
      const value = await request.load();
      try {
        await store.set(key, JSON.stringify({ v: value } satisfies Envelope<T>), requireTtl(request.ttlSeconds));
      } catch {
        // The value is correct and the copy is cold: a store that refuses a write never fails the read.
      }
      return value;
    })();

    fills.set(key, task);
    try {
      return await task;
    } finally {
      fills.delete(key);
    }
  };

  return {
    async read<T>(request: ReadThroughRequest<T>): Promise<T> {
      const key = await keyFor(request.family, request.variant);
      if (key === null) return request.load();

      let raw: string | null;
      try {
        raw = await store.get(key);
      } catch {
        return request.load();
      }

      if (raw !== null) {
        const copy = decode<T>(raw);
        if (copy !== undefined) return copy;
      }

      return fill(key, request);
    },
  };
}
