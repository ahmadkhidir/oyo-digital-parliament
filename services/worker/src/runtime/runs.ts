/**
 * The durable worker run ledger (`C-083`, `C-086`; ADR-002 "Worker run keys use the durable
 * idempotency store").
 *
 * A run key is the unit of idempotency: a completed key answers a replay with the result it produced
 * and performs no second effect. `schema.md` defines no job-run entity, and ADR-002 settles that the
 * internal idempotency record is the ledger — scope plus run key, a request fingerprint, and the
 * stored result. This module is the adapter that turns that store into the jobs' `RunLedger` seam
 * (`src/jobs/run-control.ts`), which is why no job knows the store exists.
 *
 * Two properties shape it:
 *
 * - **A read writes nothing.** The jobs check the ledger before they work, and a rehearsal (`C-083`
 *   `dryRun`) must leave no run key behind. The store's claim operation creates a record, so it is used
 *   only by `complete`, inside the transaction that records the finished run; the lookup is one
 *   parameterised select of the same committed table, filtered to a completed row.
 * - **The stored payload is `{ completedAt, response }`.** The job's response stays unchanged inside a
 *   wrapper, because the contract's `prior` is the response itself while an operator still needs to
 *   know when it completed. A replay therefore never fabricates an instant.
 *
 * @module runtime/runs
 */
import { createHash } from 'node:crypto';

import {
  claimIdempotencyKey,
  completeIdempotencyClaim,
  withTransaction,
  type DatabaseHandle,
} from '@odp/db';

import type { CompletedRun, RunLedger } from '../jobs/run-control.ts';

/**
 * The scope every scheduled run claims under.
 *
 * It is fixed vocabulary rather than a job name so one adapter serves every job and the job name stays
 * inside the run key, where `C-083` and `C-086` print it.
 */
export const RUN_LEDGER_SCOPE = 'worker.job';

/**
 * How long a completed run key can be replayed.
 *
 * The operational window is the worker's own: a daily key must survive a late retry and an operator's
 * rerun inside the day, and a ten-minute cache key never needs longer. A week covers both without
 * turning the internal store into a history (`ADR-002` Consequences).
 */
export const RUN_REPLAY_WINDOW_SECONDS = 7 * 24 * 60 * 60;

/**
 * The completed-run lookup.
 *
 * The columns are the committed ones in `packages/db/src/schema/idempotency-record.ts`, and both
 * parameters are bound: a run key never becomes part of the statement, and nothing in this statement
 * names a record or a person.
 */
const READ_COMPLETED_RUN =
  "select response from idempotency_record where scope = $1 and key = $2 and state = 'completed' limit 1";

/** What is stored for one completed run, in the contract's own two facts. */
interface StoredRun<TResponse> {
  readonly completedAt: string;
  readonly response: TResponse;
}

/**
 * The fingerprint of one run key.
 *
 * `C-001` fingerprints the request payload so a reused key with a different payload is a conflict. A
 * worker's key is its identity — the contract's run key names the job and the Lagos window — so the
 * digest of the key itself is the fingerprint, and a key can never be replayed against another run's
 * result.
 *
 * @param runKey - The contract's run key, for example `overdue-check:2026-11-19`.
 */
export function runFingerprint(runKey: string): string {
  return createHash('sha256').update(runKey, 'utf8').digest('hex');
}

/** The expiry instant of a claim, as `C-001` formats it. */
function replayWindowEnd(at: string): string {
  const parsed = Date.parse(at);
  if (!Number.isFinite(parsed)) throw new Error('a run completion needs a C-001 instant');
  return new Date(parsed + RUN_REPLAY_WINDOW_SECONDS * 1000)
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z');
}

/** True when a stored payload is the wrapper this adapter writes. */
function isStoredRun(value: unknown): value is StoredRun<unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const candidate = value as Readonly<Record<string, unknown>>;
  return typeof candidate['completedAt'] === 'string' && 'response' in candidate;
}

/** What the ledger needs. */
interface RunLedgerOptions {
  readonly database: DatabaseHandle;
}

/**
 * Create the run ledger one job dispatches through.
 *
 * @param options - The primary database handle. The completion instant is the run's own `at`,
 *   supplied by the job's clock, so the ledger reads no clock itself.
 */
export function createIdempotencyRunLedger<TResponse>(
  options: RunLedgerOptions,
): RunLedger<TResponse> {
  const fingerprint = (runKey: string): string => runFingerprint(runKey);

  return {
    async read(runKey): Promise<CompletedRun<TResponse> | null> {
      const rows = await options.database.pool.query<{ response: unknown }>(READ_COMPLETED_RUN, [
        RUN_LEDGER_SCOPE,
        runKey,
      ]);
      const stored = rows.rows[0]?.response;
      if (stored === undefined) return null;
      if (!isStoredRun(stored)) {
        throw new Error(
          'the run ledger holds a completed record whose payload is not a run result',
        );
      }
      return {
        completedAt: stored.completedAt,
        response: stored.response as TResponse,
      };
    },

    async complete(runKey, response, at): Promise<void> {
      const stored: StoredRun<TResponse> = { completedAt: at, response };
      await withTransaction(async (scope) => {
        const claimed = await claimIdempotencyKey(scope, {
          scope: RUN_LEDGER_SCOPE,
          key: runKey,
          fingerprint: fingerprint(runKey),
          now: at,
          expiresAt: replayWindowEnd(at),
        });
        if (claimed.kind === 'conflict') {
          throw new Error('the run ledger refused a run key with a different fingerprint');
        }
        await completeIdempotencyClaim(scope, {
          scope: RUN_LEDGER_SCOPE,
          key: runKey,
          fingerprint: fingerprint(runKey),
          response: stored,
        });
      }, options.database.db);
    },
  };
}
