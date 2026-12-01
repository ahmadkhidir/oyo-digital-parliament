/**
 * The public ledger read (`C-025`, `FEAT-008`, `NFR-003`).
 */
import { describe, expect, it } from 'vitest';
import { createFakeReportingCache, createReportingHarness, FAKE_NOW } from '../fakes.ts';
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

    const result = await readPublicLedger(caller, harness.ports, {});

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.totals).toEqual({
      declined: 18,
      unanswered: 7,
      withheld: 2,
      asAt: FAKE_NOW,
      period: 'all',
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
    expect(result.reconciliationNote).toBe('ledger.note');
    expect(harness.ledgerQueries[0]).toMatchObject({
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

  it('refuses a page outside the band', async () => {
    const harness = createReportingHarness();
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

  it('serves a cached page with the instant it was read at, never the reader’s clock', async () => {
    const cache = createFakeReportingCache();
    const first = createReportingHarness({
      cache,
      ledger: { totals: { declined: 18, unanswered: 7, withheld: 2 } },
    });
    const later = createReportingHarness({
      cache,
      now: '2026-11-25T12:00:00Z',
      ledger: { totals: { declined: 99, unanswered: 99, withheld: 99 } },
    });

    const served = await readPublicLedger(caller, first.ports, {});
    const copy = await readPublicLedger(caller, later.ports, {});

    expect(served.ok && copy.ok).toBe(true);
    if (!served.ok || !copy.ok) return;
    // The copy states the moment its figures are true at; it never borrows the reader's instant.
    expect(copy.totals.asAt).toBe(FAKE_NOW);
    expect(copy.totals.declined).toBe(18);
    // The authority was read once, for the first reader only.
    expect(later.ledgerQueries).toHaveLength(0);
    expect(cache.misses).toHaveLength(1);
  });

  it('derives a copied row’s days overdue against the copy’s own as-at', async () => {
    const cache = createFakeReportingCache();
    const entry = {
      reference: 'ODP-004512',
      ward: { id: 'wrd_0001', name: 'Ward IV, Agbowo' },
      submittedAt: '2026-10-30T10:00:00Z',
      status: 'awaiting_decision' as const,
      hasDeclineDecision: false,
      liveDecision: null,
      legalNote: null,
    };
    const first = createReportingHarness({ cache, ledger: { entries: [entry] } });
    const later = createReportingHarness({
      cache,
      now: '2026-11-27T10:00:00Z',
      ledger: { entries: [{ ...entry, submittedAt: '2026-11-27T09:00:00Z' }] },
    });

    const served = await readPublicLedger(caller, first.ports, {});
    const copy = await readPublicLedger(caller, later.ports, {});

    if (!served.ok || !copy.ok) throw new Error('both reads answered');
    // Two days passed, but the copy is as-at the instant it was counted: the figure and its date agree.
    expect(copy.totals.asAt).toBe(FAKE_NOW);
    expect(copy.entries[0]?.daysOverdue).toBe(served.entries[0]?.daysOverdue);
    expect(copy.entries[0]?.submittedAt).toBe('2026-10-30T10:00:00Z');
  });
});
