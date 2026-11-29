/**
 * The overdue check against a real record (`C-083`; `FEAT-007`, `FEAT-008`, `EVT-027`).
 *
 * The existing worker suite scripts the overdue read. This one wires the read the deployment uses —
 * `createInStateOverdueReader`, whose SQL excludes out-of-area submissions and anything still inside
 * the twenty-one-day window — seeds those three cases in a disposable PostgreSQL database, runs the
 * job, and then reads the public ledger back. The assertion is the acceptance criterion: the overdue
 * submission appears in the ledger and in `submission_overdue`, the out-of-area and in-window ones do
 * not, and a replayed run key writes nothing twice.
 */
import { expect, it } from 'vitest';
import {
  readPublicLedger,
  type ReportingPorts,
} from '@odp/domain';
import { createReportingRepository } from '@odp/db';
import { createDeterministicIds, createFixedClock } from '@odp/platform/testing';

import type { OverdueCheckResponse } from '../src/jobs/overdue-check/index.ts';
import { runOverdueCheck } from '../src/jobs/overdue-check/run.ts';
import type { WorkerAuthorisation } from '../src/jobs/run-control.ts';
import { createAnalyticsEventSink } from '../src/runtime/analytics.ts';
import { createAuditAppendDeps } from '../src/runtime/audit.ts';
import { createPostgresScopeLock } from '../src/runtime/lock.ts';
import { createInStateOverdueReader } from '../src/runtime/overdue-reader.ts';
import { createIdempotencyRunLedger } from '../src/runtime/runs.ts';
import { createTestDatabase, createMember, createSubmission, createWard } from '../../../packages/db/src/testing/index.ts';

const AS_OF = '2026-01-10T12:00:00Z';
const RUN_KEY = 'overdue-check:2026-01-10';
const CONTEXT = {
  authorisation: { kind: 'worker-secret' } satisfies WorkerAuthorisation,
  appVersion: '2026.11.0',
  locale: 'en-NG',
} as const;

it('finds the in-state overdue set, announces it once, and the ledger carries it', async () => {
  const database = await createTestDatabase();
  try {
    const wardId = await createWard(database.db, { name: 'E2E Due Ward' });
    const memberId = await createMember(database.db, { wardId });

    const overdueId = await createSubmission(database.db, {
      authorId: memberId,
      wardId,
      reference: 'ODP-920001',
      submittedAt: '2025-12-01T09:00:00Z',
      status: 'awaiting_decision',
    });
    const outOfAreaId = await createSubmission(database.db, {
      authorId: memberId,
      wardId,
      reference: 'ODP-920002',
      submittedAt: '2025-12-01T09:00:00Z',
      status: 'out_of_area',
    });
    await database.pool.query("update submission set location_scope = 'out_of_state' where id = $1", [
      outOfAreaId,
    ]);
    await createSubmission(database.db, {
      authorId: memberId,
      wardId,
      reference: 'ODP-920003',
      submittedAt: '2026-01-08T09:00:00Z',
      status: 'awaiting_decision',
    });

    const databaseHandle = {
      db: database.db,
      pool: database.pool,
      close: async (): Promise<void> => undefined,
    };
    const identifiers = createDeterministicIds();
    const clock = createFixedClock(AS_OF);
    const cache = {
      families: [] as string[],
      async invalidate(input: { readonly family: string }) {
        this.families.push(input.family);
        return { generation: this.families.length };
      },
    };

    const ports = {
      runs: createIdempotencyRunLedger<OverdueCheckResponse>({ database: databaseHandle }),
      locks: createPostgresScopeLock(database.pool),
      overdue: createInStateOverdueReader(database.db),
      events: createAnalyticsEventSink(database.db),
      audit: createAuditAppendDeps(database.db, identifiers),
      cache,
      identifiers,
      clock,
    };

    const first = await runOverdueCheck(
      { job: 'overdue-check', runKey: RUN_KEY, asOf: AS_OF, dryRun: false },
      CONTEXT,
      ports,
    );
    expect(first.kind).toBe('completed');
    if (first.kind !== 'completed') return;
    expect(first.response.overdueFound).toBe(1);
    // The row crossed the line nineteen days ago, so it is overdue, not "newly" overdue.
    expect(first.response.newlyOverdue).toBe(0);
    expect(first.response.eventsEmitted).toBe(1);

    // One event, for the in-state overdue submission, with the taxonomy's payload.
    const events = await database.pool.query<{
      event_name: string;
      properties: Record<string, unknown>;
    }>('select event_name, properties from analytics_event order by occurred_at');
    expect(events.rows).toHaveLength(1);
    expect(events.rows[0]?.event_name).toBe('submission_overdue');
    expect(events.rows[0]?.properties).toEqual({ days_overdue: 20 });

    // The ledger reads the same row back, labelled unanswered.
    const reporting = createReportingRepository(database.db);
    const reportingPorts: ReportingPorts = {
      clock: { now: () => new Date(AS_OF) },
      wards: { exists: (id) => reporting.exists(id) },
      registers: { readCommitmentRegister: (query) => reporting.readCommitmentRegister(query) },
      ledger: { readPublicLedger: (query) => reporting.readPublicLedger(query) },
      search: { search: (query) => reporting.search(query) },
    };
    const ledger = await readPublicLedger({ kind: 'public' }, reportingPorts, { wardId, limit: 20 });
    expect(ledger.ok).toBe(true);
    if (!ledger.ok) return;
    expect(ledger.entries.map((entry) => entry.reference)).toEqual(['ODP-920001']);
    expect(ledger.entries[0]?.outcomeLabel).toBe('unanswered');
    expect(ledger.totals).toMatchObject({ unanswered: 1, declined: 0, withheld: 0 });

    // A replay of the same run key is the contract's completed-run refusal, and writes nothing.
    const replay = await runOverdueCheck(
      { job: 'overdue-check', runKey: RUN_KEY, asOf: AS_OF, dryRun: false },
      CONTEXT,
      ports,
    );
    expect(replay.kind).toBe('refused');
    if (replay.kind !== 'refused') return;
    expect(replay.failure.code).toBe('CONFLICT_ALREADY_DECIDED');
    expect(replay.failure.cause).toBe('RUN_KEY_ALREADY_COMPLETED');
    const after = await database.pool.query<{ count: string }>(
      'select count(*)::text as count from analytics_event',
    );
    expect(after.rows[0]?.count).toBe('1');
    void overdueId;
  } finally {
    await database.dispose();
  }
}, 120_000);
