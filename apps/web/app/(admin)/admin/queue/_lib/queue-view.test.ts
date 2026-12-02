/**
 * The Decision Queue's view states (`screens/15-decision-queue.md`, `C-040`).
 *
 * The domain performs the read; this suite proves what the page does with each answer: the overdue
 * rows are first and marked, a colleague's reservation is named with its expiry, an expired one says
 * so, the filter names itself when it matches nothing, and the answer rate and counts keep their
 * context.
 */
import { describe, expect, it } from 'vitest';
import { catalogues, type LaunchLocale } from '../../../../../messages';
import type { DecisionQueueRead } from '@odp/domain';
import { buildQueueView } from './queue-view';

const copy = catalogues['en-NG'].staff.queue;
const locale: LaunchLocale = 'en-NG';

/** One row the domain would return. */
function row(overrides: Partial<DecisionQueueRead['rows'][number]> = {}) {
  return {
    submissionId: 'sub_01',
    reference: 'ODP-004821',
    ward: { id: 'wrd_01', name: 'Ward IV, Agbowo' },
    submittedAt: '2026-11-18T09:40:00Z',
    decisionDueAt: '2026-12-09T09:40:00Z',
    daysRemaining: 14,
    daysOverdue: null,
    status: 'awaiting_decision' as const,
    backingCount: 55,
    checkedBackingCount: 22,
    decisionDraft: null,
    ...overrides,
  };
}

/** A read with one row and its counts. */
function read(overrides: Partial<DecisionQueueRead> = {}): DecisionQueueRead {
  return {
    ok: true,
    answerRate: {
      value: 0.86,
      period: '2026-10-01/2026-11-25',
      answeredWithin21Days: 258,
      eligible: 300,
    },
    dueTodayCount: 6,
    overdueCount: 7,
    rows: [row()],
    nextCursor: null,
    ...overrides,
  };
}

/** The view with the defaults this screen always supplies. */
function view(input: {
  readonly locale?: LaunchLocale;
  readonly result?: DecisionQueueRead;
  readonly area?: Parameters<typeof buildQueueView>[0]['area'];
  readonly areaLabel?: string;
  readonly viewerStaffId?: string;
  readonly nextCursor?: string | null;
} = {}) {
  const resolved = input.locale ?? locale;
  const resolvedCopy = catalogues[resolved].staff.queue;
  return buildQueueView({
    copy: resolvedCopy,
    locale: resolved,
    result: input.result ?? read(),
    asAt: '2026-11-25T10:00:00Z',
    area: input.area ?? { kind: 'all' },
    areaLabel: input.areaLabel ?? resolvedCopy.filterAll,
    viewerStaffId: input.viewerStaffId ?? 'stf_01',
    nextCursor: input.nextCursor ?? null,
    pageHref: (cursor) => `/admin/queue?cursor=${cursor}`,
  });
}

describe('buildQueueView', () => {
  it('puts an overdue row first, names it, and keeps the pinned counts', () => {
    const result = read({
      rows: [
        row(),
        row({
          submissionId: 'sub_02',
          reference: 'ODP-004800',
          submittedAt: '2026-10-31T09:40:00Z',
          daysRemaining: 0,
          daysOverdue: 3,
        }),
      ],
      overdueCount: 1,
    });

    const built = view({ result });

    expect(built.rows[0]?.reference).toBe('ODP-004800');
    expect(built.rows[0]?.isOverdue).toBe(true);
    expect(built.rows[0]?.timeLabel).toBe('3 days overdue');
    expect(built.rows[1]?.isOverdue).toBe(false);
    expect(built.dueTodayText).toBe('6 due today');
    expect(built.overdueText).toBe('1 overdue');
    expect(built.answerRatePercent).toBe('86%');
    expect(built.answerRateCounts).toBe('258 of 300 eligible submissions');
    expect(built.answerRatePeriod).toBe('For 1 Oct 2026 to 25 Nov 2026');
  });

  it("names a colleague's live reservation and when it is released", () => {
    const built = view({
      result: read({
        rows: [
          row({
            decisionDraft: {
              draftId: 'ddr_01',
              staffId: 'stf_02',
              staffDisplayName: 'A. Balogun',
              reservedUntil: '2026-11-25T14:00:00Z',
            },
          }),
        ],
      }),
    });

    expect(built.rows[0]?.draftText).toContain('A. Balogun');
    expect(built.rows[0]?.draftText).toContain('25 Nov 2026');
  });

  it('names the reader’s own draft, and an expired reservation as open', () => {
    const own = view({
      result: read({
        rows: [
          row({
            decisionDraft: {
              draftId: 'ddr_01',
              staffId: 'stf_01',
              staffDisplayName: 'A. Adeyemi',
              reservedUntil: '2026-11-25T14:00:00Z',
            },
          }),
        ],
      }),
      viewerStaffId: 'stf_01',
    });
    expect(own.rows[0]?.draftText).toContain('Your draft');

    const expired = view({
      result: read({
        rows: [
          row({
            decisionDraft: {
              draftId: 'ddr_02',
              staffId: 'stf_02',
              staffDisplayName: 'A. Balogun',
              reservedUntil: '2026-11-25T09:00:00Z',
            },
          }),
        ],
      }),
    });
    expect(expired.rows[0]?.draftText).toBe(copy.reservedExpired);
  });

  it('names the filter that matched nothing and keeps the clear action reachable', () => {
    const built = view({
      result: read({ rows: [], dueTodayCount: 0, overdueCount: 0 }),
      area: { kind: 'ward', id: 'wrd_01' },
      areaLabel: 'Ward IV, Agbowo',
    });

    expect(built.empty).toBe(true);
    expect(built.filteredEmpty).toBe(true);
    expect(built.filterLabel).toBe('Ward IV, Agbowo');
  });

  it('states the clear queue with its as-at time and builds the next page link', () => {
    const built = view({
      result: read({ rows: [], dueTodayCount: 0, overdueCount: 0 }),
      nextCursor: 'cur_01ABC',
    });

    expect(built.empty).toBe(true);
    expect(built.filteredEmpty).toBe(false);
    expect(built.nextHref).toBe('/admin/queue?cursor=cur_01ABC');
  });

  it('labels a decided row without a countdown', () => {
    const built = view({
      result: read({
        rows: [row({ status: 'decided', daysRemaining: 0, daysOverdue: null })],
      }),
    });

    expect(built.rows[0]?.statusLabel).toBe('Decided');
    expect(built.rows[0]?.timeLabel).toBe('Decision recorded');
    expect(built.rows[0]?.decided).toBe(true);
  });

  it('uses the singular backing sentence for one backer', () => {
    const built = view({
      result: read({ rows: [row({ backingCount: 1, checkedBackingCount: 0 })] }),
    });
    expect(built.rows[0]?.backingText).toBe('1 backing, 0 checked');
  });

  it('keeps the English dates and whole minutes unchanged (`NFR-044`)', () => {
    const built = view();

    expect(built.rows[0]?.submittedText).toBe('18 Nov 2026');
    expect(built.rows[0]?.dueText).toBe('9 Dec 2026');
    expect(built.asAtText).toBe('As at 25 Nov 2026, 11:00');
  });

  it('names the month and pads the minutes in Yoruba (`NFR-044`)', () => {
    const built = view({
      locale: 'yo-NG',
      result: read({
        rows: [
          row({
            decisionDraft: {
              draftId: 'ddr_01',
              staffId: 'stf_02',
              staffDisplayName: 'A. Balogun',
              reservedUntil: '2026-11-25T14:00:00Z',
            },
          }),
        ],
      }),
    });

    const submitted = built.rows[0]?.submittedText ?? '';
    // Every Yoruba month name carries the word for month, where the old date style wrote `18 11 2026`.
    expect(submitted).toContain('Oṣù');
    expect(submitted).not.toMatch(/\b0\d\b/);
    // The old time style wrote `11:5`; the shared formatter keeps both minute digits.
    expect(built.asAtText).toContain('11:00');
    expect(built.rows[0]?.draftText).toContain('15:00');
    expect(built.answerRatePeriod).toContain('Oṣù');
  });
});
