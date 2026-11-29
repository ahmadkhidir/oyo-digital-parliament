/**
 * The scope advisory lock (`C-083` to `C-088`; `services/worker/AGENTS.md` Discipline: "The lock is in
 * the database, and shutdown respects it").
 *
 * Every job processes one scope, and two worker instances must never process the same scope at once.
 * The guard is PostgreSQL's own session advisory lock, not an in-process mutex: an in-process guard
 * cannot see a second container, and the area manual forbids it as the only guard.
 *
 * Two details carry the rule:
 *
 * - **The lock is held by a checked-out connection, not by the pool.** A session lock lives on the
 *   session that took it, so the adapter holds one client for the whole batch and returns it to the
 *   pool in the release path — always a `finally` in the job.
 * - **The key is derived from the scope token, never from a record.** A scope is fixed vocabulary
 *   (`job:overdue-check`), so the 64-bit key is stable across processes and carries no person or
 *   record. `pg_try_advisory_lock` answers `false` rather than waiting, which is the contract's "exit
 *   cleanly, without work and without an error".
 *
 * @module runtime/lock
 */
import { createHash } from 'node:crypto';

import type { DatabaseHandle } from '@odp/db';

import type { LockHandle, ScopeLock } from '../jobs/run-control.ts';

/** The connection pool the lock borrows from. The primary database handle supplies it. */
export type LockPool = DatabaseHandle['pool'];

/** One scope lock the process holds right now, so shutdown can release a straggler. */
export interface HeldLock {
  /** The scope token, safe to log. */
  readonly scope: string;
  release(): Promise<void>;
}

/** The worker's lock: the job seam plus the batch-wide release shutdown needs. */
export interface TrackedScopeLock extends ScopeLock {
  /**
   * Release every scope this process still holds.
   *
   * The shutdown controller calls this only when the grace period expires, so a killed batch does not
   * hold its scope until PostgreSQL notices the connection died. A job that finishes inside the
   * period has already released its own lock, and this then does nothing.
   */
  releaseHeld(): Promise<void>;
}

/**
 * The 64-bit advisory-lock key for one scope token.
 *
 * `pg_advisory_lock(bigint)` takes a signed 64-bit integer; the first eight bytes of a SHA-256 digest
 * are reinterpreted as one. The scope vocabulary is small and fixed, so a collision between two jobs
 * would take a deliberate change to that vocabulary to produce, and the digest makes it independent
 * of any record value.
 *
 * @param scope - The job's scope token, for example `job:overdue-check`.
 * @returns The key as a signed decimal string, which is what the driver sends for a `bigint`.
 */
export function advisoryLockKey(scope: string): string {
  if (scope.trim() === '') throw new Error('a lock scope must not be empty');
  const digest = createHash('sha256').update(scope, 'utf8').digest();
  return digest.readBigInt64BE(0).toString();
}

/** The result shape of the lock statements; PostgreSQL answers one row. */
interface LockRow {
  readonly locked?: boolean;
  readonly unlocked?: boolean;
}

/**
 * Create the database-backed scope lock.
 *
 * @param pool - The primary database pool. A connection is borrowed per held scope and returned on
 *   release, so a batch never holds a pooled connection it is not using.
 */
export function createPostgresScopeLock(pool: LockPool): TrackedScopeLock {
  const held = new Set<HeldLock>();

  return {
    async acquire(scope) {
      const key = advisoryLockKey(scope);
      const client = await pool.connect();
      let taken = false;
      try {
        const result = await client.query<LockRow>(
          'select pg_try_advisory_lock($1::bigint) as locked',
          [key],
        );
        taken = result.rows[0]?.locked === true;
      } catch (error) {
        client.release();
        throw error;
      }

      if (!taken) {
        client.release();
        return null;
      }

      let released = false;
      const lock: HeldLock = {
        scope,
        async release() {
          if (released) return;
          released = true;
          held.delete(lock);
          try {
            await client.query('select pg_advisory_unlock($1::bigint)', [key]);
          } finally {
            // The connection returns to the pool even when the unlock statement failed: a session
            // lock dies with its session, and a leaked client would starve the next batch.
            client.release();
          }
        },
      };
      held.add(lock);

      const handle: LockHandle = { release: () => lock.release() };
      return handle;
    },

    async releaseHeld() {
      for (const lock of [...held]) {
        try {
          await lock.release();
        } catch {
          // A scope that could not be unlocked explicitly is released when its connection closes;
          // shutdown must not fail because one release statement did.
        }
      }
    },
  };
}
