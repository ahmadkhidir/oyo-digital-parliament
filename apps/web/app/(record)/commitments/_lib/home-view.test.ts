/**
 * The Record Home's view model (`screens/01-record-home.md`; `C-024`, `C-025`).
 *
 * The home's states are decided by two reads answering independently, so every case here fixes both
 * and asserts what a reader sees: the figure, the suppression, the empty statement, and the
 * difference between "nothing recorded" and "could not be read".
 */
import { describe, expect, it } from 'vitest';
import {
  SUPPRESSION_THRESHOLD,
  type CommitmentRegisterPage,
  type PublicLedgerPage,
  type SearchPage,
} from '@odp/domain';
import { catalogues } from '../../../../messages';
import { buildHomeView, buildSearchView } from './home-view';

const messages = catalogues['en-NG'];
const copy = messages.recordHome;

/** The register page the home reads: five recent commitments and the ward's count. */
function register(overrides: Partial<CommitmentRegisterPage> = {}): CommitmentRegisterPage {
  return {
    totals: { committed: 41, delivered: 12, slipped: 5, dropped: 3, asAt: '2026-11-25T12:00:00Z' },
    resultCount: 6,
    commitments: [
      {
        id: 'com_01',
        reference: 'ODP-004821',
        pillar: 'infrastructure',
        owner: 'Director, Water Resources',
        costBand: '5m_to_20m',
        targetDate: '2027-03-31',
        status: 'committed',
        statusReason: null,
        withdrawnByAuthor: false,
        ward: { id: 'wrd_01', name: 'Ward IV, Agbowo' },
        updatedAt: '2026-11-25T12:00:00Z',
      },
    ],
    ledgerPath: '/declined',
    nextCursor: null,
    hasMore: false,
    ...overrides,
  };
}

/** The ledger page the home reads: the ward's three totals. */
function ledger(overrides: Partial<PublicLedgerPage> = {}): PublicLedgerPage {
  return {
    totals: {
      declined: 3,
      unanswered: 2,
      withheld: 0,
      asAt: '2026-11-25T12:00:00Z',
      period: 'all',
    },
    reconciliationNote: 'These figures reconcile with the published answer rate.',
    entries: [],
    nextCursor: null,
    hasMore: false,
    ...overrides,
  };
}

/** Builds the home over one pair of reads. */
function build(
  registerPage: CommitmentRegisterPage | null = register(),
  ledgerPage: PublicLedgerPage | null = ledger(),
  options: { signedIn?: boolean; wardScoped?: boolean } = {},
) {
  const signedIn = options.signedIn ?? true;
  return buildHomeView({
    messages,
    locale: 'en-NG',
    signedIn,
    wardScoped: options.wardScoped ?? true,
    register: registerPage,
    ledger: ledgerPage,
    search: null,
  });
}

describe('the record home view (screens/01-record-home.md)', () => {
  it('summarises the ward from both reads with the instant they were read', () => {
    const view = build();

    expect(view.summary.heading).toBe(copy.summary.headingWard);
    expect(view.summary.figures).toEqual([
      { label: copy.summary.commitments, value: '6' },
      { label: copy.summary.declined, value: null },
      { label: copy.summary.unanswered, value: null },
      { label: copy.summary.withheld, value: '0' },
    ]);
    expect(view.summary.asAt).toContain('2026');
    expect(view.summary.scopeNote).toBe(copy.summary.scopeNote);
    expect(view.summary.signedOutNote).toBeNull();
  });

  it('suppresses a count below the ward-report threshold and publishes zero', () => {
    expect(SUPPRESSION_THRESHOLD).toBe(5);
    const view = build(register({ resultCount: 4 }), ledger());
    expect(view.summary.figures[0]).toEqual({ label: copy.summary.commitments, value: null });
    expect(view.summary.suppressionApplied).toBe(true);

    const five = build(register({ resultCount: 5 }), ledger());
    expect(five.summary.figures[0]?.value).toBe('5');
  });

  it('states an empty record instead of four zeroes', () => {
    const view = build(
      register({ resultCount: 0, commitments: [] }),
      ledger({
        totals: {
          declined: 0,
          unanswered: 0,
          withheld: 0,
          asAt: '2026-11-25T12:00:00Z',
          period: 'all',
        },
      }),
    );

    expect(view.summary.emptyBody).not.toBeNull();
    expect(view.summary.emptyBody).toContain('No submission has been decided');
    expect(view.recent.rows).toEqual([]);
    expect(view.recent.empty).toBe(copy.recent.empty);
  });

  it('renders the recent commitments as the register renders them', () => {
    const view = build();

    expect(view.recent.heading).toBe(copy.recent.headingWard);
    expect(view.recent.rows[0]?.reference).toBe('ODP-004821');
    expect(view.recent.rows[0]?.detail[0]).toBe('Owner: Director, Water Resources');
    expect(view.recent.rows[0]?.statusWord).toBe('Committed');
    expect(view.recent.allHref).toBe('/commitments');
  });

  it('keeps the figures and reports the list when the register read refused', () => {
    const view = build(null, ledger());

    expect(view.listError).not.toBeNull();
    expect(view.summary.figures.map((figure) => figure.value)).toEqual([null, null, '0']);
    expect(view.recent.rows).toEqual([]);
  });

  it('keeps the list and reports the figures when the ledger read refused', () => {
    const view = build(register(), null);

    expect(view.listError).toBeNull();
    expect(view.summary.figures.map((figure) => figure.label)).toEqual([copy.summary.commitments]);
    expect(view.summary.emptyBody).toBeNull();
    expect(view.recent.rows.length).toBe(1);
  });

  it('speaks for the campaign and offers sign-in to a visitor without a ward', () => {
    const view = build(register(), ledger(), { signedIn: false, wardScoped: false });

    expect(view.summary.heading).toBe(copy.summary.headingState);
    expect(view.summary.scopeNote).toBe(copy.summary.scopeNoteState);
    expect(view.summary.signedOutNote).toBe(copy.summary.signedOutNote);
    expect(view.summary.figures).toEqual([
      { label: copy.summary.commitmentsState, value: '6' },
      { label: copy.summary.declined, value: '3' },
      { label: copy.summary.unanswered, value: '2' },
      { label: copy.summary.withheld, value: '0' },
    ]);
    expect(view.summary.suppressionApplied).toBe(false);
    expect(view.recent.heading).toBe(copy.recent.headingAll);
    expect(view.raiseHref).toBe('/join');
  });

  it('publishes the whole-record summary below the ward threshold', () => {
    const view = build(
      register({ resultCount: 1 }),
      ledger({
        totals: {
          declined: 1,
          unanswered: 1,
          withheld: 1,
          asAt: '2026-11-25T12:00:00Z',
          period: 'all',
        },
      }),
      { signedIn: false, wardScoped: false },
    );

    expect(view.summary.figures.map((figure) => figure.value)).toEqual(['1', '1', '1', '1']);
    expect(view.summary.suppressionApplied).toBe(false);
  });

  it('sends a signed-in member to the submission form from the primary action', () => {
    expect(build().raiseHref).toBe('/submit');
    expect(build().registerHref).toBe('/commitments');
    expect(build().ledgerHref).toBe('/declined');
  });

  it('renders the whole screen in Yoruba', () => {
    const yo = catalogues['yo-NG'];
    const view = buildHomeView({
      messages: yo,
      locale: 'yo-NG',
      signedIn: true,
      wardScoped: true,
      register: register(),
      ledger: ledger(),
      search: null,
    });

    expect(view.heading).toBe(yo.recordHome.heading);
    expect(view.summary.heading).toBe(yo.recordHome.summary.headingWard);
    expect(view.recent.heading).toBe(yo.recordHome.recent.headingWard);
    expect(view.raiseLabel).toBe(yo.recordHome.raise);
  });
});

describe('the record home search (C-038, NFR-009)', () => {
  /** One search page as the contract answers it. */
  function searchPage(overrides: Partial<SearchPage> = {}): SearchPage {
    return {
      results: [
        {
          reference: 'ODP-004821',
          title: 'Borehole at Agbowo market',
          snippet: '…has been dry since March…',
          pillar: 'infrastructure',
          wardId: 'wrd_01',
          status: 'awaiting_decision',
          rank: 0.83,
        },
      ],
      resultCount: 1,
      fallbackPath: null,
      degraded: false,
      nextCursor: null,
      hasMore: false,
      ...overrides,
    };
  }

  it('renders each result with its reference, words, pillar and status', () => {
    const view = buildSearchView(messages, 'en-NG', { query: 'borehole', page: searchPage() });

    expect(view.heading).toBe('Results for “borehole”');
    expect(view.resultLine).toBe('One submission matches your search.');
    expect(view.results[0]).toEqual({
      reference: 'ODP-004821',
      href: '/s/ODP-004821',
      title: 'Borehole at Agbowo market',
      snippet: '…has been dry since March…',
      pillarLabel: 'Infrastructure',
      statusKey: 'awaiting-decision',
      statusWord: 'Awaiting a decision',
    });
    expect(view.emptyLine).toBeNull();
    expect(view.degraded).toBeNull();
    expect(view.clearHref).toBe('/');
  });

  it('carries a status the token family has no shape for as a word only', () => {
    const view = buildSearchView(messages, 'en-NG', {
      query: 'borehole',
      page: searchPage({
        results: [
          {
            reference: 'ODP-004822',
            title: 'A decided record',
            snippet: '…',
            pillar: 'health',
            status: 'decided',
            rank: 0.7,
          },
        ],
      }),
    });

    expect(view.results[0]?.statusKey).toBeNull();
    expect(view.results[0]?.statusWord).toBe('Answered');
  });

  it('states a search that matched nothing', () => {
    const view = buildSearchView(messages, 'en-NG', {
      query: 'borehole',
      page: searchPage({ results: [], resultCount: 0 }),
    });

    expect(view.resultLine).toBe('0 submissions match your search.');
    expect(view.emptyLine).toBe(copy.search.empty);
  });

  it('offers the contract’s fallback when the index could not be read', () => {
    const view = buildSearchView(messages, 'en-NG', {
      query: 'borehole',
      page: searchPage({
        results: [],
        resultCount: 0,
        fallbackPath: '/wards/wrd_01',
        degraded: true,
        degradedReason: 'SEARCH_UNAVAILABLE',
      }),
    });

    expect(view.degraded).toEqual({
      body: copy.search.degradedBody,
      fallbackHref: '/wards/wrd_01',
    });
    expect(view.emptyLine).toBeNull();
  });

  it('pages a search by its own terms', () => {
    const view = buildSearchView(messages, 'en-NG', {
      query: 'borehole water',
      page: searchPage({ nextCursor: 'cur_01J9ZB3E5F7G9H1J3K5L7M9NPQ' }),
    });

    expect(view.nextHref).toBe('/?q=borehole%20water&c=cur_01J9ZB3E5F7G9H1J3K5L7M9NPQ');
  });

  it('renders the results in Yoruba', () => {
    const yo = catalogues['yo-NG'];
    const view = buildSearchView(yo, 'yo-NG', { query: 'borehole', page: searchPage() });

    expect(view.results[0]?.statusWord).toBe(yo.recordHome.search.statuses.awaiting_decision);
    expect(view.resultLine).toBe(yo.recordHome.search.countOne);
  });
});
