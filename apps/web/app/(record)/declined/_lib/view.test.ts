/**
 * The Public Ledger's view model (`screens/09-public-ledger.md`, `C-025`, `FEAT-008`).
 *
 * The ledger's promise is that every entry keeps its row and its reason: a decline prints the
 * decision in full, an unanswered entry states how late it is, and a withheld entry prints the public
 * legal note in the place of its body. Each case below asserts one of those, by the words a reader
 * sees.
 */
import { describe, expect, it } from 'vitest';
import type { PublicLedgerEntry, PublicLedgerPage } from '@odp/domain';
import { catalogues } from '../../../../messages';
import type { LedgerFilters } from './filters';
import { buildLedgerView, periodLine } from './view';

const messages = catalogues['en-NG'];
const copy = messages.ledger;

const NO_FILTERS: LedgerFilters = { wardId: null, cursor: null };

/** One ledger entry as `C-025` returns it. */
function entry(overrides: Partial<PublicLedgerEntry> = {}): PublicLedgerEntry {
  return {
    reference: 'ODP-004401',
    outcomeLabel: 'declined',
    ward: { id: 'wrd_01', name: 'Ward V, Bodija' },
    submittedAt: '2026-10-02T11:00:00Z',
    daysOverdue: null,
    decision: {
      type: 'decline',
      reason: 'The land is under a state acquisition order.',
      signatoryDisplayName: 'A. Balogun',
      publishedAt: '2026-10-14T09:00:00Z',
    },
    legalNote: null,
    ...overrides,
  };
}

/** One ledger page. */
function page(overrides: Partial<PublicLedgerPage> = {}): PublicLedgerPage {
  return {
    totals: {
      declined: 18,
      unanswered: 7,
      withheld: 2,
      asAt: '2026-11-25T12:00:00Z',
      period: 'all',
    },
    reconciliationNote: 'These figures reconcile with the published answer rate.',
    entries: [entry()],
    nextCursor: null,
    hasMore: false,
    ...overrides,
  };
}

/** Builds the view over one page. */
function build(overrides: Partial<PublicLedgerPage> = {}, filters: LedgerFilters = NO_FILTERS) {
  return buildLedgerView({ messages, locale: 'en-NG', page: page(overrides), filters });
}

describe('the public ledger view (screens/09-public-ledger.md, C-025)', () => {
  it('puts the three totals above the rows with the period and the as-at date', () => {
    const view = build();

    expect(view.totals.map((total) => `${total.label}: ${total.value}`)).toEqual([
      'Declined: 18',
      'Past the answer date: 7',
      'Held for legal review: 2',
    ]);
    expect(view.periodLine).toBe(copy.totals.periodAll);
    expect(view.totalsAsAt).toContain('2026');
    expect(view.note).toBe(copy.note);
  });

  it('renders a decline with its signatory and its reason in full', () => {
    const [rendered] = build().entries;

    expect(rendered?.outcomeWord).toBe('Declined');
    expect(rendered?.outcomeKey).toBe('declined');
    expect(rendered?.wardLine).toBe('Ward: Ward V, Bodija');
    expect(rendered?.submittedLine).toBe('Published 2 Oct 2026');
    expect(rendered?.decision?.title).toBe(copy.decision.decline);
    expect(rendered?.decision?.signatory).toBe('Signed by A. Balogun on 14 Oct 2026');
    expect(rendered?.decision?.reason).toBe('The land is under a state acquisition order.');
  });

  it('states how late an unanswered entry is', () => {
    const [one] = build({
      entries: [entry({ outcomeLabel: 'unanswered', daysOverdue: 1, decision: null })],
    }).entries;
    expect(one?.outcomeWord).toBe('Unanswered');
    expect(one?.outcomeKey).toBe('overdue');
    expect(one?.overdueLine).toBe('One day past the answer date');

    const [five] = build({
      entries: [entry({ outcomeLabel: 'unanswered', daysOverdue: 5, decision: null })],
    }).entries;
    expect(five?.overdueLine).toBe('5 days past the answer date');
  });

  it('keeps a withheld entry with its public legal note', () => {
    const [rendered] = build({
      entries: [
        entry({
          outcomeLabel: 'withheld',
          decision: null,
          legalNote: 'Held while a legal review decides whether it can appear.',
        }),
      ],
    }).entries;

    expect(rendered?.outcomeWord).toBe('Withheld');
    expect(rendered?.outcomeKey).toBe('withheld');
    expect(rendered?.legalNoteLabel).toBe(copy.entry.legalNoteLabel);
    expect(rendered?.legalNote).toBe('Held while a legal review decides whether it can appear.');
  });

  it('labels a decline a commit later answered, and a withdrawal, without removing either', () => {
    const [accepted] = build({
      entries: [
        entry({
          outcomeLabel: 'later_accepted',
          decision: {
            type: 'commit',
            reason: 'The borehole is on the 2027 water programme.',
            signatoryDisplayName: 'A. Balogun',
            publishedAt: '2026-11-01T09:00:00Z',
          },
        }),
      ],
    }).entries;
    expect(accepted?.outcomeWord).toBe('Later accepted');
    expect(accepted?.outcomeKey).toBe('committed');
    expect(accepted?.decision?.title).toBe(copy.decision.commit);

    const [withdrawn] = build({
      entries: [entry({ outcomeLabel: 'withdrawn', decision: null })],
    }).entries;
    expect(withdrawn?.outcomeWord).toBe('Withdrawn');
    expect(withdrawn?.outcomeKey).toBe('withdrawn');
  });

  it('states an empty ledger with the period it covers and the instant it was read', () => {
    const view = build({
      totals: {
        declined: 0,
        unanswered: 0,
        withheld: 0,
        asAt: '2026-11-25T12:00:00Z',
        period: '2026-10',
      },
      entries: [],
    });

    expect(view.periodLine).toBe('Covering October 2026');
    expect(view.emptyBody).toContain('in the period named above');
    expect(view.emptyBody).toContain('2026');
  });

  it('pages by cursor while keeping the ward', () => {
    const view = build(
      { nextCursor: 'cur_01J9ZB4F6G8H1J3K5L7M9NPQR' },
      { wardId: 'wrd_01', cursor: null },
    );

    expect(view.nextHref).toBe('/declined?ward=wrd_01&c=cur_01J9ZB4F6G8H1J3K5L7M9NPQR');
    expect(view.firstHref).toBeNull();
    expect(view.registerHref).toBe('/commitments');
  });

  it('names the period from the contract’s own value', () => {
    expect(periodLine(copy, 'en-NG', 'all')).toBe(copy.totals.periodAll);
    expect(periodLine(copy, 'en-NG', '2026-01')).toBe('Covering January 2026');
    expect(periodLine(catalogues['yo-NG'].ledger, 'yo-NG', 'all')).toBe(
      catalogues['yo-NG'].ledger.totals.periodAll,
    );
  });

  it('renders the whole screen in Yoruba', () => {
    const yo = catalogues['yo-NG'];
    const view = buildLedgerView({
      messages: yo,
      locale: 'yo-NG',
      page: page(),
      filters: NO_FILTERS,
    });

    expect(view.heading).toBe(yo.ledger.heading);
    expect(view.totals[0]?.label).toBe(yo.ledger.totals.declined);
    expect(view.entries[0]?.outcomeWord).toBe(yo.ledger.outcomes.declined);
  });

  it('carries no media indicator when the entry has none (screens/09, C-025)', () => {
    const view = build();
    expect(view.entries[0]?.media).toEqual({ present: false, kinds: [] });
  });

  it('renders the C-025 media indicator kinds; nothing about a path or byte count', () => {
    const withMedia = {
      ...entry(),
      media: { present: true, kinds: ['image', 'video'] as const },
    };
    const view = buildLedgerView({
      messages,
      locale: 'en-NG',
      page: page({ entries: [withMedia] }),
      filters: NO_FILTERS,
    });
    expect(view.entries[0]?.media).toEqual({ present: true, kinds: ['image', 'video'] });
    expect(JSON.stringify(view.entries[0]?.media)).not.toMatch(/path|storage|filename|byte/i);
  });

  it('a withheld entry carries no media indicator; nothing is served', () => {
    const withheldWithMedia = {
      ...entry({ outcomeLabel: 'withheld', legalNote: 'Withheld for legal review.' }),
      media: { present: true, kinds: ['image'] as const },
    };
    const view = buildLedgerView({
      messages,
      locale: 'en-NG',
      page: page({ entries: [withheldWithMedia] }),
      filters: NO_FILTERS,
    });
    expect(view.entries[0]?.media).toEqual({ present: false, kinds: [] });
  });
});
