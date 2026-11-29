/**
 * The overdue check (`C-083`; `FEAT-007`, `FEAT-008`, `EVT-027`).
 *
 * Every case drives the real body against in-memory doubles of the ports it declares, so what is
 * asserted is the job's own behaviour: the request it accepts, the rule it applies, the events and
 * the audit record it writes, what it does when a dependency refuses, and the exact response shape
 * the frozen contract prints.
 */
import { describe, expect, it } from 'vitest';
import { analyticsEventDefinition } from '@odp/domain';
import type {
  AnalyticsEmitRequest,
  AuditAppendPort,
  AuditEventRecord,
  CacheFamily,
  CacheInvalidationPort,
  OverdueSubmission,
} from '@odp/domain';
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
  OVERDUE_CHECK_LOCK_SCOPE,
  OVERDUE_CHECK_REGISTRATION,
  OVERDUE_RUN_KEY_PATTERN,
  overdueRunKeyFor,
  readOverdueCheckRequest,
  type OverdueCheckResponse,
} from './index.ts';
import {
  OVERDUE_PAGE_LIMIT,
  applyOverdueRule,
  runOverdueCheck,
  type ClaimingRunLedger,
  type InStateOverdueReader,
  type OverdueCheckContext,
  type OverdueCheckPorts,
  type OverdueEventSink,
  type OverduePage,
  type OverdueRunLedger,
} from './run.ts';

const AS_OF = '2026-11-19T06:00:00Z';
const RUN_KEY = 'overdue-check:2026-11-19';

/** The authorisation the transport proves before a body is reached. */
const AUTHORISED: WorkerAuthorisation = { kind: 'worker-secret' };

const CONTEXT: OverdueCheckContext = {
  authorisation: AUTHORISED,
  appVersion: '2026.11.0',
  locale: 'en-NG',
};

/** One overdue row. `daysOverdue` is deliberately unhelpful: the job recomputes it. */
function row(overrides: Partial<OverdueSubmission> = {}): OverdueSubmission {
  return {
    submissionId: 'sub_01J9Z7D8F1H3J5L7N9P1Q3R5ST',
    reference: 'ODP-004821',
    wardId: 'wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM',
    submittedAt: '2026-10-20T09:00:00Z',
    daysOverdue: 999,
    ...overrides,
  };
}

/** An in-memory run ledger, so a replay is a second call rather than a re-implementation. */
function memoryRunLedger(
  options: { readonly completeFailures?: number } = {},
): RunLedger<OverdueCheckResponse> &
  ClaimingRunLedger<OverdueCheckResponse> & {
    readonly records: Map<string, CompletedRun<OverdueCheckResponse>>;
    readonly claims: Set<string>;
  } {
  const records = new Map<string, CompletedRun<OverdueCheckResponse>>();
  // A claim is committed before a run emits, exactly as the durable ledger commits it, so a run whose
  // completion fails leaves the key claimed rather than free to emit again.
  const claims = new Set<string>();
  let failuresLeft = options.completeFailures ?? 0;
  return {
    records,
    claims,
    async read(runKey) {
      return records.get(runKey) ?? null;
    },
    async claim(runKey) {
      const completed = records.get(runKey);
      if (completed !== undefined) return { kind: 'completed', response: completed.response };
      if (claims.has(runKey)) return { kind: 'in-progress' };
      claims.add(runKey);
      return { kind: 'claimed' };
    },
    async complete(runKey, response, at) {
      if (failuresLeft > 0) {
        failuresLeft -= 1;
        throw new Error('the run ledger is unavailable');
      }
      records.set(runKey, { response, completedAt: at });
    },
  };
}

/** A lock a test can hold from somewhere else. */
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

/** A reader with fixed pages, an optional failure, and a record of what it was asked. */
function scriptedReader(
  pages: readonly OverduePage[],
  options: { readonly fail?: boolean } = {},
): InStateOverdueReader & {
  readonly calls: { at: string; cursor: string | null; limit: number }[];
} {
  const calls: { at: string; cursor: string | null; limit: number }[] = [];
  return {
    calls,
    async listInStateOverdue(input) {
      calls.push({ at: input.at, cursor: input.cursor, limit: input.limit });
      if (options.fail === true) throw new Error('primary store unavailable');
      const index = calls.length - 1;
      return pages[index] ?? { rows: [], nextCursor: null };
    },
  };
}

/** A sink that records what it was given and can refuse at a chosen event. */
function recordingSink(options: { readonly failOn?: number } = {}): OverdueEventSink & {
  readonly requests: AnalyticsEmitRequest[];
} {
  const requests: AnalyticsEmitRequest[] = [];
  return {
    requests,
    async emit(request) {
      if (options.failOn !== undefined && requests.length === options.failOn) {
        throw new Error('analytics store unavailable');
      }
      requests.push(request);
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

/** A cache invalidator that records the families it was asked to advance. */
function recordingCache(
  options: { readonly failing?: readonly CacheFamily[] } = {},
): CacheInvalidationPort & {
  readonly families: CacheFamily[];
} {
  const families: CacheFamily[] = [];
  const failing = new Set(options.failing ?? []);
  return {
    families,
    async invalidate(invalidation) {
      if (failing.has(invalidation.family)) throw new Error('cache unavailable');
      families.push(invalidation.family);
      return { generation: families.length };
    },
  };
}

/** One complete port bundle over fresh doubles. */
function harness(
  options: {
    readonly rows?: readonly OverdueSubmission[];
    readonly pages?: readonly OverduePage[];
    readonly readerFails?: boolean;
    readonly sinkFailsOn?: number;
    readonly auditFails?: boolean;
    readonly failingFamilies?: readonly CacheFamily[];
    readonly lockHeld?: boolean;
    readonly ledger?: OverdueRunLedger;
  } = {},
): {
  readonly ports: OverdueCheckPorts;
  readonly reader: ReturnType<typeof scriptedReader>;
  readonly sink: ReturnType<typeof recordingSink>;
  readonly audit: ReturnType<typeof recordingAudit>;
  readonly cache: ReturnType<typeof recordingCache>;
  readonly lock: ReturnType<typeof memoryLock>;
  readonly ledger: OverdueRunLedger;
} {
  const reader = scriptedReader(
    options.pages ?? [{ rows: options.rows ?? [], nextCursor: null }],
    options.readerFails === true ? { fail: true } : {},
  );
  const sink = recordingSink(
    options.sinkFailsOn === undefined ? {} : { failOn: options.sinkFailsOn },
  );
  const audit = recordingAudit(options.auditFails === true ? { fail: true } : {});
  const cache = recordingCache(
    options.failingFamilies === undefined ? {} : { failing: options.failingFamilies },
  );
  const lock = memoryLock();
  lock.held = options.lockHeld === true;
  const ledger = options.ledger ?? memoryRunLedger();
  const ids = createDeterministicIds();
  const clock = createFixedClock(AS_OF);

  return {
    reader,
    sink,
    audit,
    cache,
    lock,
    ledger,
    ports: {
      runs: ledger,
      locks: lock,
      overdue: reader,
      events: sink,
      audit: { store: audit, identifiers: ids },
      cache,
      identifiers: ids,
      clock,
    },
  };
}

/** The request `C-083` prints. */
function request(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { job: 'overdue-check', runKey: RUN_KEY, asOf: AS_OF, dryRun: false, ...overrides };
}

describe('the overdue check request (C-083)', () => {
  it('accepts the contract’s own request', () => {
    const reading = readOverdueCheckRequest(request());
    expect(reading.ok).toBe(true);
    if (!reading.ok) return;
    expect(reading.request).toEqual({
      job: 'overdue-check',
      runKey: RUN_KEY,
      asOf: AS_OF,
      dryRun: false,
    });
  });

  it('defaults dryRun to false and accepts true', () => {
    const without = readOverdueCheckRequest({ job: 'overdue-check', runKey: RUN_KEY, asOf: AS_OF });
    expect(without.ok && without.request.dryRun).toBe(false);
    const dry = readOverdueCheckRequest(request({ dryRun: true }));
    expect(dry.ok && dry.request.dryRun).toBe(true);
  });

  it('refuses a missing job, runKey or asOf with the field that is missing', () => {
    const reading = readOverdueCheckRequest({});
    expect(reading.ok).toBe(false);
    if (reading.ok) return;
    expect(reading.failure.code).toBe('VALIDATION_FAILED');
    expect(reading.failure.fields).toEqual({
      job: 'REQUIRED',
      runKey: 'REQUIRED',
      asOf: 'REQUIRED',
    });
  });

  it('refuses a run key for another job or a malformed instant', () => {
    const wrongJob = readOverdueCheckRequest(request({ runKey: 'cache-prewarm:2026-11-19T06:00' }));
    expect(wrongJob.ok).toBe(false);

    const wrongInstant = readOverdueCheckRequest(request({ asOf: '2026-11-19 06:00' }));
    expect(wrongInstant.ok === false && wrongInstant.failure.fields['asOf']).toBe(
      'PATTERN_MISMATCH',
    );
  });

  it('refuses a run key whose date is not the Lagos day of the run instant', () => {
    const reading = readOverdueCheckRequest(request({ runKey: 'overdue-check:2026-11-18' }));
    expect(reading.ok).toBe(false);
    if (reading.ok) return;
    expect(reading.failure.fields).toEqual({ runKey: 'PATTERN_MISMATCH' });
  });

  it('names the Lagos day across a UTC midnight', () => {
    // 23:30Z on the 18th is 00:30 on the 19th in Lagos.
    expect(overdueRunKeyFor('2026-11-18T23:30:00Z')).toBe('overdue-check:2026-11-19');
    expect(overdueRunKeyFor('2026-11-19T22:59:00Z')).toBe('overdue-check:2026-11-19');
    expect(overdueRunKeyFor('2026-11-19T23:00:00Z')).toBe('overdue-check:2026-11-20');
    expect(overdueRunKeyFor('not an instant')).toBeNull();
  });

  it('accepts the Lagos-rollover key and refuses the UTC one for the same instant', () => {
    const at = '2026-11-18T23:30:00Z';
    const accepted = readOverdueCheckRequest({
      job: 'overdue-check',
      runKey: overdueRunKeyFor(at),
      asOf: at,
    });
    expect(accepted.ok).toBe(true);
    const refused = readOverdueCheckRequest({
      job: 'overdue-check',
      runKey: 'overdue-check:2026-11-18',
      asOf: at,
    });
    expect(refused.ok).toBe(false);
  });

  it('keeps the run-key pattern the contract prints', () => {
    expect(RUN_KEY).toMatch(OVERDUE_RUN_KEY_PATTERN);
  });

  it('registers the job name, contract, run key, lock scope and Lagos schedule', () => {
    expect(OVERDUE_CHECK_REGISTRATION.job).toBe('overdue-check');
    expect(OVERDUE_CHECK_REGISTRATION.contract).toBe('C-083');
    expect(OVERDUE_CHECK_REGISTRATION.runKeyFor(AS_OF)).toBe(RUN_KEY);
    expect(OVERDUE_CHECK_REGISTRATION.lockScope).toBe(OVERDUE_CHECK_LOCK_SCOPE);
    expect(OVERDUE_CHECK_REGISTRATION.schedule).toEqual({
      cron: '0 6 * * *',
      timeZone: 'Africa/Lagos',
    });
  });
});

describe('the twenty-one-day rule (C-083, FEAT-007)', () => {
  it('counts a submission past its deadline and drops one still inside it', () => {
    const counted = applyOverdueRule(
      [
        row({ submittedAt: '2026-10-20T09:00:00Z' }),
        row({ submittedAt: '2026-10-29T05:00:00Z' }),
        row({ submittedAt: '2026-11-05T00:00:00Z' }),
      ],
      AS_OF,
    );

    expect(counted.map((entry) => entry.daysOverdue)).toEqual([9, 1]);
  });

  it('takes the day count from the rule, never from the row', () => {
    const [entry] = applyOverdueRule([row({ daysOverdue: 999 })], AS_OF);
    expect(entry?.daysOverdue).toBe(9);
  });
});

describe('a completed run (C-083)', () => {
  it('answers in the contract’s exact response shape', async () => {
    const h = harness({
      rows: [
        row({ submittedAt: '2026-10-20T09:00:00Z' }),
        row({
          submittedAt: '2026-10-29T05:00:00Z',
          submissionId: 'sub_01J9Z7D8F1H3J5L7N9P1Q3R5SU',
        }),
      ],
    });

    const result = await runOverdueCheck(request(), CONTEXT, h.ports);
    expect(result.kind).toBe('completed');
    if (result.kind !== 'completed') return;

    expect(result.response).toEqual({
      job: 'overdue-check',
      runKey: RUN_KEY,
      outcome: 'completed',
      overdueFound: 2,
      newlyOverdue: 1,
      eventsEmitted: 2,
      cacheInvalidated: ['ledger', 'commitment-register'],
      durationMs: 0,
    });
    expect(Object.keys(result.response).sort()).toEqual(
      [
        'cacheInvalidated',
        'durationMs',
        'eventsEmitted',
        'job',
        'newlyOverdue',
        'outcome',
        'overdueFound',
        'runKey',
      ].sort(),
    );
  });

  it('emits one schema-valid submission_overdue per overdue submission (EVT-027)', async () => {
    const h = harness({
      rows: [
        row({ submittedAt: '2026-10-20T09:00:00Z' }),
        row({ submittedAt: '2026-10-29T05:00:00Z' }),
      ],
    });
    await runOverdueCheck(request(), CONTEXT, h.ports);

    expect(h.sink.requests).toHaveLength(2);
    for (const emitted of h.sink.requests) {
      expect(emitted.event_name).toBe('submission_overdue');
      expect(Object.keys(emitted.properties)).toEqual(['days_overdue']);
      expect(emitted.occurred_at).toBe(AS_OF);
      expect(emitted.platform).toBe('web');
      expect(emitted.app_version).toBe('2026.11.0');
      expect(emitted.user_id).toBeNull();
      expect(emitted.anonymous_id).toBe('sys_20261119');
    }
    expect(h.sink.requests.map((emitted) => emitted.properties['days_overdue'])).toEqual([9, 1]);
  });

  it('emits an event name the analytics taxonomy defines', async () => {
    const h = harness({ rows: [row()] });
    await runOverdueCheck(request(), CONTEXT, h.ports);

    const definition = analyticsEventDefinition('submission_overdue');
    expect(definition).toBeDefined();
    if (definition === undefined) return;
    expect(definition.evt).toBe('EVT-027');
    expect(h.sink.requests[0]?.event_name).toBe(definition.name);
  });

  it('walks every page the read offers, so a busy month is not truncated', async () => {
    const first = [row({ submittedAt: '2026-10-20T09:00:00Z' })];
    const second = [row({ submittedAt: '2026-10-21T09:00:00Z' })];
    const h = harness({
      pages: [
        { rows: first, nextCursor: 'cur_01J9ZB3E5F7G9H1J3K5L7M9NPQ' },
        { rows: second, nextCursor: null },
      ],
    });

    const result = await runOverdueCheck(request(), CONTEXT, h.ports);
    expect(result.kind === 'completed' && result.response.overdueFound).toBe(2);
    expect(h.reader.calls).toHaveLength(2);
    expect(h.reader.calls[0]).toEqual({ at: AS_OF, cursor: null, limit: OVERDUE_PAGE_LIMIT });
    expect(h.reader.calls[1]?.cursor).toBe('cur_01J9ZB3E5F7G9H1J3K5L7M9NPQ');
  });

  it('invalidates the ledger and the register, in the contract’s labels', async () => {
    const h = harness({ rows: [row()] });
    await runOverdueCheck(request(), CONTEXT, h.ports);
    expect(h.cache.families).toEqual(['public_ledger', 'commitment_register']);
  });

  it('writes one audit record as the system actor, carrying counts only', async () => {
    const h = harness({ rows: [row(), row({ submittedAt: '2026-10-29T05:00:00Z' })] });
    await runOverdueCheck(request(), CONTEXT, h.ports);

    expect(h.audit.records).toHaveLength(1);
    const [record] = h.audit.records;
    expect(record?.actorId).toBe(SYSTEM_ACTOR_ID);
    expect(record?.actorRole).toBe('system');
    expect(record?.action).toBe('overdue_check.completed');
    expect(record?.entityType).toBe('Run');
    expect(record?.entityId).toBe('run_20261119');
    expect(record?.occurredAt).toBe(AS_OF);
    expect(record?.reason).toContain('2 submission(s)');
    // No submission identifier, reference or text reaches the log.
    expect(JSON.stringify(record)).not.toContain('sub_');
    expect(JSON.stringify(record)).not.toContain('ODP-');
  });

  it('records the completed run under its run key', async () => {
    const h = harness({ rows: [row()] });
    const result = await runOverdueCheck(request(), CONTEXT, h.ports);
    const completed = await h.ledger.read(RUN_KEY);
    expect(completed?.completedAt).toBe(AS_OF);
    expect(completed?.response).toEqual(result.kind === 'completed' ? result.response : null);
  });

  it('takes the one scope lock and releases it', async () => {
    const h = harness({ rows: [] });
    await runOverdueCheck(request(), CONTEXT, h.ports);
    expect(h.lock.scopes).toEqual([OVERDUE_CHECK_LOCK_SCOPE]);
  });
});

describe('a repeated run key (C-083)', () => {
  it('answers CONFLICT_ALREADY_DECIDED with the prior result and writes nothing again', async () => {
    const ledger = memoryRunLedger();
    const first = harness({ rows: [row()], ledger });
    const firstResult = await runOverdueCheck(request(), CONTEXT, first.ports);
    expect(firstResult.kind).toBe('completed');

    const second = harness({ rows: [row()], ledger });
    const replay = await runOverdueCheck(request(), CONTEXT, second.ports);

    expect(replay.kind).toBe('refused');
    if (replay.kind !== 'refused') return;
    expect(replay.failure.code).toBe('CONFLICT_ALREADY_DECIDED');
    expect(replay.failure.cause).toBe('RUN_KEY_ALREADY_COMPLETED');
    expect(replay.failure.prior).toEqual(
      firstResult.kind === 'completed' ? firstResult.response : null,
    );
    expect(second.sink.requests).toHaveLength(0);
    expect(second.audit.records).toHaveLength(0);
    expect(second.cache.families).toHaveLength(0);
    expect(second.reader.calls).toHaveLength(0);
  });
});

describe('the run key claim (C-083)', () => {
  it('claims the run key before the first event is written', async () => {
    const ledger = memoryRunLedger();
    const h = harness({ rows: [row(), row({ submittedAt: '2026-10-29T05:00:00Z' })], ledger });
    const claimedAtEmit: boolean[] = [];
    const sink: OverdueEventSink = {
      async emit() {
        claimedAtEmit.push(ledger.claims.has(RUN_KEY));
      },
    };

    const result = await runOverdueCheck(request(), CONTEXT, { ...h.ports, events: sink });
    expect(result.kind).toBe('completed');
    expect(claimedAtEmit).toEqual([true, true]);
  });

  it('emits no second set of events when the completion fails after the analytics write', async () => {
    // The failure this test guards: the analytics write landed, the run-key completion then failed,
    // and a replay announced the same submissions again.
    const ledger = memoryRunLedger({ completeFailures: 1 });
    const rows = [row(), row({ submittedAt: '2026-10-29T05:00:00Z' })];

    const first = harness({ rows, ledger });
    const firstResult = await runOverdueCheck(request(), CONTEXT, first.ports);
    expect(firstResult.kind === 'refused' && firstResult.failure.code).toBe('SERVICE_DEGRADED');
    expect(first.sink.requests).toHaveLength(2);
    expect(await ledger.read(RUN_KEY)).toBeNull();

    const replay = harness({ rows, ledger });
    const replayResult = await runOverdueCheck(request(), CONTEXT, replay.ports);
    expect(replayResult.kind === 'refused' && replayResult.failure.code).toBe('SERVICE_DEGRADED');

    expect(replay.sink.requests).toHaveLength(0);
    expect(replay.audit.records).toHaveLength(0);
    expect(replay.cache.families).toHaveLength(0);
    expect(first.sink.requests.length + replay.sink.requests.length).toBe(rows.length);
  });

  it('announces nothing when an earlier attempt claimed the key and never completed it', async () => {
    const ledger = memoryRunLedger();
    await ledger.claim(RUN_KEY, AS_OF);
    const h = harness({ rows: [row()], ledger });

    const result = await runOverdueCheck(request(), CONTEXT, h.ports);
    expect(result.kind).toBe('refused');
    if (result.kind !== 'refused') return;
    expect(result.failure.code).toBe('SERVICE_DEGRADED');
    expect(result.failure.cause).toBe('PRIMARY_STORE_UNAVAILABLE');
    expect(h.sink.requests).toHaveLength(0);
    expect(h.audit.records).toHaveLength(0);
    expect(h.cache.families).toHaveLength(0);
  });

  it('answers the prior result when the claim reports the key already completed', async () => {
    const ledger = memoryRunLedger();
    const first = await runOverdueCheck(
      request(),
      CONTEXT,
      harness({ rows: [row()], ledger }).ports,
    );
    expect(first.kind).toBe('completed');
    if (first.kind !== 'completed') return;

    // A replay whose lookup missed the completed row still learns it from the claim.
    const replay = harness({ rows: [row()], ledger });
    const blind: RunLedger<OverdueCheckResponse> = {
      read: async () => null,
      complete: ledger.complete,
    };
    const result = await runOverdueCheck(request(), CONTEXT, {
      ...replay.ports,
      runs: { ...blind, claim: ledger.claim },
    });

    expect(result.kind).toBe('refused');
    if (result.kind !== 'refused') return;
    expect(result.failure.code).toBe('CONFLICT_ALREADY_DECIDED');
    expect(result.failure.cause).toBe('RUN_KEY_ALREADY_COMPLETED');
    expect(result.failure.prior).toEqual(first.response);
    expect(replay.sink.requests).toHaveLength(0);
  });

  it('stops on a ledger that cannot claim rather than being free to announce twice', async () => {
    const h = harness({ rows: [row()] });
    const withoutClaim: RunLedger<OverdueCheckResponse> = {
      read: async () => null,
      complete: async () => {},
    };

    await expect(
      runOverdueCheck(request(), CONTEXT, { ...h.ports, runs: withoutClaim }),
    ).rejects.toThrow(/claim/);
    expect(h.sink.requests).toHaveLength(0);
    expect(h.audit.records).toHaveLength(0);
  });
});

describe('lock contention (services/worker/AGENTS.md)', () => {
  it('exits cleanly, without work and without an error, when another instance holds the scope', async () => {
    const h = harness({ rows: [row()], lockHeld: true });
    const result = await runOverdueCheck(request(), CONTEXT, h.ports);

    expect(result).toEqual({ kind: 'skipped', reason: 'LOCK_HELD' });
    expect(h.reader.calls).toHaveLength(0);
    expect(h.sink.requests).toHaveLength(0);
    expect(h.audit.records).toHaveLength(0);
    expect(h.cache.families).toHaveLength(0);
    expect(await h.ledger.read(RUN_KEY)).toBeNull();
  });
});

describe('a rehearsal (C-083 dryRun)', () => {
  it('reports what the run would do and writes nothing', async () => {
    const ledger = memoryRunLedger();
    const h = harness({ rows: [row(), row({ submittedAt: '2026-10-29T05:00:00Z' })], ledger });
    const result = await runOverdueCheck(request({ dryRun: true }), CONTEXT, h.ports);

    expect(result.kind).toBe('completed');
    if (result.kind !== 'completed') return;
    expect(result.response.overdueFound).toBe(2);
    expect(result.response.newlyOverdue).toBe(1);
    expect(result.response.eventsEmitted).toBe(0);
    expect(result.response.cacheInvalidated).toEqual([]);

    expect(h.sink.requests).toHaveLength(0);
    expect(h.audit.records).toHaveLength(0);
    expect(h.cache.families).toHaveLength(0);
    expect(ledger.claims.size).toBe(0);
    expect(await ledger.read(RUN_KEY)).toBeNull();
  });
});

describe('a refused dependency (C-083 SERVICE_DEGRADED)', () => {
  it('answers SERVICE_DEGRADED and writes nothing when the overdue read refuses', async () => {
    const h = harness({ readerFails: true });
    const result = await runOverdueCheck(request(), CONTEXT, h.ports);

    expect(result.kind).toBe('refused');
    if (result.kind !== 'refused') return;
    expect(result.failure.code).toBe('SERVICE_DEGRADED');
    expect(result.failure.cause).toBe('PRIMARY_STORE_UNAVAILABLE');
    expect(h.sink.requests).toHaveLength(0);
    expect(h.audit.records).toHaveLength(0);
    expect(h.cache.families).toHaveLength(0);
    expect(await h.ledger.read(RUN_KEY)).toBeNull();
  });

  it('stops before invalidating any cache when an event cannot be emitted, and never re-emits', async () => {
    const ledger = memoryRunLedger();
    const h = harness({
      rows: [row(), row({ submittedAt: '2026-10-29T05:00:00Z' })],
      sinkFailsOn: 1,
      ledger,
    });
    const result = await runOverdueCheck(request(), CONTEXT, h.ports);

    expect(result.kind === 'refused' && result.failure.code).toBe('SERVICE_DEGRADED');
    expect(h.cache.families).toHaveLength(0);
    // The key was claimed before the sink failed, so an interrupted emit is never replayed.
    expect(ledger.claims.has(RUN_KEY)).toBe(true);
    expect(await ledger.read(RUN_KEY)).toBeNull();

    const replay = harness({ rows: [row()], sinkFailsOn: 1, ledger });
    await expect(runOverdueCheck(request(), CONTEXT, replay.ports)).resolves.toMatchObject({
      kind: 'refused',
    });
    expect(replay.sink.requests).toHaveLength(0);
  });

  it('does not record a completed run when the audit append refuses', async () => {
    const h = harness({ rows: [row()], auditFails: true });
    const result = await runOverdueCheck(request(), CONTEXT, h.ports);

    expect(result.kind === 'refused' && result.failure.cause).toBe('PRIMARY_STORE_UNAVAILABLE');
    expect(await h.ledger.read(RUN_KEY)).toBeNull();
  });

  it('completes when a cache family refuses, and does not claim it in the response', async () => {
    const h = harness({ rows: [row()], failingFamilies: ['public_ledger'] });
    const result = await runOverdueCheck(request(), CONTEXT, h.ports);

    expect(result.kind).toBe('completed');
    if (result.kind !== 'completed') return;
    expect(result.response.cacheInvalidated).toEqual(['commitment-register']);
  });
});

describe('the invocation boundary (C-083 Auth)', () => {
  it('stops when a body is entered without the worker-secret proof', async () => {
    const h = harness({ rows: [row()] });
    const forged = {
      ...CONTEXT,
      authorisation: { kind: 'session' },
    } as unknown as OverdueCheckContext;

    await expect(runOverdueCheck(request(), forged, h.ports)).rejects.toThrow(/worker-secret/);
    expect(h.sink.requests).toHaveLength(0);
  });
});
