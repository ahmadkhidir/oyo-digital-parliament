/**
 * The discussion's form echo (`C-001`, `C-019`, `C-021`, `C-022`).
 *
 * The cases pin the two properties the screen depends on: the text comes back to the member who
 * wrote it, and the key in the address carries nothing about the person or the text.
 */
import { describe, expect, it } from 'vitest';

import { createFixedClock, createMemoryCache } from '@odp/platform/testing';

import { isEchoKey, newEchoKey, readEcho, saveEcho, type DiscourseEcho } from './echo';

const MEMBER = 'mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA';
const OTHER = 'mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KB';

/** A cache with a fixed clock, as the platform's own double builds it. */
function cache() {
  return createMemoryCache({ clock: createFixedClock('2026-11-18T09:00:00Z') });
}

/** One echo as a refused comment form writes it. */
function echo(overrides: Partial<DiscourseEcho> = {}): DiscourseEcho {
  return {
    memberId: MEMBER,
    kind: 'comment',
    body: 'A half-written comment.',
    containsNamedEntity: true,
    commentId: null,
    fieldError: 'TOO_LONG',
    ...overrides,
  };
}

describe('the discussion echo (C-001)', () => {
  it('returns the text to the member who wrote it', async () => {
    const store = cache();
    const key = await saveEcho(store, echo());

    expect(key).not.toBeNull();
    await expect(readEcho(store, key ?? '', MEMBER)).resolves.toEqual({
      kind: 'comment',
      body: 'A half-written comment.',
      containsNamedEntity: true,
      commentId: null,
      fieldError: 'TOO_LONG',
    });
  });

  it('reads as absent for another member', async () => {
    const store = cache();
    const key = await saveEcho(store, echo());

    await expect(readEcho(store, key ?? '', OTHER)).resolves.toBeNull();
  });

  it('reads as absent for a key that is gone or malformed', async () => {
    const store = cache();
    await expect(readEcho(store, newEchoKey(), MEMBER)).resolves.toBeNull();

    const malformedKey = newEchoKey();
    await store.set(`odp:discussion:echo:${malformedKey}`, 'not json', 60);
    await expect(readEcho(store, malformedKey, MEMBER)).resolves.toBeNull();
  });

  it('keeps the person and the text out of the key', async () => {
    const store = cache();
    const key = await saveEcho(store, echo());
    const stored = store.keys();

    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(stored).toHaveLength(1);
    expect(stored[0]).not.toContain(MEMBER);
    expect(stored[0]).not.toContain('half-written');
  });

  it('accepts only a full random key from the address', () => {
    expect(isEchoKey(newEchoKey())).toBe(true);
    expect(isEchoKey('short')).toBe(false);
    expect(isEchoKey(null)).toBe(false);
  });
});
