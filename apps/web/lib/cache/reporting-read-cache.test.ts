/**
 * The public record's read cache (`C-075`, `C-086`; `NFR-001`, `NFR-003`).
 *
 * The seam's three duties: hand the reporting read to the family it belongs to with the expiry the
 * configuration states, refuse to cache a cursor-addressed page, and never fail a read because the
 * cache could not answer.
 */
import { describe, expect, it, vi } from 'vitest';
import type { Platform, PlatformConfig } from '@odp/platform';
import { createMemoryCache } from '@odp/platform/testing';
import { recordReadCacheFor } from './reporting-read-cache';

/** The cache store the platform bundle hands the record. */
type CacheStore = Platform['cache'];

/** A platform bundle with only what the read cache touches. */
function platformOver(cache: CacheStore): Platform {
  const config = {
    cache: {
      publicPageSeconds: 60,
      wardReportSeconds: 300,
      commitmentRegisterSeconds: 120,
      publicLedgerSeconds: 90,
      searchSeconds: 30,
    },
  } as unknown as PlatformConfig;
  return { cache, config } as unknown as Platform;
}

const at = '2026-11-25T10:00:00Z';

describe('recordReadCacheFor', () => {
  it('serves a second reader from the copy on the family it belongs to', async () => {
    const cache = createMemoryCache();
    const record = recordReadCacheFor(platformOver(cache));
    const load = vi.fn(async () => ({ at, total: 18 }));

    const first = await record.reporting.read({
      read: { kind: 'public_ledger', query: { limit: 20, at } },
      load,
    });
    const second = await record.reporting.read({
      read: { kind: 'public_ledger', query: { limit: 20, at } },
      load,
    });

    expect(load).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);
    expect(cache.keys()).toContain('odp:v1:public_ledger:global:v0:ledger~w~all~n~20');
  });

  it('stores the register on its own family', async () => {
    const cache = createMemoryCache();
    const record = recordReadCacheFor(platformOver(cache));

    await record.reporting.read({
      read: { kind: 'commitment_register', query: { limit: 5, at } },
      load: async () => ({ at, total: 41 }),
    });

    expect(cache.keys()).toContain(
      'odp:v1:commitment_register:global:v0:register~w~all~lga~all~p~all~s~all~n~5',
    );
  });

  it('reads the authority for a cursor-addressed page', async () => {
    const cache = createMemoryCache();
    const record = recordReadCacheFor(platformOver(cache));
    const load = vi.fn(async () => ({ at, total: 18 }));
    const read = {
      kind: 'public_ledger' as const,
      query: { limit: 20, cursor: 'cur_01J9ZB4F6G8H1J3K5L7M9NPQR', at },
    };

    await record.reporting.read({ read, load });
    await record.reporting.read({ read, load });

    expect(load).toHaveBeenCalledTimes(2);
    expect(cache.keys()).toHaveLength(0);
  });

  it('caches the ward reference as one whole-family copy', async () => {
    const cache = createMemoryCache();
    const record = recordReadCacheFor(platformOver(cache));
    const load = vi.fn(async () => ({ wards: [], areas: [] }));

    await record.wardChoices(load);
    await record.wardChoices(load);

    expect(load).toHaveBeenCalledTimes(1);
    expect(cache.keys()).toContain('odp:v1:public_page:global:v0:ward-choices');
  });

  it('falls back to the authority when the store cannot answer', async () => {
    const memory = createMemoryCache();
    const broken: CacheStore = {
      ...memory,
      get: async () => {
        throw new Error('redis is down');
      },
      increment: async () => {
        throw new Error('redis is down');
      },
    };
    const record = recordReadCacheFor(platformOver(broken));

    await expect(
      record.reporting.read({
        read: { kind: 'public_ledger', query: { limit: 20, at } },
        load: async () => ({ at, total: 18 }),
      }),
    ).resolves.toEqual({ at, total: 18 });
  });

  it('reuses one bundle per platform, so one process holds one set of fills', () => {
    const platform = platformOver(createMemoryCache());
    expect(recordReadCacheFor(platform)).toBe(recordReadCacheFor(platform));
  });
});
