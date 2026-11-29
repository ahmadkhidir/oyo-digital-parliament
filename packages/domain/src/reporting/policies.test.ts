/**
 * The reporting policies (`C-024`, `C-025`, `C-038`; `FEAT-008`).
 */
import { describe, expect, it } from 'vitest';
import {
  LEDGER_RECONCILIATION_NOTE,
  SUPPRESSION_THRESHOLD,
  entryDaysOverdue,
  isSuppressedCount,
  ledgerOutcomeLabel,
  ledgerPeriod,
  monthBounds,
  readCommitmentStatusFilter,
  readLedgerMonth,
  readPillarFilter,
  readReportingCursor,
  readReportingLimit,
  readSearchQuery,
  searchFallbackPath,
  summariseRecord,
  titleFromBody,
} from './policies.ts';

describe('pagination and filters', () => {
  it('defaults the page to twenty and refuses anything outside one to fifty', () => {
    expect(readReportingLimit(undefined)).toEqual({ ok: true, value: 20 });
    expect(readReportingLimit('30')).toEqual({ ok: true, value: 30 });
    expect(readReportingLimit(1)).toEqual({ ok: true, value: 1 });
    expect(readReportingLimit(0)).toEqual({ ok: false, field: 'limit', reason: 'OUT_OF_BAND' });
    expect(readReportingLimit(51)).toEqual({ ok: false, field: 'limit', reason: 'OUT_OF_BAND' });
    expect(readReportingLimit('ten')).toEqual({ ok: false, field: 'limit', reason: 'OUT_OF_BAND' });
  });

  it('accepts only a schema pillar and a schema commitment status', () => {
    expect(readPillarFilter('health')).toEqual({ ok: true, value: 'health' });
    expect(readPillarFilter('water')).toEqual({
      ok: false,
      field: 'pillar',
      reason: 'ENUM_MISMATCH',
    });
    expect(readCommitmentStatusFilter('slipped')).toEqual({ ok: true, value: 'slipped' });
    expect(readCommitmentStatusFilter('overdue')).toEqual({
      ok: false,
      field: 'status',
      reason: 'ENUM_MISMATCH',
    });
  });

  it('accepts a calendar month and reads none as the whole record', () => {
    expect(readLedgerMonth(undefined)).toEqual({ ok: true, value: null });
    expect(readLedgerMonth('2026-11')).toEqual({ ok: true, value: '2026-11' });
    expect(readLedgerMonth('2026-13')).toEqual({
      ok: false,
      field: 'month',
      reason: 'PATTERN_MISMATCH',
    });
    expect(readLedgerMonth('November 2026')).toEqual({
      ok: false,
      field: 'month',
      reason: 'PATTERN_MISMATCH',
    });
    expect(ledgerPeriod(null)).toBe('all');
    expect(ledgerPeriod('2026-11')).toBe('2026-11');
  });

  it('bounds a month to the first instant of it and the first of the next', () => {
    expect(monthBounds('2026-11')).toEqual({
      start: '2026-11-01T00:00:00Z',
      end: '2026-12-01T00:00:00Z',
    });
    expect(monthBounds('2026-12')).toEqual({
      start: '2026-12-01T00:00:00Z',
      end: '2027-01-01T00:00:00Z',
    });
  });

  it('ignores a cursor it did not mint', () => {
    expect(readReportingCursor('cur_01J9ZB4F')).toBe('cur_01J9ZB4F');
    expect(readReportingCursor('page-2')).toBeNull();
  });
});

describe('search term', () => {
  it('requires a term of at least two characters and trims it', () => {
    expect(readSearchQuery(undefined)).toEqual({ ok: false, field: 'q', reason: 'REQUIRED' });
    expect(readSearchQuery('   ')).toEqual({ ok: false, field: 'q', reason: 'REQUIRED' });
    expect(readSearchQuery('a')).toEqual({ ok: false, field: 'q', reason: 'TOO_SHORT' });
    expect(readSearchQuery(' borehole ')).toEqual({ ok: true, value: 'borehole' });
  });

  it('offers a ward list when the index is unavailable', () => {
    expect(searchFallbackPath('wrd_01J9')).toBe('/wards/wrd_01J9');
    expect(searchFallbackPath(null)).toBe('/wards');
  });
});

describe('ledger label', () => {
  it('labels a withheld submission first, so its legal note explains its row', () => {
    expect(
      ledgerOutcomeLabel({
        status: 'withheld',
        hasDeclineDecision: false,
        liveDecisionType: null,
      }),
    ).toBe('withheld');
  });

  it('keeps a withdrawn submission in the ledger with its marker', () => {
    expect(
      ledgerOutcomeLabel({
        status: 'withdrawn',
        hasDeclineDecision: true,
        liveDecisionType: 'decline',
      }),
    ).toBe('withdrawn');
  });

  it('moves a declined submission to later accepted without losing its row', () => {
    expect(
      ledgerOutcomeLabel({
        status: 'decided',
        hasDeclineDecision: true,
        liveDecisionType: 'commit',
      }),
    ).toBe('later_accepted');
    expect(
      ledgerOutcomeLabel({
        status: 'decided',
        hasDeclineDecision: true,
        liveDecisionType: 'decline',
      }),
    ).toBe('declined');
  });

  it('labels a submission with no decline decision as unanswered', () => {
    expect(
      ledgerOutcomeLabel({
        status: 'awaiting_decision',
        hasDeclineDecision: false,
        liveDecisionType: null,
      }),
    ).toBe('unanswered');
  });

  it('counts the days an unanswered entry has run past the deadline', () => {
    expect(entryDaysOverdue('2026-10-30T10:00:00Z', '2026-11-25T10:00:00Z')).toBe(5);
    expect(entryDaysOverdue('2026-11-24T10:00:00Z', '2026-11-25T10:00:00Z')).toBeNull();
  });

  it('states the reconciliation in one sentence', () => {
    expect(LEDGER_RECONCILIATION_NOTE).toContain('Out-of-area submissions are excluded');
  });
});

describe('search title', () => {
  it('uses the first sentence of the published words', () => {
    expect(
      titleFromBody(
        'The borehole at Agbowo market has been dry since March. Residents now walk to Bodija.',
      ),
    ).toBe('The borehole at Agbowo market has been dry since March');
  });

  it('cuts a long body at a word boundary rather than mid-word', () => {
    const title = titleFromBody(
      'The borehole at Agbowo market has been dry since March and the queue at the next one is long enough that children miss school every morning',
    );
    expect(title.endsWith('…')).toBe(true);
    expect(title.length).toBeLessThanOrEqual(81);
    expect(title).not.toContain('  ');
    expect(title.slice(0, -1).trim()).toBe(title.slice(0, -1));
  });
});

describe('ward figure suppression (FEAT-009, screens/01)', () => {
  it('holds the product threshold at five, not a presentation choice', () => {
    expect(SUPPRESSION_THRESHOLD).toBe(5);
    expect(isSuppressedCount(4)).toBe(true);
    expect(isSuppressedCount(5)).toBe(false);
  });

  it('suppresses a figure below the threshold and keeps zero publishable', () => {
    const summary = summariseRecord({ commitments: 4, declined: 0, unanswered: 5, withheld: 12 });

    expect(summary.figures).toEqual([
      { metric: 'commitments', count: null },
      { metric: 'declined', count: 0 },
      { metric: 'unanswered', count: 5 },
      { metric: 'withheld', count: 12 },
    ]);
    expect(summary.suppressionApplied).toBe(true);
    expect(summary.empty).toBe(false);
  });

  it('publishes a borderline figure and every figure above it', () => {
    const borderline = summariseRecord({ commitments: 5 });
    expect(borderline.figures).toEqual([{ metric: 'commitments', count: 5 }]);
    expect(borderline.suppressionApplied).toBe(false);

    const above = summariseRecord({ declined: 6 });
    expect(above.figures).toEqual([{ metric: 'declined', count: 6 }]);
  });

  it('omits a read that refused instead of reporting an empty ward', () => {
    const summary = summariseRecord({ commitments: 6, declined: null, unanswered: 3 });

    expect(summary.figures.map((figure) => figure.metric)).toEqual(['commitments', 'unanswered']);
    expect(summary.suppressionApplied).toBe(true);
    expect(summary.empty).toBe(false);
  });

  it('states nothing was recorded only when every figure answered and every one is zero', () => {
    const empty = summariseRecord({ commitments: 0, declined: 0, unanswered: 0, withheld: 0 });
    expect(empty.empty).toBe(true);

    const partial = summariseRecord({ commitments: 0, declined: 0 });
    expect(partial.empty).toBe(false);
  });
});
