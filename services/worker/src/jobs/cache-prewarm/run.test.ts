/**
 * The cache pre-warm (`C-086`; `NFR-001`, `NFR-002`, `NFR-003`, `NFR-010`).
 *
 * The cases drive the real body over in-memory doubles: what the request accepts, what a pass counts,
 * what it refuses, and what it leaves alone when a dependency or a suppression rule says stop.
 */
import { describe, expect, it } from 'vitest';
import type { AuditAppendPort, AuditEventRecord, ClockPort } from '@odp/domain';
import { createDeterministicIds, createFixedClock } from '@odp/platform/testing';
import {
  SYSTEM_ACTOR_ID,
  type CompletedRun,
  type LockHandle,
  type RunLedger,
  type ScopeLock,
  type WorkerAuthorisation,
} from '../run-control.ts';
import {
  CACHE_PREWARM_LOCK_SCOPE,
  CACHE_PREWARM_REGISTRATION,
  prewarmRunKeyFor,
  readCachePrewarmRequest,
  type CachePrewarmResponse,
} from './index.ts';
import {
  prewarmRunIdFor,
  runCachePrewarm,
  type CachePrewarmContext,
  type CachePrewarmPorts,
  type PageRenderOutcome,
  type PublicPageRenderer,
} from './run.ts';

const AT = '2026-11-19T10:10:04Z';
const RUN_KEY = 'cache-prewarm:2026-11-19T10:10';
const AUTHORISED: WorkerAuthorisation = { kind: 'worker-secret' };
const CONTEXT: CachePrewarmContext = { authorisation: AUTHORISED };

/** A run ledger a test can inspect. */
function memoryRunLedger(): RunLedger<CachePrewarmResponse> & {
  readonly records: Map<string, CompletedRun<CachePrewarmResponse>>;
} {
  const records = new Map<string, CompletedRun<CachePrewarmResponse>>();
  return {
    records,
    async read(runKey) {
      return records.get(runKey) ?? null;
    },
    async complete(runKey, response, at) {
      records.set(runKey, { response, completedAt: at });
    },
  };
}

/** A lock a test can hold from elsewhere. */
function memoryLock(): ScopeLock & { held: boolean; readonly scopes: string[] } {
  const scopes: string[] = [];
  const handle: LockHandle = { release: async () => {} };
  const lock = {
    held: false,
    scopes,
    async acquire(scope: string) {
      scopes.push(scope);
      return lock.held ? null : handle;
    },
  };
  return lock;
}

/** A renderer with a scripted outcome per target. */
function scriptedRenderer(
  outcomes: Readonly<Record<string, PageRenderOutcome | 'throws'>>,
): PublicPageRenderer & { readonly calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async render(target) {
      calls.push(target);
      const outcome = outcomes[target];
      if (outcome === 'throws' || outcome === undefined) throw new Error('store unavailable');
      return outcome;
    },
  };
}

/** An audit store that records appends and can refuse. */
function recordingAudit(options: { readonly fail?: boolean } = {}): AuditAppendPort & {
  readonly records: AuditEventRecord[];
} {
  const records: AuditEventRecord[] = [];
  return {
    records,
    async append(event) {
      if (options.fail === true) throw new Error('audit store unavailable');
      records.push(event);
      return { sequence: records.length };
    },
  };
}

/** One complete port bundle over fresh doubles. */
function harness(
  options: {
    readonly outcomes?: Readonly<Record<string, PageRenderOutcome | 'throws'>>;
    readonly auditFails?: boolean;
    readonly lockHeld?: boolean;
    readonly ledger?: RunLedger<CachePrewarmResponse>;
    readonly clock?: ClockPort;
  } = {},
): {
  readonly ports: CachePrewarmPorts;
  readonly renderer: ReturnType<typeof scriptedRenderer>;
  readonly audit: ReturnType<typeof recordingAudit>;
  readonly lock: ReturnType<typeof memoryLock>;
  readonly ledger: RunLedger<CachePrewarmResponse>;
} {
  const renderer = scriptedRenderer(
    options.outcomes ?? {
      'record-home': { ok: true, renderedAt: '2026-11-19T10:10:04Z', bytes: 10 },
      'commitment-register:page:1': { ok: true, renderedAt: '2026-11-19T10:10:05Z', bytes: 20 },
    },
  );
  const audit = recordingAudit(options.auditFails === true ? { fail: true } : {});
  const lock = memoryLock();
  lock.held = options.lockHeld === true;
  const ledger = options.ledger ?? memoryRunLedger();
  const ids = createDeterministicIds();

  return {
    renderer,
    audit,
    lock,
    ledger,
    ports: {
      runs: ledger,
      locks: lock,
      pages: renderer,
      audit: { store: audit, identifiers: ids },
      clock: options.clock ?? createFixedClock(AT),
    },
  };
}

/** The request `C-086` prints. */
function request(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    job: 'cache-prewarm',
    runKey: RUN_KEY,
    targets: ['record-home', 'commitment-register:page:1'],
    ...overrides,
  };
}

describe('the pre-warm request (C-086)', () => {
  it('accepts the contract’s own request, qualifiers and all', () => {
    const reading = readCachePrewarmRequest(
      request({
        targets: [
          'record-home',
          'commitment-register:page:1',
          'ledger:2026-11',
          'ward-report:top-20',
          'report-card:latest',
        ],
      }),
    );

    expect(reading.ok).toBe(true);
    if (!reading.ok) return;
    expect(reading.request.job).toBe('cache-prewarm');
    expect(reading.request.targets).toHaveLength(5);
  });

  it('refuses a missing job, runKey or target list', () => {
    const reading = readCachePrewarmRequest({});
    expect(reading.ok).toBe(false);
    if (reading.ok) return;
    expect(reading.failure.code).toBe('VALIDATION_FAILED');
    expect(reading.failure.fields).toEqual({
      job: 'REQUIRED',
      runKey: 'REQUIRED',
      targets: 'REQUIRED',
    });
  });

  it('refuses an unknown target with ENUM_MISMATCH and a malformed one with PATTERN_MISMATCH', () => {
    const unknown = readCachePrewarmRequest(request({ targets: ['record-home', 'sessions'] }));
    expect(unknown.ok === false && unknown.failure.fields['targets']).toBe('ENUM_MISMATCH');

    const malformed = readCachePrewarmRequest(request({ targets: ['record home'] }));
    expect(malformed.ok === false && malformed.failure.fields['targets']).toBe('PATTERN_MISMATCH');
  });

  it('refuses a run key that is not a Lagos minute of this job', () => {
    const reading = readCachePrewarmRequest(request({ runKey: 'overdue-check:2026-11-19' }));
    expect(reading.ok).toBe(false);
  });

  it('names the Lagos minute across a UTC midnight', () => {
    expect(prewarmRunKeyFor('2026-11-18T23:30:00Z')).toBe('cache-prewarm:2026-11-19T00:30');
    expect(prewarmRunKeyFor('2026-11-19T10:10:04Z')).toBe('cache-prewarm:2026-11-19T11:10');
    expect(prewarmRunKeyFor('not an instant')).toBeNull();
  });

  it('registers the job name, contract, run key, lock scope and Lagos schedule', () => {
    expect(CACHE_PREWARM_REGISTRATION.job).toBe('cache-prewarm');
    expect(CACHE_PREWARM_REGISTRATION.contract).toBe('C-086');
    expect(CACHE_PREWARM_REGISTRATION.runKeyFor(AT)).toBe('cache-prewarm:2026-11-19T11:10');
    expect(CACHE_PREWARM_REGISTRATION.lockScope).toBe(CACHE_PREWARM_LOCK_SCOPE);
    expect(CACHE_PREWARM_REGISTRATION.schedule).toEqual({
      cron: '*/10 * * * *',
      timeZone: 'Africa/Lagos',
    });
  });
});

describe('a completed pass (C-086)', () => {
  it('answers in the contract’s exact response shape', async () => {
    const h = harness();
    const result = await runCachePrewarm(request(), CONTEXT, h.ports);

    expect(result.kind).toBe('completed');
    if (result.kind !== 'completed') return;
    expect(result.response).toEqual({
      job: 'cache-prewarm',
      runKey: RUN_KEY,
      outcome: 'completed',
      pagesRendered: 2,
      pagesFailed: 0,
      oldestRenderedAt: '2026-11-19T10:10:04Z',
      bytesWritten: 30,
    });
    expect(Object.keys(result.response).sort()).toEqual(
      [
        'bytesWritten',
        'job',
        'oldestRenderedAt',
        'outcome',
        'pagesFailed',
        'pagesRendered',
        'runKey',
      ].sort(),
    );
  });

  it('renders every target in the order the request listed them', async () => {
    const h = harness();
    await runCachePrewarm(request(), CONTEXT, h.ports);
    expect(h.renderer.calls).toEqual(['record-home', 'commitment-register:page:1']);
  });

  it('writes one audit record as the system actor, carrying counts only', async () => {
    const h = harness();
    await runCachePrewarm(request(), CONTEXT, h.ports);

    expect(h.audit.records).toHaveLength(1);
    const [record] = h.audit.records;
    expect(record?.actorId).toBe(SYSTEM_ACTOR_ID);
    expect(record?.actorRole).toBe('system');
    expect(record?.action).toBe('cache_prewarm.completed');
    expect(record?.entityId).toBe('run_20261119T1010');
    expect(record?.reason).toContain('2 page(s) rendered');
  });

  it('records the completed pass under its run key and releases the scope lock', async () => {
    const h = harness();
    await runCachePrewarm(request(), CONTEXT, h.ports);
    expect((await h.ledger.read(RUN_KEY))?.response.pagesRendered).toBe(2);
    expect(h.lock.scopes).toEqual([CACHE_PREWARM_LOCK_SCOPE]);
  });

  it('answers 200 with pagesFailed when some pages were left cold', async () => {
    const h = harness({
      outcomes: {
        'record-home': { ok: true, renderedAt: '2026-11-19T10:10:04Z', bytes: 10 },
        'commitment-register:page:1': { ok: false, reason: 'STORE_UNAVAILABLE' },
      },
    });
    const result = await runCachePrewarm(request(), CONTEXT, h.ports);

    expect(result.kind).toBe('completed');
    if (result.kind !== 'completed') return;
    expect(result.response.pagesRendered).toBe(1);
    expect(result.response.pagesFailed).toBe(1);
  });
});

describe('a refused pass (C-086)', () => {
  it('refuses SERVICE_DEGRADED with pagesSkipped when no target could be rendered', async () => {
    const h = harness({
      outcomes: {
        'record-home': { ok: false, reason: 'STORE_UNAVAILABLE' },
        'commitment-register:page:1': 'throws',
      },
    });
    const result = await runCachePrewarm(request(), CONTEXT, h.ports);

    expect(result.kind).toBe('refused');
    if (result.kind !== 'refused') return;
    expect(result.failure.code).toBe('SERVICE_DEGRADED');
    expect(result.failure.cause).toBe('PRIMARY_STORE_UNAVAILABLE');
    expect(result.failure.pagesSkipped).toBe(2);
    expect(h.audit.records).toHaveLength(0);
    expect(await h.ledger.read(RUN_KEY)).toBeNull();
  });

  it('refuses POLICY_VIOLATION and names the target that would expose a suppressed figure', async () => {
    const h = harness({
      outcomes: {
        'record-home': { ok: true, renderedAt: '2026-11-19T10:10:04Z', bytes: 10 },
        'commitment-register:page:1': { ok: false, reason: 'SUPPRESSED_FIGURE' },
      },
    });
    const result = await runCachePrewarm(request(), CONTEXT, h.ports);

    expect(result.kind).toBe('refused');
    if (result.kind !== 'refused') return;
    expect(result.failure.code).toBe('POLICY_VIOLATION');
    expect(result.failure.cause).toBe('SUPPRESSED_FIGURE_EXPOSED');
    expect(result.failure.skippedTargets).toEqual(['commitment-register:page:1']);
    expect(h.audit.records).toHaveLength(0);
    expect(await h.ledger.read(RUN_KEY)).toBeNull();
  });

  it('does not record a completed pass when the audit append refuses', async () => {
    const h = harness({ auditFails: true });
    const result = await runCachePrewarm(request(), CONTEXT, h.ports);

    expect(result.kind === 'refused' && result.failure.code).toBe('SERVICE_DEGRADED');
    expect(await h.ledger.read(RUN_KEY)).toBeNull();
  });
});

describe('run controls (services/worker/AGENTS.md)', () => {
  it('answers the prior result unchanged for a completed run key', async () => {
    const ledger = memoryRunLedger();
    const first = harness({ ledger });
    const firstResult = await runCachePrewarm(request(), CONTEXT, first.ports);
    expect(firstResult.kind).toBe('completed');

    const second = harness({ ledger });
    const replay = await runCachePrewarm(request(), CONTEXT, second.ports);

    expect(replay.kind).toBe('refused');
    if (replay.kind !== 'refused') return;
    expect(replay.failure.code).toBe('CONFLICT_ALREADY_DECIDED');
    expect(replay.failure.cause).toBe('RUN_KEY_ALREADY_COMPLETED');
    expect(second.renderer.calls).toHaveLength(0);
    expect(second.audit.records).toHaveLength(0);
  });

  it('exits cleanly when another instance holds the scope', async () => {
    const h = harness({ lockHeld: true });
    const result = await runCachePrewarm(request(), CONTEXT, h.ports);

    expect(result).toEqual({ kind: 'skipped', reason: 'LOCK_HELD' });
    expect(h.renderer.calls).toHaveLength(0);
    expect(h.audit.records).toHaveLength(0);
  });

  it('stops when a body is entered without the worker-secret proof', async () => {
    const h = harness();
    const forged = {
      ...CONTEXT,
      authorisation: { kind: 'session' },
    } as unknown as CachePrewarmContext;

    await expect(runCachePrewarm(request(), forged, h.ports)).rejects.toThrow(/worker-secret/);
    expect(h.renderer.calls).toHaveLength(0);
  });

  it('builds an audit identifier of the record form from the run key', () => {
    expect(prewarmRunIdFor(RUN_KEY)).toBe('run_20261119T1010');
    expect(prewarmRunIdFor(RUN_KEY)).toMatch(/^[a-z]{3}_[0-9A-Z]{4,26}$/);
  });
});
