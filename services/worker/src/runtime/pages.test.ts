/**
 * The pre-warm's page renderer (`C-086`; `C-075`, `NFR-001`, `NFR-002`, `NFR-003`, `NFR-010`).
 *
 * The fake reporting boundary answers the two reads the renderer resolves and records the query it was
 * given, so what is asserted is the renderer's own behaviour: which surface a target names, the month a
 * ledger target carries, the page walk a register target asks for, and that a refused read or an
 * unproduced surface leaves the target cold instead of reporting a page it did not render.
 */
import { describe, expect, it } from 'vitest';

import type { CommitmentRegisterQuery, PublicLedgerQuery, ReportingPorts } from '@odp/domain';

import { createReportingPageRenderer, MAX_REGISTER_PAGE, PAGE_LIMIT } from './pages.ts';

/** One fake boundary with the calls it received. */
function fakeReporting(
  options: {
    readonly fail?: boolean;
    readonly registerPages?: number;
  } = {},
): ReportingPorts & {
  readonly registerQueries: CommitmentRegisterQuery[];
  readonly ledgerQueries: PublicLedgerQuery[];
} {
  const registerQueries: CommitmentRegisterQuery[] = [];
  const ledgerQueries: PublicLedgerQuery[] = [];
  const pages = options.registerPages ?? 1;

  return {
    registerQueries,
    ledgerQueries,
    registers: {
      async readCommitmentRegister(query) {
        registerQueries.push(query);
        if (options.fail === true) throw new Error('primary store unavailable');
        const page = registerQueries.length;
        return {
          totals: { committed: 3, delivered: 1, slipped: 0, dropped: 0 },
          resultCount: 3,
          commitments: [],
          nextCursor: page < pages ? `cur_${String(page + 1).padStart(4, '0')}` : null,
          hasMore: page < pages,
        };
      },
    },
    ledger: {
      async readPublicLedger(query) {
        ledgerQueries.push(query);
        if (options.fail === true) throw new Error('primary store unavailable');
        return {
          totals: { declined: 1, unanswered: 2, withheld: 0 },
          entries: [],
          nextCursor: null,
          hasMore: false,
        };
      },
    },
    search: {
      async search() {
        throw new Error('the pre-warm does not search');
      },
    },
    wards: {
      async exists() {
        return true;
      },
    },
    clock: { now: () => new Date('2026-11-19T10:10:04.123Z') },
  };
}

describe('the page renderer', () => {
  it('renders the Record Home from the boundary’s ledger and register reads', async () => {
    const reporting = fakeReporting();
    const renderer = createReportingPageRenderer({ reporting, clock: reporting.clock });

    const outcome = await renderer.render('record-home');
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.renderedAt).toBe('2026-11-19T10:10:04Z');
    expect(outcome.bytes).toBeGreaterThan(0);
    expect(reporting.ledgerQueries).toHaveLength(1);
    expect(reporting.registerQueries).toHaveLength(1);
    expect(reporting.ledgerQueries[0]?.limit).toBe(PAGE_LIMIT);
  });

  it('carries a ledger target’s month into the boundary read', async () => {
    const reporting = fakeReporting();
    const renderer = createReportingPageRenderer({ reporting, clock: reporting.clock });

    const outcome = await renderer.render('ledger:2026-11');
    expect(outcome.ok).toBe(true);
    expect(reporting.ledgerQueries[0]?.monthStart).toBe('2026-11-01T00:00:00Z');
  });

  it('refuses a ledger target whose month is malformed', async () => {
    const reporting = fakeReporting();
    const renderer = createReportingPageRenderer({ reporting, clock: reporting.clock });
    await expect(renderer.render('ledger:November')).rejects.toThrow(/YYYY-MM/);
  });

  it('renders the first register page', async () => {
    const reporting = fakeReporting();
    const renderer = createReportingPageRenderer({ reporting, clock: reporting.clock });

    const outcome = await renderer.render('commitment-register:page:1');
    expect(outcome.ok).toBe(true);
    expect(reporting.registerQueries).toHaveLength(1);
    expect(reporting.registerQueries[0]?.cursor).toBeUndefined();
  });

  it('walks the boundary’s cursors to reach a later register page', async () => {
    const reporting = fakeReporting({ registerPages: 3 });
    const renderer = createReportingPageRenderer({ reporting, clock: reporting.clock });

    const outcome = await renderer.render('commitment-register:page:3');
    expect(outcome.ok).toBe(true);
    expect(reporting.registerQueries).toHaveLength(3);
    expect(reporting.registerQueries.map((query) => query.cursor)).toEqual([
      undefined,
      'cur_0002',
      'cur_0003',
    ]);
  });

  it('refuses a register page beyond the renderer’s bound', async () => {
    const reporting = fakeReporting();
    const renderer = createReportingPageRenderer({ reporting, clock: reporting.clock });
    await expect(
      renderer.render(`commitment-register:page:${String(MAX_REGISTER_PAGE + 1)}`),
    ).rejects.toThrow(/between 1 and/);
  });

  it('leaves a target cold when the boundary refuses', async () => {
    const reporting = fakeReporting({ fail: true });
    const renderer = createReportingPageRenderer({ reporting, clock: reporting.clock });

    await expect(renderer.render('record-home')).resolves.toEqual({
      ok: false,
      reason: 'STORE_UNAVAILABLE',
    });
    await expect(renderer.render('ledger')).resolves.toEqual({
      ok: false,
      reason: 'STORE_UNAVAILABLE',
    });
  });

  it('skips a surface the reporting boundary does not produce yet', async () => {
    const reporting = fakeReporting();
    const renderer = createReportingPageRenderer({ reporting, clock: reporting.clock });

    await expect(renderer.render('ward-report:top-20')).rejects.toThrow(/does not produce/);
    await expect(renderer.render('report-card:latest')).rejects.toThrow(/does not produce/);
  });

  it('refuses a target outside the contract’s vocabulary', async () => {
    const reporting = fakeReporting();
    const renderer = createReportingPageRenderer({ reporting, clock: reporting.clock });
    await expect(renderer.render('admin-console')).rejects.toThrow(/outside its vocabulary/);
  });
});
