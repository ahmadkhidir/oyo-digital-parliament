/**
 * The Public Ledger screen states (`screens/09-public-ledger.md`, `C-025`).
 *
 * Each test renders the real page with the answer a case needs and asserts the state by its readable
 * content: the totals, each entry with its label, and the addresses the page offers.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { PublicLedgerPage as LedgerPage } from '@odp/domain';
import { catalogues } from '../../../messages';

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined, set: () => {} }),
  headers: async () => new Headers(),
}));

vi.mock('../../../lib/session/session-cookies', () => ({
  presentedMemberSessionToken: async () => null,
}));

vi.mock('../me/_lib/runtime', () => ({
  resolveMyRecordSession: async () => ({ kind: 'signed-out' }),
  readWardName: async () => null,
}));

vi.mock('./actions', () => ({
  changeLocaleAction: async () => {},
}));

const holder = vi.hoisted(() => ({
  result: null as unknown,
  choices: { ok: true, choices: { wards: [], areas: [] } } as unknown,
}));

vi.mock('../commitments/_lib/runtime', () => ({
  getRecordRuntime: async () => ({ platform: {}, database: {}, reporting: {} }),
  readLedger: async () => holder.result,
  listWardChoices: async () => holder.choices,
  readRegister: async () => ({
    ok: false,
    code: 'SERVICE_DEGRADED',
    cause: 'x',
    message: 'x',
    fields: {},
  }),
}));

import PublicLedgerPage from './page';

const COPY = catalogues['en-NG'].ledger;

/** One ledger page as `C-025` answers it. */
function page(overrides: Partial<LedgerPage> = {}): LedgerPage {
  return {
    totals: {
      declined: 18,
      unanswered: 7,
      withheld: 2,
      asAt: '2026-11-25T12:00:00Z',
      period: 'all',
    },
    reconciliationNote: 'These figures reconcile with the published answer rate.',
    entries: [
      {
        reference: 'ODP-004512',
        outcomeLabel: 'unanswered',
        ward: { id: 'wrd_01', name: 'Ward IV, Agbowo' },
        submittedAt: '2026-10-30T08:10:00Z',
        daysOverdue: 5,
        decision: null,
        legalNote: null,
      },
      {
        reference: 'ODP-004401',
        outcomeLabel: 'declined',
        ward: { id: 'wrd_02', name: 'Ward V, Bodija' },
        submittedAt: '2026-10-02T11:00:00Z',
        daysOverdue: null,
        decision: {
          type: 'decline',
          reason: 'The land is under a state acquisition order.',
          signatoryDisplayName: 'A. Balogun',
          publishedAt: '2026-10-14T09:00:00Z',
        },
        legalNote: null,
      },
    ],
    nextCursor: null,
    hasMore: false,
    ...overrides,
  };
}

/** Renders the page with one query. */
async function renderPage(query: Record<string, string> = {}) {
  return render(await PublicLedgerPage({ searchParams: Promise.resolve(query) }));
}

describe('PublicLedgerPage (screens/09-public-ledger.md)', () => {
  beforeEach(() => {
    holder.result = { ok: true, ...page() };
    holder.choices = {
      ok: true,
      choices: { wards: [{ id: 'wrd_01', name: 'Ward IV, Agbowo' }], areas: ['Ibadan North'] },
    };
  });

  it('renders the totals above the rows with the period, the note and the register link', async () => {
    await renderPage();

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(COPY.heading);
    expect(screen.getAllByText(COPY.totals.declined).length).toBeGreaterThan(1);
    expect(screen.getAllByText('18').length).toBeGreaterThan(0);
    expect(screen.getByText(COPY.totals.periodAll)).toBeInTheDocument();
    expect(screen.getByText(COPY.note)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: COPY.registerLink })).toHaveAttribute(
      'href',
      '/commitments',
    );
  });

  it('renders each entry with its label, its ward and its reason', async () => {
    await renderPage();

    expect(screen.getByText('ODP-004512')).toBeInTheDocument();
    expect(screen.getAllByText(COPY.outcomes.unanswered).length).toBeGreaterThan(0);
    expect(screen.getByText('5 days past the answer date')).toBeInTheDocument();
    expect(screen.getByText('Ward: Ward V, Bodija')).toBeInTheDocument();
    expect(screen.getByText(COPY.decision.decline)).toBeInTheDocument();
    expect(screen.getByText(/state acquisition order/)).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'ODP-004401' })[0]).toHaveAttribute(
      'href',
      '/s/ODP-004401',
    );
  });

  it('states an empty ledger with its period rather than failing', async () => {
    holder.result = {
      ok: true,
      ...page({
        totals: {
          declined: 0,
          unanswered: 0,
          withheld: 0,
          asAt: '2026-11-25T12:00:00Z',
          period: 'all',
        },
        entries: [],
      }),
    };
    await renderPage();

    expect(screen.getByText(COPY.states.emptyHeading)).toBeInTheDocument();
    expect(screen.getByText(/in the period named above/)).toBeInTheDocument();
  });

  it('renders the error state with a retry and no stale total', async () => {
    holder.result = {
      ok: false,
      code: 'SERVICE_DEGRADED',
      cause: 'PUBLIC_LEDGER_UNAVAILABLE',
      message: 'refused',
      fields: {},
    };
    await renderPage({ ward: 'wrd_01' });

    expect(screen.getByText(COPY.states.errorHeading)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: COPY.states.retry })).toHaveAttribute(
      'href',
      '/declined?ward=wrd_01',
    );
    expect(screen.queryByText('ODP-004512')).toBeNull();
  });

  it('keeps the last totals with their date when a later read refuses', async () => {
    await renderPage();
    cleanup();
    holder.result = {
      ok: false,
      code: 'SERVICE_DEGRADED',
      cause: 'PUBLIC_LEDGER_UNAVAILABLE',
      message: 'refused',
      fields: {},
    };
    await renderPage();

    expect(screen.getByText(COPY.states.partialHeading)).toBeInTheDocument();
    expect(screen.getAllByText('18').length).toBeGreaterThan(0);
    expect(screen.queryByText('ODP-004512')).toBeNull();
  });

  it('narrows to a ward without losing the entries', async () => {
    await renderPage({ ward: 'wrd_01' });

    expect(screen.getByRole('combobox', { name: COPY.filters.ward })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: COPY.filters.apply })).toBeInTheDocument();
    expect(screen.getByText('ODP-004512')).toBeInTheDocument();
  });

  it('says so when the ward list cannot be read and still shows the ledger', async () => {
    holder.choices = { ok: false };
    await renderPage();

    expect(screen.getByText(COPY.filters.wardUnavailable)).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: COPY.filters.ward })).toBeNull();
    expect(screen.getByText('ODP-004512')).toBeInTheDocument();
  });
});
