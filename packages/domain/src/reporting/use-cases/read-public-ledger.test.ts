/**
 * The public ledger read (`C-025`, `FEAT-008`, `NFR-003`).
 */
import { describe, expect, it } from 'vitest';
import { createReportingHarness, FAKE_NOW } from '../fakes.ts';
import { readPublicLedger } from './read-public-ledger.ts';
import type { LedgerRow } from '../ports.ts';

const caller = { kind: 'public' as const };

const ward = { id: 'wrd_0001', name: 'Ward IV, Agbowo' };

function entry(overrides: Partial<LedgerRow>): LedgerRow {
  return {
    reference: 'ODP-004512',
    ward,
    submittedAt: '2026-10-30T10:00:00Z',
    status: 'awaiting_decision',
    hasDeclineDecision: false,
    liveDecision: null,
    legalNote: null,
    ...overrides,
  };
}

describe('readPublicLedger', () => {
  it('derives each label and keeps the totals above the rows', async () => {
    const harness = createReportingHarness({
      ledger: {
        totals: { declined: 18, unanswered: 7, withheld: 2 },
        entries: [
          entry({ reference: 'ODP-004512' }),
          entry({
            reference: 'ODP-004401',
            status: 'decided',
            hasDeclineDecision: true,
            liveDecision: {
              type: 'decline',
              reason: 'The land is under a state acquisition order.',
              signatoryDisplayName: 'A. Balogun',
              publishedAt: '2026-10-14T09:00:00Z',
            },
          }),
          entry({
            reference: 'ODP-004402',
            status: 'decided',
            hasDeclineDecision: true,
            liveDecision: {
              type: 'commit',
              reason: 'The market borehole is on this quarter’s list.',
              signatoryDisplayName: 'A. Balogun',
              publishedAt: '2026-10-20T09:00:00Z',
            },
          }),
          entry({ reference: 'ODP-004403', status: 'withdrawn', hasDeclineDecision: true }),
          entry({
            reference: 'ODP-004404',
            status: 'withheld',
            legalNote: 'Withheld while a legal review of a named allegation is completed.',
          }),
        ],
      },
    });

    const result = await readPublicLedger(caller, harness.ports, { month: '2026-11' });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.totals).toEqual({
      declined: 18,
      unanswered: 7,
      withheld: 2,
      asAt: FAKE_NOW,
      period: '2026-11',
    });
    expect(result.entries.map((row) => row.outcomeLabel)).toEqual([
      'unanswered',
      'declined',
      'later_accepted',
      'withdrawn',
      'withheld',
    ]);
    expect(result.entries[0]?.daysOverdue).toBe(5);
    expect(result.entries[1]?.daysOverdue).toBeNull();
    expect(result.entries[1]?.decision?.reason).toContain('state acquisition order');
    expect(result.entries[4]?.legalNote).toContain('legal review');
    expect(result.reconciliationNote).toContain('Out-of-area submissions are excluded');
    expect(harness.ledgerQueries[0]).toMatchObject({
      monthStart: '2026-11-01T00:00:00Z',
      monthEnd: '2026-12-01T00:00:00Z',
      limit: 20,
      at: FAKE_NOW,
    });
  });

  it('reads an empty ledger as a success with zero totals', async () => {
    const harness = createReportingHarness();
    const result = await readPublicLedger(caller, harness.ports, {});
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.totals).toMatchObject({ declined: 0, unanswered: 0, withheld: 0, period: 'all' });
    expect(result.entries).toEqual([]);
  });

  it('refuses a month outside YYYY-MM and a page outside the band', async () => {
    const harness = createReportingHarness();
    expect(await readPublicLedger(caller, harness.ports, { month: '2026-13' })).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { month: 'PATTERN_MISMATCH' },
    });
    expect(await readPublicLedger(caller, harness.ports, { month: '2026-1' })).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { month: 'PATTERN_MISMATCH' },
    });
    expect(await readPublicLedger(caller, harness.ports, { limit: 51 })).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { limit: 'OUT_OF_BAND' },
    });
    expect(harness.ledgerQueries).toHaveLength(0);
  });

  it('refuses an unknown ward and survives a store that is down', async () => {
    const unknown = createReportingHarness({ knownWards: ['wrd_0001'] });
    expect(await readPublicLedger(caller, unknown.ports, { wardId: 'wrd_9999' })).toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
      cause: 'WARD_NOT_FOUND',
    });

    const down = createReportingHarness({ ledgerUnavailable: true });
    expect(await readPublicLedger(caller, down.ports, {})).toMatchObject({
      ok: false,
      code: 'SERVICE_DEGRADED',
      cause: 'PUBLIC_LEDGER_UNAVAILABLE',
      meta: { asAt: FAKE_NOW },
    });
  });
});
