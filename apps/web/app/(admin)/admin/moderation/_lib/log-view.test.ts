/**
 * The moderation log's presentation states (`screens/17-moderation-log.md`, `C-049`, `C-051`).
 *
 * The domain reads are fixtures here: this suite proves the states the screen names — the five-day
 * window and its late marker, a removal that cited no rule, a case without an appeal, a reassigned case
 * and the appeal's decision date — are derived from the record rather than guessed.
 */
import { describe, expect, it } from 'vitest';
import { catalogues } from '../../../../../messages';
import type { AppealQueueRead, ModerationCaseRow, ModerationQueueRead } from '@odp/domain';
import { buildModerationView, type ModerationViewInput } from './log-view';

const locale = 'en-NG';

const rule = {
  id: 'rul_01',
  code: 'R-02',
  title: 'Unverified allegations against named people',
  text: 'Do not publish an allegation of wrongdoing against a named person without evidence.',
};

/** One removal, with the fields the screen reads. */
function caseRow(overrides: Partial<ModerationCaseRow> = {}): ModerationCaseRow {
  return {
    moderationActionId: 'mda_01',
    commentId: 'cmt_01',
    commentBody:
      'The tender was never advertised in this ward, so how did the contractor get chosen?',
    routingFlag: 'ordinary',
    action: 'remove',
    rule,
    moderatorDisplayName: 'M. Ojo',
    occurredAt: '2026-11-18T11:00:00Z',
    reviewStatus: 'open',
    appeal: {
      id: 'apl_01',
      reason: 'The comment criticises a procurement decision and names no person.',
      status: 'open',
    },
    assignedReviewerId: null,
    ...overrides,
  };
}

/** A queue read with one case unless the caller replaces it. */
function queue(cases: readonly ModerationCaseRow[] = [caseRow()]): ModerationQueueRead {
  return {
    ok: true,
    openCount: cases.length,
    pastFiveDaysCount: 0,
    cases,
    nextCursor: null,
  };
}

/** The appeal queue read for the case above, unless the caller replaces it. */
function appeals(overrides: Partial<AppealQueueRead> = {}): AppealQueueRead {
  return {
    ok: true,
    appeals: [
      {
        id: 'apl_01',
        commentId: 'cmt_01',
        reason: 'The comment criticises a procurement decision and names no person.',
        status: 'open',
        assignedReviewerId: null,
        createdAt: '2026-11-18T10:30:00Z',
        decideBy: '2026-11-23T10:30:00Z',
        moderationAction: { ruleCode: 'R-02', occurredAt: '2026-11-18T11:00:00Z' },
      },
    ],
    overdueCount: 0,
    nextCursor: null,
    ...overrides,
  };
}

/** Builds the view with the defaults this suite does not vary. */
function view(
  overrides: Partial<ModerationViewInput> = {},
): ReturnType<typeof buildModerationView> {
  const resolved = overrides.locale ?? locale;
  return buildModerationView({
    copy: catalogues[resolved].staff.moderation,
    locale: resolved,
    read: { ok: true, cases: queue(), appeals: appeals(), asAt: '2026-11-19T09:00:00Z' },
    viewerStaffId: 'stf_REV1',
    viewerRole: 'external_reviewer',
    showHistory: false,
    caseHref: (id) => `/admin/moderation?case=${id}`,
    nextHref: (cursor) => `/admin/moderation?cursor=${cursor}`,
    historyHref: '/admin/moderation?state=all',
    openOnlyHref: '/admin/moderation',
    ...overrides,
  });
}

describe('buildModerationView', () => {
  it('orders cases by the five-day window and marks the one past it', () => {
    const built = view({
      read: {
        ok: true,
        cases: queue([
          caseRow({
            moderationActionId: 'mda_NEW',
            occurredAt: '2026-11-18T11:00:00Z',
          }),
          caseRow({
            moderationActionId: 'mda_OLD',
            occurredAt: '2026-11-10T11:00:00Z',
          }),
        ]),
        appeals: appeals(),
        asAt: '2026-11-19T09:00:00Z',
      },
    });

    expect(built.cases.map((entry) => entry.id)).toEqual(['mda_OLD', 'mda_NEW']);
    expect(built.cases[0]?.late).toBe(true);
    expect(built.cases[0]?.lateText).toBe('4 days past the five-day window');
    expect(built.cases[1]?.late).toBe(false);
  });

  it('marks a removal that cited no rule as invalid', () => {
    const built = view({
      read: {
        ok: true,
        cases: queue([caseRow({ rule: null })]),
        appeals: null,
        asAt: '2026-11-19T09:00:00Z',
      },
    });

    expect(built.cases[0]?.invalid).toBe(true);
    expect(built.cases[0]?.rule).toBeNull();
    expect(built.selected?.invalid).toBe(true);
  });

  it('leaves a case with no appeal undecided and offers no decision controls', () => {
    const built = view({
      read: {
        ok: true,
        cases: queue([caseRow({ appeal: null })]),
        appeals: null,
        asAt: '2026-11-19T09:00:00Z',
      },
    });

    expect(built.cases[0]?.appeal).toBeNull();
    expect(built.cases[0]?.canDecide).toBe(false);
  });

  it('carries the appeal decision date and its overdue state from C-051', () => {
    const built = view({
      read: {
        ok: true,
        cases: queue(),
        appeals: appeals({ overdueCount: 1 }),
        asAt: '2026-11-25T09:00:00Z',
      },
    });

    expect(built.selected?.appeal?.deadlineText).toContain('23 Nov 2026');
    expect(built.selected?.appeal?.overdue).toBe(true);
    expect(built.appealOverdueText).toBe('1 appeal past its decision date');
  });

  it('says the appeal timing could not be read instead of inventing a deadline', () => {
    const built = view({
      read: { ok: true, cases: queue(), appeals: null, asAt: '2026-11-19T09:00:00Z' },
    });

    expect(built.appealWindowUnavailable).toBe(true);
    expect(built.selected?.appeal?.deadlineText).toBeNull();
    expect(built.selected?.appeal?.overdue).toBe(false);
  });

  it('keeps a reassigned case readable and hides its decision from the other reviewer', () => {
    const built = view({
      read: {
        ok: true,
        cases: queue([caseRow({ assignedReviewerId: 'stf_REV2' })]),
        appeals: appeals(),
        asAt: '2026-11-19T09:00:00Z',
      },
    });

    expect(built.selected?.reassigned).toBe(true);
    expect(built.selected?.assignedToViewer).toBe(false);
    expect(built.selected?.canDecide).toBe(false);
  });

  it('opens a reassigned case for the reviewer it moved to', () => {
    const built = view({
      read: {
        ok: true,
        cases: queue([caseRow({ assignedReviewerId: 'stf_REV1' })]),
        appeals: appeals(),
        asAt: '2026-11-19T09:00:00Z',
      },
    });

    expect(built.selected?.assignedToViewer).toBe(true);
    expect(built.selected?.canDecide).toBe(true);
  });

  it('selects the case the address named and keeps the history switch in its links', () => {
    const built = view({
      selectedId: 'mda_02',
      showHistory: true,
      caseHref: (id) => `/admin/moderation?case=${id}&state=all`,
      read: {
        ok: true,
        cases: {
          ...queue([
            caseRow(),
            caseRow({ moderationActionId: 'mda_02', reviewStatus: 'reversed' }),
          ]),
          nextCursor: 'cur_01',
        },
        appeals: appeals(),
        asAt: '2026-11-19T09:00:00Z',
      },
    });

    expect(built.selected?.id).toBe('mda_02');
    expect(built.selected?.reviewStatusLabel).toBe('Reversed');
    expect(built.cases[1]?.href).toBe('/admin/moderation?case=mda_02&state=all');
    expect(built.nextHref).toBe('/admin/moderation?cursor=cur_01');
    expect(built.showHistory).toBe(true);
  });

  it('states an empty log with the instant it was read at', () => {
    const built = view({
      read: {
        ok: true,
        cases: queue([]),
        appeals: appeals({ appeals: [], overdueCount: 0 }),
        asAt: '2026-11-19T09:00:00Z',
      },
    });

    expect(built.empty).toBe(true);
    expect(built.selected).toBeNull();
    expect(built.asAtText).toContain('As at 19 Nov 2026');
  });

  it('keeps the English dates and whole minutes unchanged (`NFR-044`)', () => {
    const built = view();

    expect(built.selected?.occurredText).toBe('18 Nov 2026, 12:00');
    expect(built.selected?.deadlineText).toBe('23 Nov 2026, 12:00');
    expect(built.asAtText).toBe('As at 19 Nov 2026, 10:00');
  });

  it('names the month and pads the minutes in Yoruba (`NFR-044`)', () => {
    const built = view({ locale: 'yo-NG' });

    const occurred = built.selected?.occurredText ?? '';
    // The date half names the month, where the old date style wrote `18 11 2026`.
    expect(occurred.split(',')[0]).toContain('Oṣù');
    expect(occurred.split(',')[0]).not.toMatch(/\b0\d\b/);
    // The old time style wrote `12:0`; the shared formatter keeps both minute digits.
    expect(occurred).toContain('12:00');
    expect(built.asAtText).toContain('10:00');
  });
});
