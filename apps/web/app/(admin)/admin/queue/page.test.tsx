/**
 * The Decision Queue's declared states (`screens/15-decision-queue.md`, `C-040`).
 *
 * The page is rendered against a stubbed session and read: the suite proves the states the screen
 * names — populated, overdue present, empty, filtered empty, error, no permission and a colleague's
 * reservation — rather than re-testing the domain read.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { catalogues } from '../../../../messages';

type QueueReadStub =
  | {
      readonly ok: true;
      readonly answerRate: {
        readonly value: number;
        readonly period: string;
        readonly answeredWithin21Days: number;
        readonly eligible: number;
      };
      readonly dueTodayCount: number;
      readonly overdueCount: number;
      readonly rows: readonly {
        readonly submissionId: string;
        readonly reference: string;
        readonly ward?: { readonly id: string; readonly name: string };
        readonly submittedAt: string;
        readonly decisionDueAt: string;
        readonly daysRemaining: number;
        readonly daysOverdue: number | null;
        readonly status: 'awaiting_decision' | 'decided';
        readonly backingCount: number;
        readonly checkedBackingCount: number;
        readonly decisionDraft: {
          readonly draftId: string;
          readonly staffId: string;
          readonly staffDisplayName: string;
          readonly reservedUntil: string;
        } | null;
      }[];
      readonly nextCursor: string | null;
    }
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
    staff: { id: 'stf_01', role: 'response_staff', fullName: 'A. Adeyemi' },
  },
  read: {
    ok: true,
    answerRate: {
      value: 0.86,
      period: '2026-10-01/2026-11-25',
      answeredWithin21Days: 258,
      eligible: 300,
    },
    dueTodayCount: 6,
    overdueCount: 1,
    rows: [
      {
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
      },
    ],
    nextCursor: null,
  } as QueueReadStub,
  asAt: '2026-11-25T10:00:00Z',
}));

vi.mock('../../../../lib/i18n/locale', () => ({ resolveLocale: async () => 'en-NG' }));
vi.mock('../../../../lib/staff-session/session', () => ({
  readStaffAccess: async () => holder.access,
}));
vi.mock('./_lib/runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./_lib/runtime')>();
  return {
    ...actual,
    getDecisionRuntime: async () => ({
      wards: {
        listForMatching: async () => [
          { id: 'wrd_01', name: 'Ward IV, Agbowo', localGovernmentArea: 'Ibadan North' },
        ],
      },
    }),
    readQueuePage: async () => holder.read,
    asAtNow: () => holder.asAt,
  };
});

import DecisionQueuePage from './page';

const copy = catalogues['en-NG'].staff.queue;

/** Renders the page with the query the reader arrived on. */
async function renderPage(
  params: Readonly<Record<string, string | string[] | undefined>> = {},
): Promise<void> {
  render(await DecisionQueuePage({ searchParams: Promise.resolve(params) }));
}

beforeEach(() => {
  holder.access = {
    kind: 'ready',
    staff: { id: 'stf_01', role: 'response_staff', fullName: 'A. Adeyemi' },
  };
  holder.read = {
    ok: true,
    answerRate: {
      value: 0.86,
      period: '2026-10-01/2026-11-25',
      answeredWithin21Days: 258,
      eligible: 300,
    },
    dueTodayCount: 6,
    overdueCount: 1,
    rows: [
      {
        submissionId: 'sub_01',
        reference: 'ODP-004821',
        ward: { id: 'wrd_01', name: 'Ward IV, Agbowo' },
        submittedAt: '2026-11-18T09:40:00Z',
        decisionDueAt: '2026-12-09T09:40:00Z',
        daysRemaining: 14,
        daysOverdue: null,
        status: 'awaiting_decision',
        backingCount: 55,
        checkedBackingCount: 22,
        decisionDraft: null,
      },
    ],
    nextCursor: null,
  };
});

describe('DecisionQueuePage', () => {
  it('renders the counts, the as-at time and the queue row', async () => {
    await renderPage();

    expect(screen.getByRole('heading', { name: copy.heading, level: 1 })).toBeInTheDocument();
    expect(screen.getByText(/As at 25 Nov 2026/)).toBeInTheDocument();
    expect(screen.getByText('86%')).toBeInTheDocument();
    expect(screen.getByText('6 due today')).toBeInTheDocument();
    expect(screen.getByText('1 overdue')).toBeInTheDocument();
    expect(screen.getByText(copy.overdueNotice)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'ODP-004821' })).toHaveAttribute(
      'href',
      '/admin/queue/ODP-004821/decide',
    );
  });

  it('names a colleague’s reservation and its release time', async () => {
    holder.read = {
      ...(holder.read as Extract<QueueReadStub, { ok: true }>),
      rows: [
        {
          ...(holder.read as Extract<QueueReadStub, { ok: true }>).rows[0]!,
          decisionDraft: {
            draftId: 'ddr_01',
            staffId: 'stf_02',
            staffDisplayName: 'A. Balogun',
            reservedUntil: '2026-11-25T14:00:00Z',
          },
        },
      ],
    };
    await renderPage();

    expect(screen.getByText(/Draft held by A. Balogun until/)).toBeInTheDocument();
  });

  it('states the empty queue with its as-at time', async () => {
    holder.read = {
      ok: true,
      answerRate: {
        value: 0,
        period: '2026-10-01/2026-11-25',
        answeredWithin21Days: 0,
        eligible: 0,
      },
      dueTodayCount: 0,
      overdueCount: 0,
      rows: [],
      nextCursor: null,
    };
    await renderPage();

    expect(screen.getByText(/The queue is clear as at/)).toBeInTheDocument();
  });

  it('names the filter that matched nothing and offers the clear action', async () => {
    holder.read = {
      ok: true,
      answerRate: {
        value: 0,
        period: '2026-10-01/2026-11-25',
        answeredWithin21Days: 0,
        eligible: 0,
      },
      dueTodayCount: 0,
      overdueCount: 0,
      rows: [],
      nextCursor: null,
    };
    await renderPage({ area: 'ward:wrd_01' });

    expect(screen.getByText(/No submission matches Ward IV, Agbowo/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: copy.clearFilter })).toHaveAttribute(
      'href',
      '/admin/queue',
    );
  });

  it('renders the error state with a retry and no stale queue', async () => {
    holder.read = {
      ok: false,
      code: 'SERVICE_DEGRADED',
      cause: 'DECISION_QUEUE_UNAVAILABLE',
      message: 'The queue could not be read.',
      fields: {},
    };
    await renderPage();

    expect(screen.getByText(copy.errorHeading)).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: copy.retry })[0]).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'ODP-004821' })).not.toBeInTheDocument();
  });

  it('tells a role without the queue what the role would require', async () => {
    holder.access = {
      kind: 'ready',
      staff: { id: 'stf_03', role: 'moderator', fullName: 'M. Ojo' },
    };
    await renderPage();

    expect(screen.getByText(copy.noPermission)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'ODP-004821' })).not.toBeInTheDocument();
  });

  it('names the reference a publication returned with', async () => {
    await renderPage({ published: 'ODP-004821' });

    expect(screen.getByText('The decision on ODP-004821 is published.')).toBeInTheDocument();
  });
});
