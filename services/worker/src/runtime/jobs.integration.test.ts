/**
 * The wired worker against the disposable stack (`C-083`, `C-086`; `services/worker/AGENTS.md`
 * Checks: "A replay test per job ... A contention test per job").
 *
 * This is the one suite that runs the real adapters together: the PostgreSQL advisory lock, the
 * durable run ledger over the idempotency store, the analytics sink and the audit append, on a
 * database created and migrated for this run alone. The overdue set itself is scripted, because
 * `listOverdue` is the decision repository's read and its own suite owns that rule; everything the
 * job does with the rows — the events, the audit record, the completed run key and the replay — is
 * real.
 *
 * The suite skips when no `DATABASE_URL` is configured, exactly as the `packages/db` suites do; CI
 * starts the disposable stack and exports one.
 */
import { readdir, readFile } from 'node:fs/promises';

import { createDatabase, type DatabaseHandle } from '@odp/db';
import type { CacheInvalidationPort, OverdueSubmission } from '@odp/domain';
import { createDeterministicIds, createFixedClock } from '@odp/platform/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  OVERDUE_CHECK_LOCK_SCOPE,
  type OverdueCheckResponse,
} from '../jobs/overdue-check/index.ts';
import {
  runOverdueCheck,
  type InStateOverdueReader,
  type OverdueCheckPorts,
} from '../jobs/overdue-check/run.ts';
import type { CachePrewarmResponse } from '../jobs/cache-prewarm/index.ts';
import type { PublicPageRenderer } from '../jobs/cache-prewarm/run.ts';
import type { WorkerAuthorisation } from '../jobs/run-control.ts';
import {
  WORKER_APP_VERSION,
  SYSTEM_EVENT_LOCALE,
  buildScheduledJobs,
  createWorkerScheduler,
  type WorkerJobDependencies,
} from '../scheduler.ts';
import { createAnalyticsEventSink } from './analytics.ts';
import { createAuditAppendDeps } from './audit.ts';
import { createPostgresScopeLock } from './lock.ts';
import { createJsonLogger } from './log.ts';
import { createIdempotencyRunLedger } from './runs.ts';

const AS_OF = '2026-11-19T05:00:00Z';
const RUN_KEY = 'overdue-check:2026-11-19';
const CONTEXT = {
  authorisation: { kind: 'worker-secret' } satisfies WorkerAuthorisation,
  appVersion: WORKER_APP_VERSION,
  locale: SYSTEM_EVENT_LOCALE,
} as const;

/** The migrations the disposable database is built from, in journal order. */
const MIGRATIONS = new URL('../../../../packages/db/drizzle/', import.meta.url);

/** The repository `.env` a local run reads when the process environment has no database. */
const LOCAL_ENV = new URL('../../../../.env', import.meta.url);

/** Reads `DATABASE_URL` from the process or, locally, from the git-ignored development file. */
async function resolveDatabaseUrl(): Promise<string | null> {
  const fromProcess = process.env['DATABASE_URL'];
  if (fromProcess !== undefined && fromProcess !== '') return fromProcess;
  try {
    const contents = await readFile(LOCAL_ENV, 'utf8');
    for (const line of contents.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('DATABASE_URL=')) continue;
      return trimmed.slice('DATABASE_URL='.length);
    }
  } catch {
    return null;
  }
  return null;
}

/** The same connection string against another database on the same server. */
function withDatabase(connectionString: string, name: string): string {
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  return url.toString();
}

/** The overdue row the scripted read answers with. */
function overdueRow(): OverdueSubmission {
  return {
    submissionId: 'sub_01J9Z7D8F1H3J5L7N9P1Q3R5ST',
    reference: 'ODP-004821',
    submittedAt: '2026-10-20T09:00:00Z',
    daysOverdue: 9,
  };
}

/** A renderer the overdue tick never reaches. */
const PAGES: PublicPageRenderer = {
  async render() {
    throw new Error('the overdue tick renders no page');
  },
};

/** The cache family invalidator, recorded rather than talking to Redis. */
function memoryCache(): CacheInvalidationPort & { readonly families: string[] } {
  const families: string[] = [];
  return {
    families,
    async invalidate(invalidation) {
      families.push(invalidation.family);
      return { generation: families.length };
    },
  };
}

const databaseUrl = await resolveDatabaseUrl();

describe.skipIf(databaseUrl === null)('the wired worker (C-083)', () => {
  let handle: DatabaseHandle;
  let serverUrl = '';
  let databaseName = '';

  beforeAll(async () => {
    const base = await resolveDatabaseUrl();
    if (base === null) throw new Error('DATABASE_URL disappeared before the suite started');
    serverUrl = base;
    databaseName = `odp_worker_${String(process.pid)}_${String(Date.now())}`;

    const admin = createDatabase({
      connectionString: withDatabase(serverUrl, 'postgres'),
      applicationName: 'odp-worker-test',
    });
    try {
      await admin.pool.query(`create database "${databaseName}"`);
    } finally {
      await admin.close();
    }

    handle = createDatabase({
      connectionString: withDatabase(serverUrl, databaseName),
      applicationName: 'odp-worker-test',
    });

    const files = (await readdir(MIGRATIONS))
      .filter((file) => file.endsWith('.sql'))
      .sort((left, right) => left.localeCompare(right));
    for (const file of files) {
      const sql = await readFile(new URL(file, MIGRATIONS), 'utf8');
      await handle.pool.query(sql);
    }
  }, 180_000);

  afterAll(async () => {
    await handle?.close();
    if (databaseName === '') return;
    const admin = createDatabase({
      connectionString: withDatabase(serverUrl, 'postgres'),
      applicationName: 'odp-worker-test',
    });
    try {
      await admin.pool.query(`drop database if exists "${databaseName}" with (force)`);
    } finally {
      await admin.close();
    }
  }, 60_000);

  /** A fresh adapter bundle over the disposable database. */
  function harness(): {
    readonly ports: OverdueCheckPorts;
    readonly deps: WorkerJobDependencies;
    readonly held: ReturnType<typeof createPostgresScopeLock>;
    readonly cache: ReturnType<typeof memoryCache>;
  } {
    const clock = createFixedClock(AS_OF);
    const identifiers = createDeterministicIds();
    const locks = createPostgresScopeLock(handle.pool);
    // A second lock instance is a second worker: it holds its own session on the same server.
    const held = createPostgresScopeLock(handle.pool);
    const events = createAnalyticsEventSink(handle.db);
    const audit = createAuditAppendDeps(handle.db, identifiers);
    const cache = memoryCache();
    const overdue: InStateOverdueReader = {
      async listInStateOverdue() {
        return { rows: [overdueRow()], nextCursor: null };
      },
    };
    const overdueRuns = createIdempotencyRunLedger<OverdueCheckResponse>({ database: handle });
    const prewarmRuns = createIdempotencyRunLedger<CachePrewarmResponse>({ database: handle });

    return {
      cache,
      held,
      ports: {
        runs: overdueRuns,
        locks,
        overdue,
        events,
        audit,
        cache,
        identifiers,
        clock,
      },
      deps: {
        locks,
        overdueRuns,
        prewarmRuns,
        overdue,
        events,
        pages: PAGES,
        audit,
        cache,
        identifiers,
        clock,
        mediaProcessSweep: {
          attachments: {} as never,
          locks,
          runs: { attemptUsed: async () => 0, lastClaimAt: async () => null, lastStage: async () => null },
          clock,
          clearVariants: async () => undefined,
        },
      },
    };
  }

  const request = { job: 'overdue-check', runKey: RUN_KEY, asOf: AS_OF, dryRun: false };

  it('answers a missing run key without writing one, so a rehearsal leaves no trace', async () => {
    const h = harness();
    const key = 'overdue-check:2026-11-20';
    await expect(h.ports.runs.read(key)).resolves.toBeNull();
    const stored = await handle.pool.query<{ count: string }>(
      'select count(*)::text as count from idempotency_record where key = $1',
      [key],
    );
    expect(stored.rows[0]?.count).toBe('0');
  }, 60_000);

  it('runs the job, records the run and replays it unchanged', async () => {
    const h = harness();
    const first = await runOverdueCheck(request, CONTEXT, h.ports);
    expect(first.kind).toBe('completed');
    if (first.kind !== 'completed') return;

    const events = await handle.pool.query<{ count: string }>(
      'select count(*)::text as count from analytics_event',
    );
    expect(events.rows[0]?.count).toBe('1');

    const audit = await handle.pool.query<{ count: string }>(
      'select count(*)::text as count from audit_event',
    );
    expect(audit.rows[0]?.count).toBe('1');

    const ledger = await handle.pool.query<{ state: string; response: unknown }>(
      "select state, response from idempotency_record where scope = 'worker.job' and key = $1",
      [RUN_KEY],
    );
    expect(ledger.rows[0]?.state).toBe('completed');

    const replay = await runOverdueCheck(request, CONTEXT, h.ports);
    expect(replay.kind).toBe('refused');
    if (replay.kind !== 'refused') return;
    expect(replay.failure.code).toBe('CONFLICT_ALREADY_DECIDED');
    expect(replay.failure.cause).toBe('RUN_KEY_ALREADY_COMPLETED');
    expect(replay.failure.prior).toEqual(first.response);

    // The replay wrote nothing: still one event, one audit record, one invalidation round.
    const after = await handle.pool.query<{ events: string; audits: string }>(
      'select (select count(*)::text from analytics_event) as events, (select count(*)::text from audit_event) as audits',
    );
    expect(after.rows[0]).toEqual({ events: '1', audits: '1' });
  }, 60_000);

  it('exits cleanly when another instance holds the scope', async () => {
    const h = harness();
    const countStored = async (): Promise<string | undefined> => {
      const stored = await handle.pool.query<{ count: string }>(
        "select count(*)::text as count from idempotency_record where scope = 'worker.job' and key = $1",
        [RUN_KEY],
      );
      return stored.rows[0]?.count;
    };

    const before = await countStored();
    const other = await h.held.acquire(OVERDUE_CHECK_LOCK_SCOPE);
    expect(other).not.toBeNull();

    const result = await runOverdueCheck(request, CONTEXT, h.ports);
    expect(result).toEqual({ kind: 'skipped', reason: 'LOCK_HELD' });
    // A contended run records nothing: the other instance owns the batch.
    expect(await countStored()).toBe(before);

    await other?.release();
    // The scope is free again: the next attempt reaches the job, which replays or completes.
    const retried = await runOverdueCheck(request, CONTEXT, h.ports);
    expect(retried.kind).not.toBe('skipped');
    expect(await countStored()).toBe('1');
  }, 60_000);

  it('registers both contracts and dispatches the overdue tick through the scheduler', async () => {
    const h = harness();
    const jobs = buildScheduledJobs(h.deps);
    expect(jobs.map((job) => [job.job, job.contract, job.schedule.cron])).toEqual([
      ['overdue-check', 'C-083', '0 6 * * *'],
      ['cache-prewarm', 'C-086', '*/10 * * * *'],
      ['media-process-sweep', 'C-096', '*/5 * * * *'],
    ]);

    // Whether this suite already completed the key or not, the tick must answer a completed run key
    // with the replay refusal rather than working twice.
    await runOverdueCheck(request, CONTEXT, h.ports);

    const scheduler = createWorkerScheduler(h.deps, {
      clock: h.deps.clock,
      logger: createJsonLogger({ sink: { write() {} } }),
      beginBatch: () => ({ complete() {} }),
      newCorrelationId: () => 'req_01J9ZB3E5F7G9H1J3K5L7M9NPQ',
    });

    // 05:00Z is 06:00 in Lagos: both the daily schedule and the ten-minute schedule are due.
    const results = await scheduler.tick(new Date(AS_OF));
    expect(results.map((result) => result.job).sort()).toEqual(['cache-prewarm', 'media-process-sweep', 'overdue-check']);

    const overdue = results.find((result) => result.job === 'overdue-check');
    expect(overdue?.runKey).toBe(RUN_KEY);
    expect(overdue?.outcome).toEqual({
      kind: 'refused',
      code: 'CONFLICT_ALREADY_DECIDED',
      cause: 'RUN_KEY_ALREADY_COMPLETED',
    });
    await scheduler.stop();

    // The same minute is never dispatched twice.
    await expect(scheduler.tick(new Date(AS_OF))).resolves.toHaveLength(0);
  }, 60_000);
});
