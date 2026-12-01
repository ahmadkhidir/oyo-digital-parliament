/**
 * The Commitment Register screen states (`screens/08-commitment-register.md`, `C-024`).
 *
 * Each test renders the real page with the answer a case needs and asserts the state by its readable
 * content and its addresses. The runtime seam is doubled so the view model, the screen component and
 * the page's state mapping run together; the read itself is the domain's own.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { cleanup } from '@testing-library/react';
import type { CommitmentRegisterPage as RegisterPage } from '@odp/domain';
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
  changeCommitmentStatusAction: async () => ({ status: 'idle' }),
}));

const holder = vi.hoisted(() => ({
  result: null as unknown,
  choices: { ok: true, choices: { wards: [], areas: [] } } as unknown,
  staff: null as { staffId: string } | null,
}));

vi.mock('./_lib/runtime', () => ({
  getRecordRuntime: async () => ({ platform: {}, database: {}, reporting: {} }),
  readRegister: async () => holder.result,
  listWardChoices: async () => holder.choices,
  resolveRegisterStaff: async () => holder.staff,
}));

import CommitmentRegisterPage from './page';
import { lastRendered, registerFiguresKey } from './_lib/degraded';
import { registerSignature, readRegisterFilters } from './_lib/filters';

const COPY = catalogues['en-NG'].commitments;

/** One register page as `C-024` answers it. */
function page(overrides: Partial<RegisterPage> = {}): RegisterPage {
  return {
    totals: { committed: 41, delivered: 12, slipped: 5, dropped: 3, asAt: '2026-11-25T12:00:00Z' },
    resultCount: 41,
    commitments: [
      {
        id: 'com_01',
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
      },
    ],
    ledgerPath: '/declined',
    nextCursor: null,
    hasMore: false,
    ...overrides,
  };
}

/** Renders the page with one query. */
async function renderPage(query: Record<string, string> = {}) {
  return render(await CommitmentRegisterPage({ searchParams: Promise.resolve(query) }));
}

describe('CommitmentRegisterPage (screens/08-commitment-register.md)', () => {
  beforeEach(() => {
    holder.result = { ok: true, ...page() };
    holder.choices = {
      ok: true,
      choices: { wards: [{ id: 'wrd_01', name: 'Ward IV, Agbowo' }], areas: ['Ibadan North'] },
    };
    holder.staff = null;
  });

  it('renders the totals, the result count, the row and the ledger link', async () => {
    await renderPage();

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(COPY.heading);
    expect(screen.getAllByText(COPY.totals.committed).length).toBeGreaterThan(0);
    expect(screen.getAllByText('41').length).toBeGreaterThan(0);
    expect(screen.getByText('41 commitments are in the register.')).toBeInTheDocument();
    expect(screen.getByText('ODP-004821')).toBeInTheDocument();
    expect(screen.getByText('Owner: Director, Water Resources, Ibadan North')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: COPY.listLabel })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: COPY.ledgerLink })).toHaveAttribute(
      'href',
      '/declined',
    );
  });

  it('renders the filter form with every ward and every status', async () => {
    await renderPage();

    expect(screen.getByRole('combobox', { name: COPY.filters.ward })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: COPY.filters.area })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: COPY.filters.pillar })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: COPY.filters.status })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Ward IV, Agbowo' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Slipped' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: COPY.filters.apply })).toBeInTheDocument();
  });

  it('composes Staff mode for response staff, with a status control and reason on each commitment', async () => {
    holder.staff = { staffId: 'stf_01' };
    await renderPage();

    expect(screen.getByRole('combobox', { name: COPY.staff.control.label })).toBeInTheDocument();
    expect(screen.getByLabelText(COPY.staff.reason.label)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: COPY.staff.record })).toBeInTheDocument();
    // The screen publishes the commitment, never the colleague who can change it.
    expect(screen.queryByText('stf_01')).toBeNull();
  });

  it('keeps the register as published for every reader without the response role', async () => {
    await renderPage();

    expect(screen.queryByRole('combobox', { name: COPY.staff.control.label })).toBeNull();
    expect(screen.queryByLabelText(COPY.staff.reason.label)).toBeNull();
    expect(screen.queryByRole('button', { name: COPY.staff.record })).toBeNull();
  });

  it('names the filter that emptied the list and clears it', async () => {
    holder.result = { ok: true, ...page({ resultCount: 0, commitments: [] }) };
    await renderPage({ status: 'dropped' });

    expect(screen.getByText(COPY.states.emptyHeading)).toBeInTheDocument();
    expect(screen.getByText('Status: Dropped')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: COPY.filters.clear })).toHaveAttribute(
      'href',
      '/commitments',
    );
  });

  it('states a register that has never held a commitment with its as-at date', async () => {
    holder.result = {
      ok: true,
      ...page({
        totals: {
          committed: 0,
          delivered: 0,
          slipped: 0,
          dropped: 0,
          asAt: '2026-11-25T12:00:00Z',
        },
        resultCount: 0,
        commitments: [],
      }),
    };
    await renderPage();

    expect(screen.getByText(COPY.states.neverHeading)).toBeInTheDocument();
    expect(screen.getByText(/These totals were read at/)).toBeInTheDocument();
  });

  it('renders the error state with a retry and no rows', async () => {
    holder.result = {
      ok: false,
      code: 'SERVICE_DEGRADED',
      cause: 'COMMITMENT_REGISTER_UNAVAILABLE',
      message: 'refused',
      fields: {},
    };
    await renderPage({ pillar: 'health' });

    expect(screen.getByText(COPY.states.errorHeading)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: COPY.states.retry })).toHaveAttribute(
      'href',
      '/commitments?pillar=health',
    );
    expect(screen.queryByText('ODP-004821')).toBeNull();
  });

  it('keeps the last figures with their date when a later read refuses', async () => {
    holder.result = { ok: true, ...page() };
    await renderPage({ pillar: 'health' });

    // The same filters now refuse: the figures of the page just read stay, with their asAt.
    cleanup();
    holder.result = {
      ok: false,
      code: 'SERVICE_DEGRADED',
      cause: 'COMMITMENT_REGISTER_UNAVAILABLE',
      message: 'refused',
      fields: {},
    };
    await renderPage({ pillar: 'health' });

    expect(screen.getByText(COPY.states.partialHeading)).toBeInTheDocument();
    expect(screen.getByText(/last figures read/)).toBeInTheDocument();
    expect(screen.getAllByText('41').length).toBeGreaterThan(0);
    expect(screen.queryByText('ODP-004821')).toBeNull();
    expect(
      lastRendered.read(
        registerFiguresKey(registerSignature(readRegisterFilters({ pillar: 'health' }))),
      ),
    ).not.toBeNull();
  });

  it('refuses a filter the contract cannot accept before fetching a list', async () => {
    holder.result = {
      ok: false,
      code: 'VALIDATION_FAILED',
      cause: 'COMMITMENT_REGISTER_QUERY_INVALID',
      message: 'refused',
      fields: { pillar: 'ENUM_MISMATCH' },
    };
    await renderPage({ pillar: 'roads' });

    const notice = screen.getByRole('alert');
    expect(within(notice).getByText(COPY.states.invalidHeading)).toBeInTheDocument();
    expect(within(notice).getByText(/Pillar filter/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: COPY.filters.clear })).toHaveAttribute(
      'href',
      '/commitments',
    );
  });

  it('reports an unknown ward without pretending the register is empty', async () => {
    holder.result = {
      ok: false,
      code: 'NOT_FOUND',
      cause: 'WARD_NOT_FOUND',
      message: 'refused',
      fields: {},
    };
    await renderPage({ ward: 'wrd_missing' });

    expect(screen.getByText(COPY.states.wardNotFound)).toBeInTheDocument();
  });

  it('says so when the ward list cannot be read and keeps the other filters', async () => {
    holder.choices = { ok: false };
    await renderPage();

    expect(screen.getByText(COPY.filters.wardUnavailable)).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: COPY.filters.ward })).toBeNull();
    expect(screen.getByRole('combobox', { name: COPY.filters.pillar })).toBeInTheDocument();
  });
});
