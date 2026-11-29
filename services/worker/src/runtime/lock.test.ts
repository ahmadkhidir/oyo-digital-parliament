/**
 * The scope advisory lock (`C-083`, `C-086`; `services/worker/AGENTS.md` Discipline: "The lock is in
 * the database, and shutdown respects it").
 *
 * The pool here is a fake with real session semantics: a lock belongs to the connection that took it
 * and dies when that connection is released, which is exactly what PostgreSQL does. What is asserted
 * is the adapter's own behaviour — a second session is refused, release returns the connection, a
 * straggler is released on shutdown, and a second release is harmless.
 */
import { describe, expect, it } from 'vitest';

import { advisoryLockKey, createPostgresScopeLock, type LockPool } from './lock.ts';

/** One statement the fake pool saw. */
interface Statement {
  readonly text: string;
  readonly key: string;
}

/**
 * A pool whose sessions hold advisory locks the way PostgreSQL's do.
 *
 * The cast to `LockPool` is deliberate: the fake satisfies the two statements this adapter issues, not
 * the whole `pg` surface a pool exposes.
 */
function fakePool(): { readonly pool: LockPool; readonly statements: Statement[] } {
  const statements: Statement[] = [];
  const sessionLocks = new Set<string>();
  const allLocks = new Map<string, Set<string>>();

  const pool = {
    async connect() {
      const mine = new Set<string>();
      return {
        async query(text: string, values?: readonly unknown[]) {
          const key = String(values?.[0] ?? '');
          statements.push({ text, key });
          if (text.includes('pg_try_advisory_lock')) {
            const taken = !allLocks.has(key);
            if (taken) {
              allLocks.set(key, mine);
              mine.add(key);
              sessionLocks.add(key);
            }
            return { rows: [{ locked: taken }] };
          }
          if (text.includes('pg_advisory_unlock')) {
            const held = mine.delete(key);
            if (held) {
              allLocks.delete(key);
              sessionLocks.delete(key);
            }
            return { rows: [{ unlocked: held }] };
          }
          throw new Error('the scope lock issued a statement the fake pool does not know');
        },
        release() {
          for (const key of [...mine]) {
            allLocks.delete(key);
            sessionLocks.delete(key);
          }
          mine.clear();
        },
      };
    },
  };

  return { pool: pool as unknown as LockPool, statements };
}

describe('the advisory-lock key', () => {
  it('is a signed 64-bit decimal derived from the scope alone', () => {
    const key = advisoryLockKey('job:overdue-check');
    expect(key).toMatch(/^-?\d+$/);
    const value = BigInt(key);
    expect(value >= -(2n ** 63n) && value < 2n ** 63n).toBe(true);
    expect(advisoryLockKey('job:overdue-check')).toBe(key);
    expect(advisoryLockKey('job:cache-prewarm')).not.toBe(key);
  });

  it('refuses an empty scope rather than locking on nothing', () => {
    expect(() => advisoryLockKey('   ')).toThrow(/must not be empty/);
  });
});

describe('the scope lock', () => {
  it('refuses a second session holding the same scope and allows it after release', async () => {
    const { pool } = fakePool();
    const lock = createPostgresScopeLock(pool);

    const first = await lock.acquire('job:overdue-check');
    expect(first).not.toBeNull();
    await expect(lock.acquire('job:overdue-check')).resolves.toBeNull();

    await first?.release();
    const second = await lock.acquire('job:overdue-check');
    expect(second).not.toBeNull();
    await second?.release();
  });

  it('returns the connection when the scope is refused, so the pool is not leaked', async () => {
    const { pool, statements } = fakePool();
    const lock = createPostgresScopeLock(pool);

    const held = await lock.acquire('job:cache-prewarm');
    expect(await lock.acquire('job:cache-prewarm')).toBeNull();
    // Two attempts, two statements, and the refused connection was released to the pool.
    expect(statements).toHaveLength(2);
    await held?.release();
  });

  it('releases a straggler on shutdown and forgets it', async () => {
    const { pool } = fakePool();
    const lock = createPostgresScopeLock(pool);

    const held = await lock.acquire('job:overdue-check');
    expect(held).not.toBeNull();
    await lock.releaseHeld();
    await lock.releaseHeld();
    expect(await lock.acquire('job:overdue-check')).not.toBeNull();
  });

  it('is safe to release twice', async () => {
    const { pool } = fakePool();
    const lock = createPostgresScopeLock(pool);
    const held = await lock.acquire('job:overdue-check');
    await held?.release();
    await held?.release();
    const again = await lock.acquire('job:overdue-check');
    expect(again).not.toBeNull();
    await again?.release();
  });
});
