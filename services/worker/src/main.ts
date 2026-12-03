/**
 * The worker entry point (`services/worker/AGENTS.md` Structure: `src/main.ts`).
 *
 * Boot order is deliberate: read configuration, create the logger, build the adapters the scheduled
 * jobs receive, start the probe listener, start the scheduler, install signal handlers. The probe
 * comes up before any scheduled work so the orchestrator can see readiness, and the signal handlers
 * come last so a `SIGTERM` during boot still drains cleanly.
 *
 * One process owns everything: the primary database handle, the platform bundle (clock, identifiers,
 * read cache), the two adapters each job needs, and the scheduler that dispatches them. A job never
 * builds a port of its own, and nothing here opens a second connection per tick.
 *
 * Configuration is read once through the platform loader, from the environment, and never printed. A
 * missing `DATABASE_URL` — or a missing `WORKER_SECRET`, which every scheduled job is authorised by
 * (`C-083` to `C-088`) — fails boot with the variable's name, never its value (`NFR-024`).
 *
 * @module main
 */
import { pathToFileURL } from 'node:url';

import { createAttachmentRepository, createDatabase, type DatabaseHandle } from '@odp/db';
import { createPlatform, loadConfig, type Platform, type PlatformConfig } from '@odp/platform';

import { createMediaSweepRunLedger } from './runtime/media-queue.ts';
import { createWorkerScheduler, type WorkerJobDependencies } from './scheduler.ts';
import { type CachePrewarmResponse } from './jobs/cache-prewarm/index.ts';
import { type OverdueCheckResponse } from './jobs/overdue-check/index.ts';
import { createAnalyticsEventSink } from './runtime/analytics.ts';
import { createAuditAppendDeps } from './runtime/audit.ts';
import { createDatastoreCheck } from './runtime/datastore.ts';
import { createProbeServer, type ProbeServer } from './runtime/health.ts';
import { createPostgresScopeLock } from './runtime/lock.ts';
import { createJsonLogger, newCorrelationId, type Logger } from './runtime/log.ts';
import { createInStateOverdueReader } from './runtime/overdue-reader.ts';
import { createReportingPageRenderer } from './runtime/pages.ts';
import { createReportingPorts } from './runtime/reporting.ts';
import { createIdempotencyRunLedger } from './runtime/runs.ts';
import type { Scheduler } from './runtime/schedule.ts';
import {
  createShutdownController,
  installShutdownSignals,
  type ShutdownController,
} from './runtime/shutdown.ts';

/** The validated boot configuration, with the platform configuration it was read from. */
export interface WorkerConfig {
  readonly port: number;
  readonly host: string;
  readonly databaseUrl: string;
  readonly graceMs: number;
  /** The one validated configuration object every adapter is built from. */
  readonly platform: PlatformConfig;
}

/** A running worker, as a test or a supervisor sees it. */
export interface RunningWorker {
  readonly logger: Logger;
  readonly controller: ShutdownController;
  readonly probes: ProbeServer;
  readonly scheduler: Scheduler;
  readonly port: number;
  /** Drains, releases the listeners and exits through the controller. */
  stop(reason?: string): Promise<void>;
}

/** Test seams: a caller may supply the clients instead of the process opening them. */
export interface StartWorkerOptions {
  readonly logger?: Logger;
  readonly exit?: (code: number) => void;
  readonly platform?: Platform;
  readonly database?: DatabaseHandle;
}

/** Reads the worker settings from the one validated platform configuration. */
function workerConfigFromPlatform(): WorkerConfig {
  const platform = loadConfig();
  return {
    port: platform.worker.port,
    host: platform.worker.host,
    databaseUrl: platform.databaseUrl,
    graceMs: platform.worker.shutdownGraceMs,
    platform,
  };
}

/**
 * Builds the adapters every scheduled job receives.
 *
 * @param database - The primary database handle.
 * @param platform - The platform bundle.
 */
export function buildWorkerDependencies(
  database: DatabaseHandle,
  platform: Platform,
): WorkerJobDependencies {
  const clock = platform.clock;
  return {
    locks: createPostgresScopeLock(database.pool),
    overdueRuns: createIdempotencyRunLedger<OverdueCheckResponse>({ database }),
    prewarmRuns: createIdempotencyRunLedger<CachePrewarmResponse>({ database }),
    overdue: createInStateOverdueReader(database.db),
    events: createAnalyticsEventSink(database.db),
    pages: createReportingPageRenderer({
      reporting: createReportingPorts(database.db, clock),
      clock,
    }),
    audit: createAuditAppendDeps(database.db, platform.ids),
    cache: platform.cacheInvalidation,
    identifiers: platform.ids,
    clock,
    mediaProcessSweep: {
      attachments: createAttachmentRepository(database.db),
      locks: createPostgresScopeLock(database.pool),
      runs: createMediaSweepRunLedger(database),
      clock,
      clearVariants: async (attachmentId) => {
        await platform.mediaStorage.delete(attachmentId);
      },
    },
  };
}

/**
 * Starts the worker's probe listener, scheduler and shutdown machinery.
 *
 * @param config - The validated boot configuration.
 * @param options - Optional client, logger and exit seams, used by a test.
 */
export async function startWorker(
  config: WorkerConfig,
  options: StartWorkerOptions = {},
): Promise<RunningWorker> {
  const logger = options.logger ?? createJsonLogger();
  const platform = options.platform ?? createPlatform(config.platform);
  const database =
    options.database ??
    createDatabase({
      connectionString: config.databaseUrl,
      applicationName: 'odp-worker',
    });

  const dependencies = buildWorkerDependencies(database, platform);
  const probeHolder: { server?: ProbeServer } = {};
  const schedulerHolder: { scheduler?: Scheduler } = {};

  const controller = createShutdownController({
    logger,
    graceMs: config.graceMs,
    onDrained: async () => {
      // Stop the minute tick first: a tick during drain would only be refused a batch.
      await schedulerHolder.scheduler?.stop();
      await probeHolder.server?.stop();
      await platform.close();
      await database.close();
    },
    ...(options.exit === undefined ? {} : { exit: options.exit }),
  });

  const probes = createProbeServer({
    port: config.port,
    host: config.host,
    controller,
    checkDatastore: createDatastoreCheck(config.databaseUrl),
    logger,
  });
  probeHolder.server = probes;

  const scheduler = createWorkerScheduler(dependencies, {
    clock: platform.clock,
    logger,
    // The shutdown controller owns the grace period; the lease releases any scope this batch still
    // holds if the period expires before the job's own `finally` path runs.
    beginBatch: (runKey) =>
      controller.registerBatch({
        id: runKey,
        release: () => dependencies.locks.releaseHeld(),
      }),
    newCorrelationId,
  });
  schedulerHolder.scheduler = scheduler;

  const port = await probes.start();
  logger.info('worker.started', { port });
  scheduler.start();

  return {
    logger,
    controller,
    probes,
    scheduler,
    port,
    stop: (reason = 'requested') => controller.stop(reason),
  };
}

/** Boots from the real environment and installs the signal handlers. */
async function main(): Promise<void> {
  const logger = createJsonLogger();
  try {
    loadLocalEnvironment();
    const config = workerConfigFromPlatform();
    const worker = await startWorker(config, { logger });
    installShutdownSignals({ controller: worker.controller, logger });
  } catch (error) {
    logger.error('worker.boot_failed', { error });
    process.exitCode = 1;
  }
}

/**
 * Loads the repository `.env` when the process was started without one.
 *
 * `next start` reads `.env` itself; the worker runs under plain `node`, so the local development
 * stack's values would otherwise be invisible. A deployed container sets its variables in the
 * environment and has no `.env`; a missing file is therefore not an error. Values already present in
 * `process.env` win, which is what lets CI and production override the file.
 */
function loadLocalEnvironment(): void {
  if (process.env['DATABASE_URL'] !== undefined) return;
  try {
    process.loadEnvFile(new URL('../../../.env', import.meta.url));
  } catch {
    // No local file: the container environment is the source.
  }
}

// Start only when this file is the process entry point, so importing it in a test does not boot.
const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  void main();
}
