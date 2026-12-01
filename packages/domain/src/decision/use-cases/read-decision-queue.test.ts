/**
 * The decision queue read and the answer rate (`C-040`, `C-074`).
 */
import { describe, expect, it } from 'vitest';
import { createDecisionHarness, fakeCase, fakeDecision } from '../fakes.ts';
import { readDecisionQueue } from './read-decision-queue.ts';
import { computeAnswerRate } from './compute-answer-rate.ts';
import { listOverdue } from './list-overdue.ts';

const caller = { staffId: 'stf_0001', role: 'response_staff' as const };

describe('readDecisionQueue', () => {
  it('orders by the deadline, excludes out-of-area and withheld, and names the holder', async () => {
    const harness = createDecisionHarness({
      cases: [
        fakeCase({
          submissionId: 'sub_0001',
          reference: 'ODP-000001',
          submittedAt: '2026-11-20T10:00:00Z',
        }),
        fakeCase({
          submissionId: 'sub_0002',
          reference: 'ODP-000002',
          submittedAt: '2026-11-01T10:00:00Z',
        }),
        fakeCase({
          submissionId: 'sub_0003',
          reference: 'ODP-000003',
          locationScope: 'out_of_state',
        }),
        fakeCase({ submissionId: 'sub_0004', reference: 'ODP-000004', status: 'withheld' }),
        fakeCase({
          submissionId: 'sub_0005',
          reference: 'ODP-000005',
          status: 'withdrawn',
        }),
      ],
      drafts: [
        {
          id: 'ddr_0001',
          submissionId: 'sub_0002',
          staffId: 'stf_0002',
          type: 'commit',
          reservedUntil: '2026-11-25T12:00:00Z',
          createdAt: '2026-11-25T09:00:00Z',
          updatedAt: '2026-11-25T09:00:00Z',
        },
      ],
      staffNames: { stf_0002: 'A. Balogun' },
    });

    const result = await readDecisionQueue(caller, harness.ports, { state: 'all' });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rows.map((row) => row.reference)).toEqual(['ODP-000002', 'ODP-000001']);
    expect(result.rows[0]).toMatchObject({
      daysOverdue: 3,
      daysRemaining: 0,
      decisionDraft: { staffId: 'stf_0002', staffDisplayName: 'A. Balogun' },
    });
    expect(result.overdueCount).toBe(1);
    expect(result.answerRate.period).toBe('2026-10-01/2026-11-25');
  });

  it('reads the decided state and refuses a role without the queue', async () => {
    const harness = createDecisionHarness({
      cases: [
        fakeCase({ submissionId: 'sub_0001', reference: 'ODP-000001', status: 'decided' }),
        fakeCase({ submissionId: 'sub_0002', reference: 'ODP-000002' }),
      ],
    });

    const result = await readDecisionQueue(caller, harness.ports, { state: 'decided' });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.rows.map((row) => row.reference)).toEqual(['ODP-000001']);

    expect(
      await readDecisionQueue({ staffId: 'stf_0009', role: 'moderator' }, harness.ports, {}),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN_ROLE' });
  });

  it('defaults to the work still owed, and keeps decided rows for the history view', async () => {
    const harness = createDecisionHarness({
      cases: [
        fakeCase({
          submissionId: 'sub_0001',
          reference: 'ODP-000001',
          submittedAt: '2026-11-20T10:00:00Z',
        }),
        fakeCase({
          submissionId: 'sub_0002',
          reference: 'ODP-000002',
          submittedAt: '2026-11-01T10:00:00Z',
        }),
        fakeCase({
          submissionId: 'sub_0003',
          reference: 'ODP-000003',
          status: 'decided',
          submittedAt: '2026-11-10T10:00:00Z',
        }),
      ],
    });

    // `C-040`: no `state` is the queue's own state, due and overdue together.
    const awaiting = await readDecisionQueue(caller, harness.ports, {});
    expect(awaiting.ok).toBe(true);
    if (!awaiting.ok) return;
    expect(awaiting.rows.map((row) => row.reference)).toEqual(['ODP-000002', 'ODP-000001']);
    expect(awaiting.rows[0]?.daysOverdue).toBe(3);
    expect(awaiting.rows[1]?.daysOverdue).toBeNull();

    // The same read narrowed to overdue, so the derived state still separates the two.
    const overdue = await readDecisionQueue(caller, harness.ports, { state: 'overdue' });
    expect(overdue.ok).toBe(true);
    if (overdue.ok) expect(overdue.rows.map((row) => row.reference)).toEqual(['ODP-000002']);

    // `all` is the explicit history view, chosen rather than defaulted to.
    const history = await readDecisionQueue(caller, harness.ports, { state: 'all' });
    expect(history.ok).toBe(true);
    if (history.ok) {
      expect(history.rows.map((row) => row.reference)).toEqual([
        'ODP-000002',
        'ODP-000003',
        'ODP-000001',
      ]);
    }
  });

  it('refuses a page size outside the contract', async () => {
    const harness = createDecisionHarness();
    expect(await readDecisionQueue(caller, harness.ports, { limit: 51 })).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { limit: 'OUT_OF_BAND' },
    });
  });
});

describe('computeAnswerRate', () => {
  it('counts a decision published inside twenty-one days and excludes out-of-area rows', async () => {
    const harness = createDecisionHarness({
      cases: [
        fakeCase({
          submissionId: 'sub_0001',
          reference: 'ODP-000001',
          submittedAt: '2026-11-01T10:00:00Z',
          status: 'decided',
        }),
        fakeCase({
          submissionId: 'sub_0002',
          reference: 'ODP-000002',
          submittedAt: '2026-11-01T10:00:00Z',
          status: 'decided',
        }),
        fakeCase({
          submissionId: 'sub_0003',
          reference: 'ODP-000003',
          submittedAt: '2026-11-01T10:00:00Z',
          locationScope: 'out_of_state',
        }),
        fakeCase({
          submissionId: 'sub_0004',
          reference: 'ODP-000004',
          submittedAt: '2026-11-01T10:00:00Z',
          status: 'withheld',
        }),
      ],
      decisions: [
        fakeDecision({
          id: 'dec_0001',
          submissionId: 'sub_0001',
          publishedAt: '2026-11-10T10:00:00Z',
        }),
        fakeDecision({
          id: 'dec_0002',
          submissionId: 'sub_0002',
          publishedAt: '2026-12-01T10:00:00Z',
        }),
      ],
    });

    const result = await computeAnswerRate(caller, harness.ports, {
      periodStart: '2026-11-01T00:00:00Z',
      periodEnd: '2026-11-30T23:59:59Z',
    });

    expect(result).toMatchObject({
      ok: true,
      answeredWithin21Days: 1,
      eligible: 3,
      excludedOutOfArea: 1,
      withheldInDenominator: 1,
    });
    if (result.ok) expect(result.value).toBe(0.3333);
  });

  it('refuses an inverted period', async () => {
    const harness = createDecisionHarness();
    expect(
      await computeAnswerRate(caller, harness.ports, {
        periodStart: '2026-12-01T00:00:00Z',
        periodEnd: '2026-11-01T00:00:00Z',
      }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_FAILED' });
  });
});

describe('listOverdue', () => {
  it('lists only in-state submissions past the deadline', async () => {
    const harness = createDecisionHarness({
      cases: [
        fakeCase({
          submissionId: 'sub_0001',
          reference: 'ODP-000001',
          submittedAt: '2026-11-01T10:00:00Z',
        }),
        fakeCase({ submissionId: 'sub_0002', reference: 'ODP-000002' }),
      ],
    });

    const result = await listOverdue(caller, harness.ports, {});
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.rows).toHaveLength(1);
      expect(result.rows[0]).toMatchObject({ reference: 'ODP-000001', daysOverdue: 3 });
    }
  });
});
