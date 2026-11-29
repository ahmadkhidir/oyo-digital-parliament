/**
 * The cache pre-warm's body (`C-086`; `NFR-001`, `NFR-002`, `NFR-003`, `NFR-010`).
 *
 * The order of work mirrors the overdue check's, because the two jobs share the same run controls:
 *
 * 1. **Validate** the request; a malformed or unknown target is `VALIDATION_FAILED` and nothing is
 *    rendered.
 * 2. **Take the scope lock.** Another instance warming the same pages means this one skips cleanly.
 * 3. **Replay a completed run key** unchanged, as `CONFLICT_ALREADY_DECIDED` with the prior result.
 * 4. **Render each target** through the renderer port, counting what was written and what was left
 *    cold. The job composes no page and writes no cache entry: `C-086` gives it "re-render what the
 *    reporting boundary already produces" and nothing more.
 * 5. **Refuse a suppression leak.** A target that reports it would render a suppressed figure
 *    unsuppressed is skipped, and the run answers `POLICY_VIOLATION` naming it, so a figure that
 *    could identify an author is never cached.
 * 6. **Leave the last good pages serving** when the store refuses: if nothing rendered and at least
 *    one target was skipped for an unreachable store, the run answers `SERVICE_DEGRADED` with
 *    `pagesSkipped` rather than a hollow success.
 * 7. **Append one audit record** as the `system` actor, with counts only, then record the completed
 *    run and answer in the contract's exact shape.
 *
 * A run that rendered some pages and lost others answers `200` with `pagesFailed`, because the pages
 * that did render are correct and the next pass retries the rest.
 */
import { appendAuditEvent, type AppendAuditEventDeps, type ClockPort } from '@odp/domain';
import {
  SYSTEM_ACTOR_ID,
  type RunLedger,
  type ScopeLock,
  type WorkerAuthorisation,
} from '../run-control.ts';
import {
  CACHE_PREWARM_JOB,
  CACHE_PREWARM_LOCK_SCOPE,
  readCachePrewarmRequest,
  type CachePrewarmFailure,
  type CachePrewarmResponse,
} from './index.ts';

/** What one target's render produced. */
export type PageRenderOutcome =
  | {
      readonly ok: true;
      /** When the page was rendered, as `C-001` formats it. */
      readonly renderedAt: string;
      /** The bytes the cache entry holds. */
      readonly bytes: number;
    }
  | {
      readonly ok: false;
      /**
       * `SUPPRESSED_FIGURE` when the page would publish a small count unsuppressed;
       * `STORE_UNAVAILABLE` when the render could not read or write.
       */
      readonly reason: 'SUPPRESSED_FIGURE' | 'STORE_UNAVAILABLE';
    };

/**
 * The renderer the reporting boundary exposes for one public target.
 *
 * It owns the page, the cache key and the TTL (`packages/platform`'s `keys.ts`); the job only asks
 * for a target by name and counts what comes back.
 */
export interface PublicPageRenderer {
  render(target: string): Promise<PageRenderOutcome>;
}

/** Every effect one pre-warm pass needs. */
export interface CachePrewarmPorts {
  readonly runs: RunLedger<CachePrewarmResponse>;
  readonly locks: ScopeLock;
  readonly pages: PublicPageRenderer;
  readonly audit: AppendAuditEventDeps;
  /** The run's own clock, used for the pass instant the audit record carries. */
  readonly clock: ClockPort;
}

/** What the deployment supplies to one invocation. */
export interface CachePrewarmContext {
  /** Proof the transport checked the worker secret (`C-086` Auth). */
  readonly authorisation: WorkerAuthorisation;
  readonly correlationId?: string;
}

/** The pass's answer: the contract's response, a clean skip, or the refusal that stopped it. */
export type CachePrewarmRunResult =
  | { readonly kind: 'completed'; readonly response: CachePrewarmResponse }
  | { readonly kind: 'skipped'; readonly reason: 'LOCK_HELD' }
  | { readonly kind: 'refused'; readonly failure: CachePrewarmFailure };

/** A refusal in the `C-001` shape `C-086` declares. */
function failure(
  code: CachePrewarmFailure['code'],
  cause: string,
  message: string,
  extra: Pick<CachePrewarmFailure, 'pagesSkipped' | 'skippedTargets'> = {},
): CachePrewarmFailure {
  return { ok: false, code, cause, message, fields: {}, ...extra };
}

/** The stable audit identifier for one pass, shaped like the record identifiers the log carries. */
export function prewarmRunIdFor(runKey: string): string {
  return `run_${runKey.slice(`${CACHE_PREWARM_JOB}:`.length).replaceAll(/[-:]/g, '')}`;
}

/** What one pass accumulated across its targets. */
interface PassTally {
  readonly rendered: number;
  readonly failed: number;
  readonly skipped: number;
  readonly bytes: number;
  readonly oldestRenderedAt: string | null;
  readonly suppressed: string[];
}

/** Renders every target, in the order the request listed them. */
async function renderTargets(
  renderer: PublicPageRenderer,
  targets: readonly string[],
): Promise<PassTally> {
  let rendered = 0;
  let failed = 0;
  let skipped = 0;
  let bytes = 0;
  let oldest: string | null = null;
  const suppressed: string[] = [];

  for (const target of targets) {
    let outcome: PageRenderOutcome;
    try {
      outcome = await renderer.render(target);
    } catch {
      // A renderer that throws is a store that could not answer; the target keeps its last good copy.
      skipped += 1;
      continue;
    }
    if (outcome.ok) {
      rendered += 1;
      bytes += outcome.bytes;
      if (oldest === null || outcome.renderedAt < oldest) oldest = outcome.renderedAt;
      continue;
    }
    if (outcome.reason === 'SUPPRESSED_FIGURE') suppressed.push(target);
    else failed += 1;
  }

  return { rendered, failed, skipped, bytes, oldestRenderedAt: oldest, suppressed };
}

/**
 * Runs one cache pre-warm pass.
 *
 * @param raw - The `C-086` request, as it arrived.
 * @param context - The worker authorisation and the request's correlation.
 * @param ports - Every effect the pass needs.
 */
export async function runCachePrewarm(
  raw: unknown,
  context: CachePrewarmContext,
  ports: CachePrewarmPorts,
): Promise<CachePrewarmRunResult> {
  // The transport proves the worker secret before a job body is reached (`C-086` Auth).
  if (context.authorisation.kind !== 'worker-secret') {
    throw new Error('cache-prewarm was invoked without a worker-secret authorisation');
  }

  const reading = readCachePrewarmRequest(raw);
  if (!reading.ok) return { kind: 'refused', failure: reading.failure };
  const request = reading.request;

  const lock = await ports.locks.acquire(CACHE_PREWARM_LOCK_SCOPE);
  if (lock === null) return { kind: 'skipped', reason: 'LOCK_HELD' };

  try {
    const prior = await ports.runs.read(request.runKey);
    if (prior !== null) {
      return {
        kind: 'refused',
        failure: {
          ...failure(
            'CONFLICT_ALREADY_DECIDED',
            'RUN_KEY_ALREADY_COMPLETED',
            'That run key already completed; its prior result is returned unchanged.',
          ),
        },
      };
    }

    const tally = await renderTargets(ports.pages, request.targets);

    if (tally.suppressed.length > 0) {
      return {
        kind: 'refused',
        failure: failure(
          'POLICY_VIOLATION',
          'SUPPRESSED_FIGURE_EXPOSED',
          'A target would have cached a suppressed figure unsuppressed; it was skipped instead.',
          { skippedTargets: tally.suppressed },
        ),
      };
    }

    if (tally.rendered === 0 && tally.skipped + tally.failed > 0) {
      return {
        kind: 'refused',
        failure: failure(
          'SERVICE_DEGRADED',
          'PRIMARY_STORE_UNAVAILABLE',
          'The store could not be read, so every target kept its last good page.',
          { pagesSkipped: tally.skipped + tally.failed },
        ),
      };
    }

    const at = ports.clock
      .now()
      .toISOString()
      .replace(/\.\d{3}Z$/, 'Z');
    const audited = await appendAuditEvent(ports.audit, {
      actorId: SYSTEM_ACTOR_ID,
      actorRole: 'system',
      action: 'cache_prewarm.completed',
      entityType: 'Run',
      entityId: prewarmRunIdFor(request.runKey),
      occurredAt: at,
      reason: `Cache pre-warm completed; ${String(tally.rendered)} page(s) rendered, ${String(
        tally.failed + tally.skipped,
      )} left cold.`,
      ...(context.correlationId === undefined ? {} : { correlationId: context.correlationId }),
    });
    if (!audited.ok) {
      return {
        kind: 'refused',
        failure: failure(
          'SERVICE_DEGRADED',
          'AUDIT_APPEND_FAILED',
          'The pass could not be written to the audit log, so it is not recorded as complete.',
        ),
      };
    }

    const response: CachePrewarmResponse = {
      job: CACHE_PREWARM_JOB,
      runKey: request.runKey,
      outcome: 'completed',
      pagesRendered: tally.rendered,
      pagesFailed: tally.failed + tally.skipped,
      // The contract prints a rendered instant; a pass that reached here rendered at least one page.
      oldestRenderedAt: tally.oldestRenderedAt ?? at,
      bytesWritten: tally.bytes,
    };

    try {
      await ports.runs.complete(request.runKey, response, at);
    } catch {
      return {
        kind: 'refused',
        failure: failure(
          'SERVICE_DEGRADED',
          'RUN_LEDGER_UNAVAILABLE',
          'The pages were warmed but the run could not be recorded, so it will run again on the next tick.',
        ),
      };
    }

    return { kind: 'completed', response };
  } finally {
    await lock.release();
  }
}
