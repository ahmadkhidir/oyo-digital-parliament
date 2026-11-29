/**
 * The echo store's privacy rule (`C-001`, `C-012`, `C-016`).
 *
 * The echo holds the resident's own words under an opaque key. Another member's identifier must read
 * exactly like an expired echo, and a malformed value must never reach a form.
 */
import { describe, expect, it } from 'vitest';
import { newEchoKey, readEcho, saveEcho, clearEcho } from './state-store';
import type { SubmissionFields } from './fields';

const FIELDS: SubmissionFields = {
  type: 'issue',
  body: 'The borehole has been dry since March.',
  pillar: 'infrastructure',
  locationText: 'Agbowo',
  locationScope: 'in_state',
  costBand: '',
  responsibleAuthority: '',
  containsNamedEntity: false,
  draftId: null,
};

function memoryCache(): {
  readonly store: Map<string, string>;
  readonly cache: Parameters<typeof saveEcho>[0];
} {
  const store = new Map<string, string>();
  return {
    store,
    cache: {
      async get(key) {
        return store.get(key) ?? null;
      },
      async set(key, value) {
        store.set(key, value);
      },
      async delete(key) {
        return store.delete(key);
      },
      async deleteMany(keys: readonly string[]) {
        let removed = 0;
        for (const key of keys) if (store.delete(key)) removed += 1;
        return removed;
      },
      async increment() {
        return 1;
      },
      async ttl() {
        return -2;
      },
      async ping() {
        return true;
      },
    },
  };
}

describe('the submission echo', () => {
  it('round-trips one member’s fields and candidates', async () => {
    const { cache } = memoryCache();
    const key = newEchoKey();
    await saveEcho(cache, key, {
      memberId: 'mbr_ONE',
      fields: FIELDS,
      fieldErrors: { body: 'TOO_SHORT' },
      candidates: null,
    });
    const echo = await readEcho(cache, key, 'mbr_ONE');
    expect(echo).toMatchObject({
      memberId: 'mbr_ONE',
      fields: FIELDS,
      fieldErrors: { body: 'TOO_SHORT' },
    });
  });

  it('reads another member’s echo as absent rather than as a leak', async () => {
    const { cache } = memoryCache();
    const key = newEchoKey();
    await saveEcho(cache, key, {
      memberId: 'mbr_ONE',
      fields: FIELDS,
      fieldErrors: {},
      candidates: null,
    });
    expect(await readEcho(cache, key, 'mbr_TWO')).toBeNull();
  });

  it('treats malformed stored JSON as absent', async () => {
    const { store, cache } = memoryCache();
    const key = newEchoKey();
    store.set(`odp:submit:echo:${key}`, '{not json');
    expect(await readEcho(cache, key, 'mbr_ONE')).toBeNull();
  });

  it('clears a consumed echo', async () => {
    const { store, cache } = memoryCache();
    const key = newEchoKey();
    await saveEcho(cache, key, {
      memberId: 'mbr_ONE',
      fields: FIELDS,
      fieldErrors: {},
      candidates: null,
    });
    await clearEcho(cache, key);
    expect(store.size).toBe(0);
  });

  it('generates an opaque key with no person in it', () => {
    const key = newEchoKey();
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(key).not.toContain('mbr_');
  });
});
