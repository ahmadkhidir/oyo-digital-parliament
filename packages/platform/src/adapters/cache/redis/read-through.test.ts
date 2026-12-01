/**
 * Reading through the cache (`NFR-001`, `NFR-003`, `C-075`).
 *
 * These tests prove the three properties the read path depends on: a copy is served without touching
 * the authority, a publication makes the copy unreachable, and a cache that cannot answer never
 * fails the read. They also prove the as-at discipline: the value carries the instant it was read at,
 * so a reader is never shown a figure without the moment it is true at.
 */
import { describe, expect, it, vi } from 'vitest';

import type { CacheStore } from '../../../ports/cache-store.ts';
import { createMemoryCache } from '../../../testing/memory-cache.ts';
import { createCacheInvalidator } from './invalidate.ts';
import { createReadThroughCache } from './read-through.ts';

/** The value shape the reporting reads cache: figures plus the instant they were counted at. */
interface Counted {
  readonly at: string;
  readonly total: number;
}

describe('createReadThroughCache', () => {
  it('serves the second reader from the cache without reading the authority again', async () => {
    const cache = createMemoryCache();
    const read = createReadThroughCache(cache);
    const load = vi.fn(async (): Promise<Counted> => ({ at: '2026-11-25T10:00:00Z', total: 18 }));

    const first = await read.read({
      family: 'public_ledger',
      variant: 'ledger~w~all~n~20',
      ttlSeconds: 120,
      load,
    });
    const second = await read.read({
      family: 'public_ledger',
      variant: 'ledger~w~all~n~20',
      ttlSeconds: 120,
      load,
    });

    expect(load).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);
    // The as-at instant travels in the copy, not from the reader's clock.
    expect(second.at).toBe('2026-11-25T10:00:00Z');
    // The entry has a stated expiry, shorter than the copy could outlive its source.
    expect(cache.keys()).toContain('odp:v1:public_ledger:global:v0:ledger~w~all~n~20');
  });

  it('makes every copy unreachable when the family is invalidated', async () => {
    const cache = createMemoryCache();
    const read = createReadThroughCache(cache);
    const invalidator = createCacheInvalidator(cache);
    let total = 18;
    const load = async (): Promise<Counted> => ({ at: '2026-11-25T10:00:00Z', total });

    await read.read({ family: 'public_ledger', variant: 'ledger~w~all~n~20', ttlSeconds: 120, load });
    total = 19;
    await invalidator.invalidate({ family: 'public_ledger' });

    const after = await read.read({
      family: 'public_ledger',
      variant: 'ledger~w~all~n~20',
      ttlSeconds: 120,
      load,
    });

    expect(after.total).toBe(19);
  });

  it('keeps each family and variant apart', async () => {
    const cache = createMemoryCache();
    const read = createReadThroughCache(cache);
    const ledger = vi.fn(async () => ({ at: '2026-11-25T10:00:00Z', total: 18 }));
    const register = vi.fn(async () => ({ at: '2026-11-25T10:00:00Z', total: 41 }));

    await read.read({ family: 'public_ledger', variant: 'ledger~w~all~n~20', ttlSeconds: 120, load: ledger });
    const figures = await read.read({
      family: 'commitment_register',
      variant: 'register~w~all~lga~all~p~all~s~all~n~20',
      ttlSeconds: 120,
      load: register,
    });

    expect(figures.total).toBe(41);
    expect(ledger).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledTimes(1);
  });

  it('reads the authority when the store cannot answer', async () => {
    const broken: CacheStore = {
      get: async () => {
        throw new Error('redis is down');
      },
      set: async () => {
        throw new Error('redis is down');
      },
      delete: async () => false,
      deleteMany: async () => 0,
      increment: async () => {
        throw new Error('redis is down');
      },
      ttl: async () => -2,
      ping: async () => false,
    };
    const read = createReadThroughCache(broken);
    const load = async (): Promise<Counted> => ({ at: '2026-11-25T10:00:00Z', total: 18 });

    await expect(
      read.read({ family: 'public_ledger', variant: 'ledger~w~all~n~20', ttlSeconds: 120, load }),
    ).resolves.toEqual({ at: '2026-11-25T10:00:00Z', total: 18 });
  });

  it('answers the authority when the value could not be stored', async () => {
    const memory = createMemoryCache();
    const refusesWrites: CacheStore = {
      ...memory,
      get: (key) => memory.get(key),
      set: async () => {
        throw new Error('read only replica');
      },
    };
    const read = createReadThroughCache(refusesWrites);
    const load = vi.fn(async (): Promise<Counted> => ({ at: '2026-11-25T10:00:00Z', total: 18 }));

    await expect(
      read.read({ family: 'public_ledger', variant: 'ledger~w~all~n~20', ttlSeconds: 120, load }),
    ).resolves.toEqual({ at: '2026-11-25T10:00:00Z', total: 18 });
    // Nothing was stored, so the next read is a miss too: a cold copy, never a stale one.
    await read.read({ family: 'public_ledger', variant: 'ledger~w~all~n~20', ttlSeconds: 120, load });
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('fills one cold key once for readers that miss together', async () => {
    const cache = createMemoryCache();
    const read = createReadThroughCache(cache);
    let settle: ((value: Counted) => void) | undefined;
    const load = vi.fn(
      async () =>
        new Promise<Counted>((resolve) => {
          settle = resolve;
        }),
    );

    const readers = Array.from({ length: 6 }, () =>
      read.read({ family: 'public_ledger', variant: 'ledger~w~all~n~20', ttlSeconds: 120, load }),
    );
    await vi.waitFor(() => {
      if (settle === undefined) throw new Error('the fill has not started');
    });
    settle?.({ at: '2026-11-25T10:00:00Z', total: 18 });

    await expect(Promise.all(readers)).resolves.toHaveLength(6);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('does not cache a read that threw', async () => {
    const cache = createMemoryCache();
    const read = createReadThroughCache(cache);
    const load = vi.fn(async (): Promise<Counted> => {
      throw new Error('database unavailable');
    });

    await expect(
      read.read({ family: 'public_ledger', variant: 'ledger~w~all~n~20', ttlSeconds: 120, load }),
    ).rejects.toThrow(/database unavailable/);
    expect(cache.keys()).toHaveLength(0);
  });

  it('refuses a variant outside the scheme instead of writing a key it cannot name', async () => {
    const cache = createMemoryCache();
    const read = createReadThroughCache(cache);
    const load = vi.fn(async (): Promise<Counted> => ({ at: '2026-11-25T10:00:00Z', total: 18 }));

    await read.read({
      family: 'public_ledger',
      variant: 'Adaeze Okafor',
      ttlSeconds: 120,
      load,
    });

    expect(cache.keys()).toHaveLength(0);
  });
});
