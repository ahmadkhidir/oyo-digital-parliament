/**
 * The overdue check against the real record (`C-083`, `C-074`; `FEAT-007`, `FEAT-008`, `EVT-027`).
 *
 * The job's own suite scripts the overdue set, and the decision repository's suite owns the query.
 * This suite is the join the phase gate names: the job reads through the real in-state overdue
 * adapter over a migrated database, and the rows it announces are then read back through the public
 * ledger, so "an in-state submission past twenty-one days appears in the ledger" is proved end to end
 * rather than in two halves.
 *
 * It also proves the exclusion the screen states: out-of-area submissions, withheld submissions and a
 * submission exactly on the boundary are never announced as overdue, and a replay of the same run key
 * announces nothing a second time.
 */
import { readdir, readFile } from 'node:fs/promises';

import { createDatabase, createDecisionRepository, createReportingRepository } from '@odp/db';
import { readPublicLedger, type CacheInvalidationPort, type AuditAppendPort } from '@odp/domain';
import { createDeterministicIds, createFixedClock } from '@odp/platform/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  OVERDUE_CHECK_JOB,
  type OverdueCheckResponse,
} from '../src/jobs/overdue-check/index.ts';
import {
  runOverdueCheck,
  type ClaimingRunLedger,
  type OverdueCheckPorts,
  type OverdueEventSink,
} from '../src/jobs/overdue-check/run.ts';
import type {
  CompletedRun,
  LockHandle,
  RunLedger,
  ScopeLock,
  WorkerAuthorisation,
} from '../src/jobs/run-control.ts';
import { createInStateOverdueReader } from '../src/runtime/overdue-reader.ts';

const AS_OF = '2026-12-01T06:00:00Z';
const RUN_KEY = 'overdue-check:2026-12-01';

const CONTEXT = {
  authorisation: { kind: 'worker-secret' } satisfies WorkerAuthorisation,
  appVersion: '2026.12.0',
  locale: 'en-NG',
} as const;

const MIGRATIONS = new URL('../../../packages/db/drizzle/', import.meta.url);
const LOCAL_ENV = new URL('../../../.env', import.meta.url);

/** The instant `days` before `AS_OF`, in the `C-001` form. */
function daysBefore(days: number): string {
  return new Date(Date.parse(AS_OF) - days * 24 * 60 * 60 * 1000)
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z');
}

/** Reads `DATABASE_URL` from the process or from the git-ignored development file. */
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

/** An in-memory run ledger, with the claim step the job refuses to run without. */
function memoryRunLedger(): RunLedger<OverdueCheckResponse> &
  ClaimingRunLedger<OverdueCheckResponse> {
  const records = new Map<string, CompletedRun<OverdueCheckResponse>>();
  const claims = new Set<string>();
  return {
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
      records.set(runKey, { response, completedAt: at });
    },
  };
}

/** A scope lock nothing else holds. */
function freeLock(): ScopeLock {
  const handle: LockHandle = { release: async () => {} };
  return {
    async acquire(scope) {
      void scope;
      return handle;
    },
  };
}

/** A sink that keeps what it was handed. */
function recordingSink(): OverdueEventSink & { readonly requests: unknown[] } {
  const requests: unknown[] = [];
  return {
    requests,
    async emit(request) {
      requests.push(request);
    },
  };
}

/** An audit store that keeps what it was handed. */
function recordingAudit(): AuditAppendPort & { readonly records: unknown[] } {
  const records: unknown[] = [];
  return {
    records,
    async append(event) {
      records.push(event);
      return { sequence: records.length };
    },
  };
}

/** A cache invalidator that records the families it was asked to advance. */
function recordingCache(): CacheInvalidationPort & { readonly families: string[] } {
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

describe.skipIf(databaseUrl === null)('the overdue check over the record (C-083)', () => {
  let handle: ReturnType<typeof createDatabase>;
  let serverUrl = '';
  let databaseName = '';

  const wardId = 'wrd_01J9ZDEC0000000000000GATE';
  const authorId = 'mbr_01J9ZDEC0000000000000GATE';

  /** Inserts one submission with the columns the specification makes required. */
  async function insertSubmission(input: {
    readonly id: string;
    readonly reference: string;
    readonly status: 'awaiting_decision' | 'withdrawn' | 'withheld';
    readonly submittedAt: string;
    readonly scope?: 'in_state' | 'out_of_state';
    readonly withdrawnAt?: string | null;
  }): Promise<void> {
    await handle.pool.query(
      `insert into submission (
         id, reference, author_id, recorder_id, ward_id, ward_status, type, body, pillar,
         location_text, location_scope, cost_band, responsible_authority, status,
         contains_named_entity, source, submitted_at, withdrawn_at
       ) values ($1,$2,$3,null,$4,'resolved','issue',$5,'health',$6,$7,null,null,$8,false,'web',$9,$10)`,
      [
        input.id,
        input.reference,
        authorId,
        wardId,
        // The body is distinctive so the telemetry assertion can prove it never leaves.
        'The Abaemo primary health centre needs a covered waiting area before the rains return.',
        'Abaemo health centre, Ido',
        input.scope ?? 'in_state',
        input.status,
        input.submittedAt,
        input.withdrawnAt ?? null,
      ],
    );
  }

  beforeAll(async () => {
    const base = await resolveDatabaseUrl();
    if (base === null) throw new Error('DATABASE_URL disappeared before the suite started');
    serverUrl = base;
    databaseName = `odp_worker_gate_${String(process.pid)}_${String(Date.now())}`;

    const admin = createDatabase({
      connectionString: withDatabase(serverUrl, 'postgres'),
      applicationName: 'odp-worker-gate',
    });
    try {
      await admin.pool.query(`create database "${databaseName}"`);
    } finally {
      await admin.close();
    }

    handle = createDatabase({
      connectionString: withDatabase(serverUrl, databaseName),
      applicationName: 'odp-worker-gate',
    });

    const files = (await readdir(MIGRATIONS))
      .filter((file) => file.endsWith('.sql'))
      .sort((left, right) => left.localeCompare(right));
    for (const file of files) {
      const sql = await readFile(new URL(file, MIGRATIONS), 'utf8');
      await handle.pool.query(sql);
    }

    await handle.pool.query(
      `insert into ward (id, name, local_government_area, aliases, source, created_at)
       values ($1, 'Ward I, Abaemo/Ilaju/Alako', 'Ido', '{}', 'seeded', $2)`,
      [wardId, AS_OF],
    );
    await handle.pool.query(
      `insert into member (
         id, telephone_number, full_name, display_name, declared_age, ward_id, ward_status,
         identity_state, verification_method, attested_by_id, attested_at, locale, created_at, deleted_at
       ) values ($1, '+2348030000301', 'Gate Tester', 'Gate Reader', 27, $2, 'resolved',
         'registered', 'self_code', null, null, 'en-NG', $3, null)`,
      [authorId, wardId, AS_OF],
    );

    // One row of each condition the rule distinguishes.
    await insertSubmission({
      id: 'sub_01J9ZDEC0000000000000OVER',
      reference: 'ODP-940001',
      status: 'awaiting_decision',
      submittedAt: daysBefore(22),
    });
    await insertSubmission({
      id: 'sub_01J9ZDEC0000000000000EDGE',
      reference: 'ODP-940002',
      status: 'awaiting_decision',
      submittedAt: daysBefore(21),
    });
    await insertSubmission({
      id: 'sub_01J9ZDEC0000000000000FRESH',
      reference: 'ODP-940003',
      status: 'awaiting_decision',
      submittedAt: daysBefore(5),
    });
    await insertSubmission({
      id: 'sub_01J9ZDEC0000000000000AWAY',
      reference: 'ODP-940004',
      status: 'awaiting_decision',
      submittedAt: daysBefore(22),
      scope: 'out_of_state',
    });
    await insertSubmission({
      id: 'sub_01J9ZDEC0000000000000HELD',
      reference: 'ODP-940005',
      status: 'withheld',
      submittedAt: daysBefore(30),
    });
    await insertSubmission({
      id: 'sub_01J9ZDEC0000000000000GONE',
      reference: 'ODP-940006',
      status: 'withdrawn',
      submittedAt: daysBefore(30),
      withdrawnAt: daysBefore(25),
    });
  }, 180_000);

  afterAll(async () => {
    await handle?.close();
    if (databaseName === '') return;
    const admin = createDatabase({
      connectionString: withDatabase(serverUrl, 'postgres'),
      applicationName: 'odp-worker-gate',
    });
    try {
      await admin.pool.query(`drop database if exists "${databaseName}" with (force)`);
    } finally {
      await admin.close();
    }
  }, 60_000);

  function ports(): {
    readonly ports: OverdueCheckPorts;
    readonly sink: ReturnType<typeof recordingSink>;
    readonly audit: ReturnType<typeof recordingAudit>;
    readonly cache: ReturnType<typeof recordingCache>;
  } {
    const sink = recordingSink();
    const audit = recordingAudit();
    const cache = recordingCache();
    const identifiers = createDeterministicIds();
    return {
      sink,
      audit,
      cache,
      ports: {
        runs: memoryRunLedger(),
        locks: freeLock(),
        overdue: createInStateOverdueReader(handle.db),
        events: sink,
        audit: { store: audit, identifiers },
        cache,
        identifiers,
        clock: createFixedClock(AS_OF),
      },
    };
  }

  it('announces only the in-state submission past twenty-one days and then replays with no second event', async () => {
    const h = ports();
    const first = await runOverdueCheck(
      { job: OVERDUE_CHECK_JOB, runKey: RUN_KEY, asOf: AS_OF, dryRun: false },
      CONTEXT,
      h.ports,
    );

    expect(first.kind).toBe('completed');
    if (first.kind !== 'completed') return;
    expect(first.response).toMatchObject({
      job: 'overdue-check',
      runKey: RUN_KEY,
      outcome: 'completed',
      overdueFound: 1,
      eventsEmitted: 1,
      cacheInvalidated: ['ledger', 'commitment-register'],
    });

    // One `submission_overdue`, for the 22-day row only; its payload carries no person and no text.
    expect(h.sink.requests).toHaveLength(1);
    const emitted = h.sink.requests[0] as {
      event_name: string;
      properties: Record<string, unknown>;
    };
    expect(emitted.event_name).toBe('submission_overdue');
    expect(emitted.properties).toEqual({ days_overdue: 1 });
    const serialised = JSON.stringify(emitted);
    expect(serialised).not.toContain('Gate Reader');
    expect(serialised).not.toContain('+2348030000301');
    expect(serialised).not.toContain('covered waiting area');
    expect(serialised).not.toContain('Abaemo');

    // The run is audited once, by the system actor, with counts and no content.
    expect(h.audit.records).toHaveLength(1);
    expect(h.audit.records[0]).toMatchObject({
      actorId: 'sys_WORKER',
      actorRole: 'system',
      action: 'overdue_check.completed',
    });
    expect(JSON.stringify(h.audit.records[0])).not.toContain('Abaemo');

    // A second run under the same key returns the prior response and announces nothing again.
    const replay = await runOverdueCheck(
      { job: OVERDUE_CHECK_JOB, runKey: RUN_KEY, asOf: AS_OF, dryRun: false },
      CONTEXT,
      h.ports,
    );
    expect(replay.kind).toBe('refused');
    if (replay.kind !== 'refused') return;
    expect(replay.failure.cause).toBe('RUN_KEY_ALREADY_COMPLETED');
    expect(h.sink.requests).toHaveLength(1);
  }, 120_000);

  it('puts that submission in the public ledger, and keeps out-of-area, on-the-boundary and withheld rows where the rule says', async () => {
    const reporting = createReportingRepository(handle.db);
    const composed = await readPublicLedger(
      { kind: 'public' },
      {
        registers: reporting,
        ledger: reporting,
        search: reporting,
        wards: reporting,
        clock: { now: () => new Date(AS_OF) },
      },
      {},
    );
    expect(composed.ok).toBe(true);
    if (!composed.ok) return;

    const labels = new Map(composed.entries.map((row) => [row.reference, row.outcomeLabel]));
    // The row the job announced is in the ledger without anyone choosing to add it.
    expect(labels.get('ODP-940001')).toBe('unanswered');
    expect(composed.entries.find((row) => row.reference === 'ODP-940001')?.daysOverdue).toBe(1);
    // Exactly twenty-one days is still inside the window and not an unanswered entry yet.
    expect(labels.has('ODP-940002')).toBe(false);
    expect(labels.has('ODP-940003')).toBe(false);
    // No decision was promised outside Oyo State, so it is absent from the ledger.
    expect(labels.has('ODP-940004')).toBe(false);
    // A held submission keeps its row and its public note.
    expect(labels.get('ODP-940005')).toBe('withheld');
    // A withdrawal that left an overdue case keeps the row, marked as withdrawn.
    expect(labels.get('ODP-940006')).toBe('withdrawn');

    // The overdue read the job used lists the same single row, so the two reads cannot disagree.
    const overdue = await createDecisionRepository(handle.db).listOverdue({ at: AS_OF, limit: 50 });
    expect(overdue.map((row) => row.reference)).toEqual(['ODP-940001']);
  }, 60_000);
});
