/**
 * The degraded last-rendered store (`C-024`, `C-025`).
 *
 * Both read contracts answer `SERVICE_DEGRADED` with the last rendered page and its `asAt`. The
 * store that keeps it is bounded and never serves a read, so the cases here are the three things
 * that could make it wrong: eviction order, a key collision, and an answer outliving its key.
 */
import { describe, expect, it } from 'vitest';
import {
  createLastRendered,
  ledgerFiguresKey,
  registerFiguresKey,
  type KeptLedgerFigures,
  type KeptRegisterFigures,
} from './degraded';

describe('the last-rendered store (C-024, C-025)', () => {
  it('returns the figures kept under a filter signature, with the instant they were read', () => {
    const store = createLastRendered();
    const figures: KeptRegisterFigures = {
      totals: { committed: 4, delivered: 1, slipped: 0, dropped: 0, asAt: '2026-11-25T12:00:00Z' },
      resultCount: 4,
    };

    store.keep(registerFiguresKey('wrd_01||||'), figures, '2026-11-25T12:00:00Z');

    expect(store.read<KeptRegisterFigures>(registerFiguresKey('wrd_01||||'))).toEqual({
      value: figures,
      keptAt: '2026-11-25T12:00:00Z',
    });
    expect(store.read(registerFiguresKey('wrd_02||||'))).toBeNull();
  });

  it('keeps the register and the ledger apart even under the same signature', () => {
    const store = createLastRendered();
    const ledger: KeptLedgerFigures = {
      totals: {
        declined: 2,
        unanswered: 1,
        withheld: 0,
        asAt: '2026-11-25T12:00:00Z',
        period: 'all',
      },
    };

    store.keep(ledgerFiguresKey('wrd_01|'), ledger, '2026-11-25T12:00:00Z');

    expect(store.read<KeptLedgerFigures>(ledgerFiguresKey('wrd_01|'))?.value).toEqual(ledger);
    expect(store.read(registerFiguresKey('wrd_01|'))).toBeNull();
  });

  it('evicts the oldest signature first and never grows past its capacity', () => {
    const store = createLastRendered(2);

    store.keep(ledgerFiguresKey('first'), { totals: null }, '2026-11-25T12:00:00Z');
    store.keep(ledgerFiguresKey('second'), { totals: null }, '2026-11-25T12:00:00Z');
    store.keep(ledgerFiguresKey('third'), { totals: null }, '2026-11-25T12:00:00Z');

    expect(store.read(ledgerFiguresKey('first'))).toBeNull();
    expect(store.read(ledgerFiguresKey('second'))).not.toBeNull();
    expect(store.read(ledgerFiguresKey('third'))).not.toBeNull();
  });

  it('replaces an entry rather than duplicating it, so a re-read is the newest answer', () => {
    const store = createLastRendered(1);

    store.keep(ledgerFiguresKey('same'), { totals: 'old' }, '2026-11-25T12:00:00Z');
    store.keep(ledgerFiguresKey('same'), { totals: 'new' }, '2026-11-25T13:00:00Z');

    expect(store.read(ledgerFiguresKey('same'))).toEqual({
      value: { totals: 'new' },
      keptAt: '2026-11-25T13:00:00Z',
    });
  });
});
