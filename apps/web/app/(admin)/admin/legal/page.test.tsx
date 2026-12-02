/**
 * The Legal Review screen's declared states (`screens/18-legal-review.md`, `C-053`, `C-054`).
 *
 * The page is rendered against a stubbed session, read and action: the suite proves the states the
 * screen names — open with the held text beside the reason, cleared, withheld, taken down, restored,
 * empty, error and the role gate — rather than re-testing the domain reads.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { catalogues } from '../../../../messages';
import type { LegalCaseRow, LegalQueueRead } from '@odp/domain';

type LegalReadStub =
  | { readonly ok: true; readonly queue: LegalQueueRead; readonly asAt: string }
  | {
      readonly ok: false;
      readonly code: string;
      readonly cause: string;
      readonly message: string;
      readonly fields: Readonly<Record<string, string>>;
    };

const holder = vi.hoisted(() => ({
  access: {
    kind: 'ready' as const,
    staff: { id: 'stf_LEG1', role: 'legal_reviewer', fullName: 'A. Adeyemi' },
  },
  queries: [] as { readonly status?: string; readonly cursor?: string }[],
  read: null as unknown,
}));

vi.mock('../../../../lib/i18n/locale', () => ({ resolveLocale: async () => 'en-NG' }));
vi.mock('../../../../lib/staff-session/session', () => ({
  readStaffAccess: async () => holder.access,
}));
vi.mock('./actions', () => ({
  decideLegalReviewAction: async () => ({ status: 'idle', values: {} }),
}));
vi.mock('./_lib/runtime', () => ({
  getLegalRuntime: async () => ({}),
  readLegalQueuePage: async (
    _runtime: unknown,
    _caller: unknown,
    query: { readonly status?: string; readonly cursor?: string },
  ) => {
    holder.queries.push(query);
    return holder.read;
  },
}));

import LegalReviewPage from './page';

const messages = catalogues['en-NG'];
const copy = messages.staff.legal;

const heldText =
  'The contractor named in this tender paid a councillor before the award was announced.';
const reasonText = 'This names a company and accuses it of fraud without evidence.';

/** One held case, with the fields the screen reads. */
function caseRow(overrides: Partial<LegalCaseRow> = {}): LegalCaseRow {
  return {
    id: 'lrv_01',
    submissionId: 'sub_01',
    commentId: null,
    heldText,
    requestedByDisplayName: 'Seun A.',
    reason: reasonText,
    status: 'open',
    requestedAt: '2026-11-18T10:40:00Z',
    daysOpen: 1,
    ...overrides,
  };
}

/** The default read: one open case, nothing else held. */
function openRead(
  cases: readonly LegalCaseRow[] = [caseRow()],
): Extract<LegalReadStub, { ok: true }> {
  return {
    ok: true,
    queue: {
      ok: true,
      openCount: cases.filter((row) => row.status === 'open').length,
      reviewerAvailable: true,
      cases,
      nextCursor: null,
    },
    asAt: '2026-11-19T09:00:00Z',
  };
}

/** Renders the page with the query the reader arrived on. */
async function renderPage(
  params: Readonly<Record<string, string | string[] | undefined>> = {},
): Promise<void> {
  render(await LegalReviewPage({ searchParams: Promise.resolve(params) }));
}

beforeEach(() => {
  holder.queries = [];
  holder.access = {
    kind: 'ready',
    staff: { id: 'stf_LEG1', role: 'legal_reviewer', fullName: 'A. Adeyemi' },
  };
  holder.read = openRead();
});

describe('LegalReviewPage', () => {
  it('puts the held text beside the reason it was raised', async () => {
    await renderPage();

    expect(screen.getByRole('heading', { name: copy.heading, level: 1 })).toBeInTheDocument();
    expect(screen.getByText(copy.personalDataNotice)).toBeInTheDocument();
    expect(screen.getByText('1 open')).toBeInTheDocument();

    const held = screen.getByRole('region', { name: copy.textPanelHeading });
    const reason = screen.getByRole('region', { name: copy.reasonPanelHeading });
    expect(within(held).getByText(heldText)).toBeInTheDocument();
    expect(within(reason).getByText(reasonText)).toBeInTheDocument();
    expect(within(reason).getByText('Seun A.')).toBeInTheDocument();

    expect(screen.getByRole('button', { name: copy.clear })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: copy.withhold })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: copy.takedown })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: copy.restore })).not.toBeInTheDocument();
  });

  it('keeps the queue readable when it is filtered to a decided state', async () => {
    holder.read = openRead([
      caseRow({ id: 'lrv_02', status: 'withheld', daysOpen: 4 }),
    ]);
    await renderPage({ status: 'withheld', case: 'lrv_02', decided: 'withheld' });

    expect(holder.queries.at(-1)?.status).toBe('withheld');
    expect(screen.getByText(copy.states.withheld.heading)).toBeInTheDocument();
    expect(screen.getByText(copy.states.withheld.body)).toBeInTheDocument();
    // A withheld item is restored, never cleared a second time.
    expect(screen.getByRole('button', { name: copy.restore })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: copy.clear })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(copy.publicNoteLabel)).not.toBeInTheDocument();
  });

  it('names a taken-down case and offers only restore', async () => {
    holder.read = openRead([caseRow({ id: 'lrv_03', status: 'takedown', daysOpen: 9 })]);
    await renderPage({ status: 'takedown', case: 'lrv_03', decided: 'takedown' });

    expect(screen.getAllByText(copy.states.takedown.heading).length).toBeGreaterThan(0);
    expect(screen.getByText(copy.states.takedown.body)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: copy.restore })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: copy.withhold })).not.toBeInTheDocument();
  });

  it('tells a cleared case from a restored one', async () => {
    holder.read = openRead([caseRow({ id: 'lrv_04', status: 'cleared' })]);
    await renderPage({ status: 'cleared', case: 'lrv_04', decided: 'cleared' });
    expect(screen.getByText(copy.states.cleared.heading)).toBeInTheDocument();
    expect(screen.queryByText(copy.states.restored.heading)).not.toBeInTheDocument();

    holder.read = openRead([caseRow({ id: 'lrv_05', status: 'cleared' })]);
    await renderPage({ status: 'cleared', case: 'lrv_05', decided: 'restored' });
    expect(screen.getByText(copy.states.restored.heading)).toBeInTheDocument();
    expect(screen.getByText(copy.states.restored.body)).toBeInTheDocument();
  });

  it('states an empty open queue with the date it was read', async () => {
    holder.read = openRead([]);
    await renderPage();

    expect(screen.getByText(copy.empty)).toBeInTheDocument();
    expect(screen.getByText(/No case is held for review\./)).toBeInTheDocument();
  });

  it('says which state is empty when the filter finds nothing', async () => {
    holder.read = openRead([]);
    await renderPage({ status: 'withheld' });

    expect(screen.getByText(copy.emptyFilteredTitle)).toBeInTheDocument();
    expect(screen.getByText(copy.emptyFiltered)).toBeInTheDocument();
  });

  it('publishes the delay when no legal reviewer is available', async () => {
    const read = openRead();
    holder.read = { ...read, queue: { ...read.queue, reviewerAvailable: false } };
    await renderPage();

    expect(screen.getByText(copy.reviewerUnavailableHeading)).toBeInTheDocument();
    expect(screen.getByText(copy.reviewerUnavailableBody)).toBeInTheDocument();
  });

  it('renders the error state with a retry and no stale case', async () => {
    holder.read = {
      ok: false,
      code: 'SERVICE_DEGRADED',
      cause: 'LEGAL_QUEUE_UNAVAILABLE',
      message: 'The legal queue could not be read.',
      fields: {},
    } satisfies LegalReadStub;
    await renderPage();

    expect(screen.getByText(copy.readErrorHeading)).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: copy.retry })[0]).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: copy.textPanelHeading })).not.toBeInTheDocument();
    expect(screen.getByText(copy.personalDataNotice)).toBeInTheDocument();
  });

  it('tells a role without legal review what the role would require', async () => {
    holder.access = {
      kind: 'ready',
      staff: { id: 'stf_MOD1', role: 'moderator', fullName: 'M. Ojo' },
    };
    await renderPage();

    expect(screen.getByText(copy.noPermission)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: copy.textPanelHeading })).not.toBeInTheDocument();
  });

  it('keeps the status filter and the cursor in the links it renders', async () => {
    const read = openRead([caseRow({ id: 'lrv_06', status: 'withheld' })]);
    holder.read = { ...read, queue: { ...read.queue, nextCursor: 'cur_01' } };
    await renderPage({ status: 'withheld' });

    const next = screen.getByRole('link', { name: copy.next });
    expect(next).toHaveAttribute('href', '/admin/legal?status=withheld&cursor=cur_01');
    expect(screen.getByRole('link', { name: copy.filters.open })).toHaveAttribute(
      'href',
      '/admin/legal?status=open',
    );
  });

  it('selects the case the address named', async () => {
    holder.read = openRead([
      caseRow(),
      caseRow({ id: 'lrv_07', heldText: 'A second held comment with its own text.' }),
    ]);
    await renderPage({ case: 'lrv_07' });

    const held = screen.getByRole('region', { name: copy.textPanelHeading });
    expect(within(held).getByText('A second held comment with its own text.')).toBeInTheDocument();
  });
});
