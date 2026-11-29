/**
 * The run controls every job shares (`services/worker/AGENTS.md` Discipline).
 *
 * Three facts decide whether a job may work and whether it has already done so:
 *
 * - **The worker secret authorises the invocation.** `C-083` to `C-088` name `Worker secret` as the
 *   auth of every scheduled job, so a job body only runs for an invocation the transport has already
 *   proved. The comparison is length-checked and constant-time, and an unconfigured or empty secret
 *   authorises nothing rather than everything.
 * - **The scope lock is the only guard against two instances.** The lock is held by the store, not by
 *   this process: `acquire` returns `null` when another instance holds the scope, which is the
 *   contract's "exit cleanly, without work and without an error".
 * - **A run key is the unit of idempotency.** `read` answers a completed key with the response it
 *   produced, and `complete` records one only after the run's work has been done.
 *
 * The interfaces are declared here rather than implemented: the advisory lock and the run ledger are
 * the worker runtime's (`src/runtime/lock.ts`, `src/runtime/runs.ts`), and a job only ever sees this
 * seam (`services/worker/AGENTS.md` Structure). The concrete adapters arrive with the runtime task;
 * this module is the shape they satisfy, and the tests beside each job drive it with in-memory
 * doubles.
 */
import { timingSafeEqual } from 'node:crypto';

/**
 * The actor every scheduled job acts as (`C-090`: `system` covers a scheduled job, which acts without
 * a person and must still be attributable).
 *
 * It is a fixed, opaque identifier rather than a person's: it matches the record identifier form and
 * carries no member, staff user or device.
 */
export const SYSTEM_ACTOR_ID = 'sys_WORKER';

/** Proof that the transport already checked the caller's worker secret. */
export interface WorkerAuthorisation {
  readonly kind: 'worker-secret';
}

/**
 * Checks a presented worker secret against the configured one.
 *
 * @param presented - The value the caller sent, or `null` when none was sent.
 * @param expected - The configured secret, or `null` when the deployment declares none.
 * @returns The authorisation, or `null` when the caller may not run a job.
 */
export function authoriseWorker(
  presented: string | null,
  expected: string | null,
): WorkerAuthorisation | null {
  if (presented === null || expected === null) return null;
  if (presented.length === 0 || expected.length === 0) return null;
  const left = Buffer.from(presented, 'utf8');
  const right = Buffer.from(expected, 'utf8');
  // The length check must come first: `timingSafeEqual` throws on buffers of different sizes.
  if (left.length !== right.length) return null;
  return timingSafeEqual(left, right) ? { kind: 'worker-secret' } : null;
}

/** A held scope lock. */
export interface LockHandle {
  /** Release the scope. Safe to call once, and always in a `finally` path. */
  release(): Promise<void>;
}

/** The store-backed advisory lock one job scope is processed under. */
export interface ScopeLock {
  /**
   * Take the scope, or answer `null` when another instance holds it.
   *
   * @param scope - The job's own scope token, never a record identifier or personal value.
   */
  acquire(scope: string): Promise<LockHandle | null>;
}

/** One completed run, as the ledger remembers it. */
export interface CompletedRun<TResponse> {
  readonly response: TResponse;
  readonly completedAt: string;
}

/** The durable run ledger: what a run key produced, and whether it produced anything yet. */
export interface RunLedger<TResponse> {
  /**
   * The response a completed run key produced, or `null` when the key has not completed.
   *
   * @param runKey - The contract's run key, for example `overdue-check:2026-11-19`.
   */
  read(runKey: string): Promise<CompletedRun<TResponse> | null>;

  /**
   * Records a completed run so a replay answers with the same response.
   *
   * @param runKey - The contract's run key.
   * @param response - The response the run is about to return, unchanged.
   * @param at - The instant the run completed, as `C-001` formats it.
   */
  complete(runKey: string, response: TResponse, at: string): Promise<void>;
}
