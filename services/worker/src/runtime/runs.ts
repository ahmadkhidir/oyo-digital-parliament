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
 * Three properties shape it:
 *
 * - **A read writes nothing.** The jobs check the ledger before they work, and a rehearsal (`C-083`
 *   `dryRun`) must leave no run key behind. The lookup is one parameterised select of the committed
 *   table, filtered to a completed row.
 * - **The key is claimed before the run's effects.** `claim` commits the in-progress record before a
 *   job emits anything, so a run whose analytics write landed and whose completion then failed is
 *   found claimed on the replay and writes no second set of events (`C-083`). The claim survives a
 *   process death because it is committed on its own; a claim held past its replay window is
 *   forgotten by the store's own expiry and can be taken over then.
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
  type ClaimInput,
  type DatabaseHandle,
} from '@odp/db';

// The claim is a port shape the job declares and this adapter implements, exactly as
// `runtime/analytics.ts` implements the overdue job's `OverdueEventSink`; the ledger keeps every
// store detail behind it.
import type { ClaimingRunLedger, RunClaim } from '../jobs/overdue-check/run.ts';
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

/**
 * The wrapper a stored run was committed as.
 *
 * @param stored - The payload the store committed for the key.
 * @throws when the payload is not the wrapper this adapter writes, rather than replaying a shape the
 *   caller cannot trust.
 */
function storedRun<TResponse>(stored: unknown): StoredRun<TResponse> {
  if (!isStoredRun(stored)) {
    throw new Error('the run ledger holds a completed record whose payload is not a run result');
  }
  return { completedAt: stored.completedAt, response: stored.response as TResponse };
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
): RunLedger<TResponse> & ClaimingRunLedger<TResponse> {
  const fingerprint = (runKey: string): string => runFingerprint(runKey);

  /** The claim one run key takes: the fixed scope, the key's own fingerprint and its replay window. */
  const claimInput = (runKey: string, at: string): ClaimInput => ({
    scope: RUN_LEDGER_SCOPE,
    key: runKey,
    fingerprint: fingerprint(runKey),
    now: at,
    expiresAt: replayWindowEnd(at),
  });

  return {
    async read(runKey): Promise<CompletedRun<TResponse> | null> {
      const rows = await options.database.pool.query<{ response: unknown }>(READ_COMPLETED_RUN, [
        RUN_LEDGER_SCOPE,
        runKey,
      ]);
      const stored = rows.rows[0]?.response;
      if (stored === undefined) return null;
      return storedRun<TResponse>(stored);
    },

    /**
     * Claims the key on its own, outside any transaction, so the claim is committed before the job
     * emits anything and survives the run being interrupted.
     */
    async claim(runKey, at): Promise<RunClaim<TResponse>> {
      const claimed = await claimIdempotencyKey(options.database.db, claimInput(runKey, at));
      if (claimed.kind === 'claimed') return { kind: 'claimed' };
      if (claimed.kind === 'replay') {
        return { kind: 'completed', response: storedRun<TResponse>(claimed.response).response };
      }
      if (claimed.kind === 'in_progress') return { kind: 'in-progress' };
      // The fingerprint is the key's own digest, so a mismatch is a corrupt record rather than a
      // reused key with another payload.
      throw new Error(
        'the run ledger holds a run key with a fingerprint this adapter did not write',
      );
    },

    async complete(runKey, response, at): Promise<void> {
      const stored: StoredRun<TResponse> = { completedAt: at, response };
      await withTransaction(async (scope) => {
        const claimed = await claimIdempotencyKey(scope, claimInput(runKey, at));
        // `in_progress` is the claim this run took before it emitted, and `replay` is a record that
        // already completed; both are this key's own row and completing it stores the same payload.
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
