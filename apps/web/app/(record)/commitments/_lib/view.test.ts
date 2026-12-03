/**
 * The Commitment Register's view model (`screens/08-commitment-register.md`, `C-024`, `FEAT-007`).
 *
 * Each case asserts the state by the words a reader sees, and the addresses by the filter state they
 * carry, because those are the two things the screen promises: a promise is readable and a view is
 * reproducible.
 */
import { describe, expect, it } from 'vitest';
import type { CommitmentRegisterPage, CommitmentRegisterRow } from '@odp/domain';
import { catalogues } from '../../../../messages';
import type { RegisterFilters } from './filters';
import { buildRegisterView, neverPopulated } from './view';

const messages = catalogues['en-NG'];
const copy = messages.commitments;

/** The filters the address carries when none is chosen. */
const NO_FILTERS: RegisterFilters = {
  wardId: null,
  localGovernmentArea: null,
  pillar: null,
  status: null,
  cursor: null,
};

/** One commitment row as `C-024` returns it. */
function row(overrides: Partial<CommitmentRegisterRow> = {}): CommitmentRegisterRow {
  return {
    id: 'com_01J9ZB2D4E6F8G1H3J5K7L9MNP',
    reference: 'ODP-004821',
    pillar: 'infrastructure',
    owner: 'Director, Water Resources, Ibadan North',
    costBand: '5m_to_20m',
    targetDate: '2027-03-31',
    status: 'committed',
    statusReason: null,
    withdrawnByAuthor: false,
    ward: { id: 'wrd_01', name: 'Ward IV, Agbowo' },
    updatedAt: '2026-11-25T12:00:00Z',
    ...overrides,
  };
}

/** One register page. */
function page(overrides: Partial<CommitmentRegisterPage> = {}): CommitmentRegisterPage {
  return {
    totals: {
      committed: 41,
      delivered: 12,
      slipped: 5,
      dropped: 3,
      asAt: '2026-11-25T12:00:00Z',
    },
    resultCount: 1,
    commitments: [row()],
    ledgerPath: '/declined',
    nextCursor: null,
    hasMore: false,
    ...overrides,
  };
}

/** Builds the view over one page and filter state. */
function build(
  overrides: Partial<CommitmentRegisterPage> = {},
  filters: RegisterFilters = NO_FILTERS,
  wards: ReadonlyMap<string, string> = new Map([['wrd_01', 'Ward IV, Agbowo']]),
) {
  return buildRegisterView({
    messages,
    locale: 'en-NG',
    page: page(overrides),
    filters,
    wards,
  });
}

describe('the commitment register view (screens/08-commitment-register.md, C-024)', () => {
  it('keeps the register’s own totals while the result count narrows', () => {
    const view = build({ resultCount: 41, commitments: [row()] });

    expect(view.totals.map((total) => `${total.label}: ${total.value}`)).toEqual([
      'Committed: 41',
      'Delivered: 12',
      'Slipped: 5',
      'Dropped: 3',
    ]);
    expect(view.totalsAsAt).toContain('2026');
    expect(view.resultLine).toBe('41 commitments are in the register.');
  });

  it('renders a row with its pillar, owner, cost band, due date and status word', () => {
    const [rendered] = build().rows;

    expect(rendered).toBeDefined();
    expect(rendered?.href).toBe('/s/ODP-004821');
    expect(rendered?.reference).toBe('ODP-004821');
    expect(rendered?.pillarLabel).toBe('Infrastructure');
    expect(rendered?.detail).toEqual([
      'Owner: Director, Water Resources, Ibadan North',
      'Cost band: ₦5 million to ₦20 million',
      'Due: 31 Mar 2027',
    ]);
    expect(rendered?.statusKey).toBe('committed');
    expect(rendered?.statusWord).toBe('Committed');
    expect(rendered?.flag).toBeNull();
  });

  it('marks a withdrawn author and prints a dropped commitment’s stated reason', () => {
    const [rendered] = build({
      commitments: [
        row({
          status: 'dropped',
          statusReason: 'The appropriation was withdrawn.',
          withdrawnByAuthor: true,
        }),
      ],
    }).rows;

    expect(rendered?.statusKey).toBe('dropped');
    expect(rendered?.statusWord).toBe('Dropped');
    expect(rendered?.flag).toBe(copy.row.withdrawnFlag);
    expect(rendered?.detail.at(-1)).toBe('Reason: The appropriation was withdrawn.');
  });

  it('names each filter in force and offers the way to clear it', () => {
    const view = build(
      {},
      { ...NO_FILTERS, wardId: 'wrd_01', pillar: 'health', status: 'slipped' },
    );

    expect(view.activeFilters.map((filter) => `${filter.label}: ${filter.value}`)).toEqual([
      'Ward: Ward IV, Agbowo',
      'Pillar: Health',
      'Status: Slipped',
    ]);
    expect(view.activeFilters[0]?.clearHref).toBe('/commitments?pillar=health&status=slipped');
    expect(view.clearHref).toBe('/commitments');
    expect(view.resultLine).toBe('One commitment matches these filters.');
  });

  it('tells an empty filtered result from a register that has never held a commitment', () => {
    const filtered = build(
      { resultCount: 0, commitments: [] },
      { ...NO_FILTERS, status: 'dropped' },
    );
    expect(filtered.resultLine).toBe('0 commitments match these filters.');

    const zero = page({
      totals: { committed: 0, delivered: 0, slipped: 0, dropped: 0, asAt: '2026-11-25T12:00:00Z' },
      resultCount: 0,
      commitments: [],
    });
    expect(neverPopulated(zero)).toBe(true);
    expect(neverPopulated(page({ commitments: [row()] }))).toBe(false);
  });

  it('pages forward without losing the filters and offers the newest page from a cursor', () => {
    const first = build(
      { nextCursor: 'cur_01J9ZB3E5F7G9H1J3K5L7M9NPQ', hasMore: true },
      {
        ...NO_FILTERS,
        pillar: 'health',
      },
    );
    expect(first.nextHref).toBe('/commitments?pillar=health&c=cur_01J9ZB3E5F7G9H1J3K5L7M9NPQ');
    expect(first.firstHref).toBeNull();

    const later = build(
      { nextCursor: 'cur_01J9ZB4F6G8H1J3K5L7M9NPQR' },
      {
        ...NO_FILTERS,
        pillar: 'health',
        cursor: 'cur_01J9ZB3E5F7G9H1J3K5L7M9NPQ',
      },
    );
    expect(later.firstHref).toBe('/commitments?pillar=health');
    expect(later.nextHref).toBe('/commitments?pillar=health&c=cur_01J9ZB4F6G8H1J3K5L7M9NPQR');
  });

  it('renders the whole screen in Yoruba', () => {
    const yo = catalogues['yo-NG'];
    const view = buildRegisterView({
      messages: yo,
      locale: 'yo-NG',
      page: page(),
      filters: NO_FILTERS,
      wards: new Map(),
    });

    expect(view.heading).toBe(yo.commitments.heading);
    expect(view.totals[0]?.label).toBe(yo.commitments.totals.committed);
    expect(view.rows[0]?.statusWord).toBe(yo.submissionDetail.commitment.statuses.committed);
    expect(view.ledgerLabel).toBe(yo.commitments.ledgerLink);
  });

  it('carries no media indicator when the row has none (screens/08, C-024)', () => {
    const view = buildRegisterView({
      messages,
      locale: 'en-NG',
      page: page({ commitments: [row()] }),
      filters: NO_FILTERS,
      wards: new Map(),
    });
    expect(view.rows[0]?.media).toEqual({ present: false, kinds: [] });
  });

  it('renders the C-024 media indicator kinds; nothing about a path or byte count', () => {
    const withMedia = { ...row(), media: { present: true, kinds: ['image', 'video'] as const } };
    const view = buildRegisterView({
      messages,
      locale: 'en-NG',
      page: page({ commitments: [withMedia] }),
      filters: NO_FILTERS,
      wards: new Map(),
    });
    expect(view.rows[0]?.media).toEqual({ present: true, kinds: ['image', 'video'] });
    expect(JSON.stringify(view.rows[0]?.media)).not.toMatch(/path|storage|filename|byte/i);
  });
});
