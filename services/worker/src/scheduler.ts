/**
 * The worker's schedule table and job dispatch (`services/worker/AGENTS.md` Structure:
 * `src/scheduler.ts` is the only file that defines when a job runs).
 *
 * Each entry names the job directory its contract `Surface` names, the run key that contract prints,
 * the lock scope the job processes under and the Lagos calendar expression the contract states. The
 * minute runner itself lives in `src/runtime/schedule.ts`; this file owns the table and the adapters
 * each job body receives, so a job never builds its own ports.
 *
 * **The scheduler is the job's transport.** `C-083` and `C-086` name `Worker secret` as the auth of a
 * scheduled job, and there is no inbound request: the tick is created inside the worker process. The
 * deployment's `WORKER_SECRET` is a required, secret-classified boot setting (`packages/platform`'s
 * schema), so a process that reached this point started with one; the dispatch presents that proof to
 * the body, which refuses to run without it. Nothing here reads the secret value or prints it.
 *
 * **A tick is not a publication.** `execute` returns the contract's outcome; a refusal is returned, not
 * thrown, and only a wiring defect throws.
 *
 * @module scheduler
 */
import type {
  AnalyticsLocale,
  AppendAuditEventDeps,
  CacheInvalidationPort,
  ClockPort,
  IdentifierPort,
} from '@odp/domain';
import { lagosDateKeyOf } from './jobs/lagos.ts';
import {
  OVERDUE_CHECK_REGISTRATION,
  type OverdueCheckResponse,
} from './jobs/overdue-check/index.ts';
import {
  runOverdueCheck,
  type InStateOverdueReader,
  type OverdueCheckRunResult,
  type OverdueEventSink,
} from './jobs/overdue-check/run.ts';
import {
  CACHE_PREWARM_REGISTRATION,
  type CachePrewarmResponse,
} from './jobs/cache-prewarm/index.ts';
import { MEDIA_PROCESS_SWEEP_REGISTRATION } from './jobs/media-processing/index.ts';
import { runMediaProcessSweep } from './jobs/media-processing/sweep.ts';
import {
  runCachePrewarm,
  type CachePrewarmRunResult,
  type PublicPageRenderer,
} from './jobs/cache-prewarm/run.ts';
import type { RunLedger, WorkerAuthorisation } from './jobs/run-control.ts';
import type { TrackedScopeLock } from './runtime/lock.ts';
import type { BatchRegistration } from './runtime/shutdown.ts';
import {
  createScheduler,
  type ScheduledJob,
  type ScheduledOutcome,
  type Scheduler,
} from './runtime/schedule.ts';
import type { Logger } from './runtime/log.ts';

/**
 * The release string the `C-089` envelope carries.
 *
 * The deployable has no build-time version stamp yet; the web area pins the same value
 * (`apps/web/lib/identity/ports.ts`). A release string is a taxonomy field, never a decision input.
 */
export const WORKER_APP_VERSION = '2026.11.0';

/** The locale a system event is filed under; no person's preference is read. */
export const SYSTEM_EVENT_LOCALE: AnalyticsLocale = 'en-NG';

/** Proof the scheduler presents before a job body runs. See the module docstring. */
const SCHEDULER_AUTHORISATION: WorkerAuthorisation = { kind: 'worker-secret' };

/**
 * The targets one cache pre-warm pass renders, from `C-086`'s own request example.
 *
 * The ledger target names the run's Lagos month; a pass that runs on the first minute of a month
 * renders the new month, which is exactly the page a reader asks for next.
 *
 * @param at - The run instant, as `C-001` formats it.
 */
export function prewarmTargetsFor(at: string): readonly string[] {
  const month = lagosDateKeyOf(at)?.slice(0, 7);
  return [
    'record-home',
    'commitment-register:page:1',
    ...(month === undefined ? [] : [`ledger:${month}`]),
    'ward-report:top-20',
    'report-card:latest',
  ];
}

/** Everything the scheduled bodies receive. */
export interface WorkerJobDependencies {
  readonly locks: TrackedScopeLock;
  readonly overdueRuns: RunLedger<OverdueCheckResponse>;
  readonly prewarmRuns: RunLedger<CachePrewarmResponse>;
  readonly overdue: InStateOverdueReader;
  readonly events: OverdueEventSink;
  readonly pages: PublicPageRenderer;
  readonly audit: AppendAuditEventDeps;
  readonly cache: CacheInvalidationPort;
  readonly identifiers: IdentifierPort;
  readonly clock: ClockPort;
  /** `media-process-sweep` reconciliation sweep (`C-096`, `#426`). */
  readonly mediaProcessSweep: MediaProcessSweepPorts;
}

/** `media-process-sweep` body seam. */
export type MediaProcessSweepPorts = Parameters<typeof runMediaProcessSweep>[0];

/** Maps the overdue check's result onto the scheduler's terms, counts only. */
function overdueOutcome(result: OverdueCheckRunResult): ScheduledOutcome {
  if (result.kind === 'completed') {
    return {
      kind: 'completed',
      counts: {
        overdueFound: result.response.overdueFound,
        newlyOverdue: result.response.newlyOverdue,
        eventsEmitted: result.response.eventsEmitted,
        cacheInvalidated: result.response.cacheInvalidated.length,
        durationMs: result.response.durationMs,
      },
    };
  }
  if (result.kind === 'skipped') return { kind: 'skipped', reason: result.reason };
  return { kind: 'refused', code: result.failure.code, cause: result.failure.cause };
}

/** Maps the pre-warm's result onto the scheduler's terms, counts only. */
function prewarmOutcome(result: CachePrewarmRunResult): ScheduledOutcome {
  if (result.kind === 'completed') {
    return {
      kind: 'completed',
      counts: {
        pagesRendered: result.response.pagesRendered,
        pagesFailed: result.response.pagesFailed,
      },
    };
  }
  if (result.kind === 'skipped') return { kind: 'skipped', reason: result.reason };
  return { kind: 'refused', code: result.failure.code, cause: result.failure.cause };
}

/**
 * Build the two scheduled jobs `C-083` and `C-086` describe, wired to the adapters the deployment
 * supplies.
 *
 * @param deps - The shared effects every job receives.
 */
export function buildScheduledJobs(deps: WorkerJobDependencies): readonly ScheduledJob[] {
  return [
    {
      job: OVERDUE_CHECK_REGISTRATION.job,
      contract: OVERDUE_CHECK_REGISTRATION.contract,
      schedule: OVERDUE_CHECK_REGISTRATION.schedule,
      runKeyFor: OVERDUE_CHECK_REGISTRATION.runKeyFor,
      execute: async ({ at, runKey, correlationId }) => {
        const result = await runOverdueCheck(
          { job: OVERDUE_CHECK_REGISTRATION.job, runKey, asOf: at, dryRun: false },
          {
            authorisation: SCHEDULER_AUTHORISATION,
            appVersion: WORKER_APP_VERSION,
            locale: SYSTEM_EVENT_LOCALE,
            correlationId,
          },
          {
            runs: deps.overdueRuns,
            locks: deps.locks,
            overdue: deps.overdue,
            events: deps.events,
            audit: deps.audit,
            cache: deps.cache,
            identifiers: deps.identifiers,
            clock: deps.clock,
          },
        );
        return overdueOutcome(result);
      },
    },
    {
      job: CACHE_PREWARM_REGISTRATION.job,
      contract: CACHE_PREWARM_REGISTRATION.contract,
      schedule: CACHE_PREWARM_REGISTRATION.schedule,
      runKeyFor: CACHE_PREWARM_REGISTRATION.runKeyFor,
      execute: async ({ at, runKey, correlationId }) => {
        const result = await runCachePrewarm(
          {
            job: CACHE_PREWARM_REGISTRATION.job,
            runKey,
            targets: prewarmTargetsFor(at),
          },
          { authorisation: SCHEDULER_AUTHORISATION, correlationId },
          {
            runs: deps.prewarmRuns,
            locks: deps.locks,
            pages: deps.pages,
            audit: deps.audit,
            clock: deps.clock,
          },
        );
        return prewarmOutcome(result);
      },
    },
    {
      // `media-process-sweep` (`C-096`, `#426`): scheduled reconciliation; not a `media-process` tick.
      job: MEDIA_PROCESS_SWEEP_REGISTRATION.job,
      contract: MEDIA_PROCESS_SWEEP_REGISTRATION.contract,
      schedule: MEDIA_PROCESS_SWEEP_REGISTRATION.schedule,
      // Untracked by the run ledger (`C-096`): scheduler-internal dispatch key, never a ledger run key.
      runKeyFor: (at) => `${MEDIA_PROCESS_SWEEP_REGISTRATION.job}:${at}`,
      execute: async () => {
        const result = await runMediaProcessSweep(deps.mediaProcessSweep);
        if (result.kind === 'skipped') return { kind: 'skipped', reason: result.reason };
        if (result.kind === 'refused') {
          return { kind: 'refused', code: result.failure.code, cause: result.failure.cause };
        }
        return {
          kind: 'completed',
          counts: { reclaimed: result.reclaimed, failed: result.failed, scanned: result.scanned },
        };
      },
    },
  ];
}

/** What the scheduler needs besides the jobs. */
export interface WorkerSchedulerOptions {
  readonly clock: { now(): Date };
  readonly logger: Logger;
  readonly beginBatch: (runKey: string) => BatchRegistration;
  readonly newCorrelationId: () => string;
}

/**
 * Build the scheduler over the two job entries.
 *
 * @param deps - The shared effects.
 * @param options - The clock, the logger and the shutdown seam.
 */
export function createWorkerScheduler(
  deps: WorkerJobDependencies,
  options: WorkerSchedulerOptions,
): Scheduler {
  return createScheduler({
    jobs: buildScheduledJobs(deps),
    clock: options.clock,
    logger: options.logger,
    beginBatch: options.beginBatch,
    newCorrelationId: options.newCorrelationId,
  });
}
