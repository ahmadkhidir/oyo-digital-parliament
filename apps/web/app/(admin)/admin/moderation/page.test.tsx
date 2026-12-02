/**
 * The Moderation Log's declared states (`screens/17-moderation-log.md`, `C-049`, `C-051`, `C-052`).
 *
 * The page is rendered against a stubbed session, read and action: the suite proves the states the
 * screen names — open cases with the rule beside the text, a removal that cited no rule, a case without
 * an appeal, a reassigned case, reversed and upheld history, empty, error and the role gate — rather
 * than re-testing the domain reads.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { catalogues } from '../../../../messages';
import type { ModerationCaseRow, ModerationQueueRead } from '@odp/domain';

type ModerationReadStub =
  | {
      readonly ok: true;
      readonly cases: ModerationQueueRead;
      readonly appeals: {
        readonly ok: true;
        readonly appeals: readonly {
          readonly id: string;
          readonly commentId: string;
          readonly reason: string;
          readonly status: 'open' | 'upheld' | 'reversed' | 'reassigned';
          readonly assignedReviewerId: string | null;
          readonly createdAt: string;
          readonly decideBy: string;
          readonly moderationAction: {
            readonly ruleCode: string | null;
            readonly occurredAt: string;
          } | null;
        }[];
        readonly overdueCount: number;
        readonly nextCursor: string | null;
      } | null;
      readonly asAt: string;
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
    staff: { id: 'stf_REV1', role: 'external_reviewer', fullName: 'A. Adeyemi' },
  },
  queries: [] as { readonly state?: string; readonly case?: string }[],
  read: null as unknown,
}));

vi.mock('../../../../lib/i18n/locale', () => ({ resolveLocale: async () => 'en-NG' }));
vi.mock('../../../../lib/staff-session/session', () => ({
  readStaffAccess: async () => holder.access,
}));
vi.mock('./actions', () => ({
  decideAppealAction: async () => ({ status: 'idle', values: {} }),
}));
vi.mock('./_lib/runtime', () => ({
  getModerationRuntime: async () => ({}),
  asAtNow: () => '2026-11-19T09:00:00Z',
  readModerationLogPage: async (
    _runtime: unknown,
    _caller: unknown,
    query: { readonly state?: string; readonly case?: string },
  ) => {
    holder.queries.push(query);
    return holder.read;
  },
}));

import ModerationLogPage from './page';

const messages = catalogues['en-NG'];
const copy = messages.staff.moderation;

/** The cited rule's text, named once for the fixture and its assertions. */
const ruleText =
  'Do not publish an allegation of wrongdoing against a named person without evidence.';

/** One removal, with the fields the screen reads. */
function caseRow(overrides: Partial<ModerationCaseRow> = {}): ModerationCaseRow {
  return {
    moderationActionId: 'mda_01',
    commentId: 'cmt_01',
    commentBody:
      'The tender was never advertised in this ward, so how did the contractor get chosen?',
    routingFlag: 'ordinary',
    action: 'remove',
    rule: {
      id: 'rul_01',
      code: 'R-02',
      title: 'Unverified allegations against named people',
      text: ruleText,
    },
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

/** The default read: one open case with a cited rule and an appeal. */
function openRead(): Extract<ModerationReadStub, { ok: true }> {
  return {
    ok: true,
    cases: {
      ok: true,
      openCount: 1,
      pastFiveDaysCount: 0,
      cases: [caseRow()],
      nextCursor: null,
    },
    appeals: {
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
    },
    asAt: '2026-11-19T09:00:00Z',
  };
}

/** Renders the page with the query the reader arrived on. */
async function renderPage(
  params: Readonly<Record<string, string | string[] | undefined>> = {},
): Promise<void> {
  render(await ModerationLogPage({ searchParams: Promise.resolve(params) }));
}

beforeEach(() => {
  holder.queries = [];
  holder.access = {
    kind: 'ready',
    staff: { id: 'stf_REV1', role: 'external_reviewer', fullName: 'A. Adeyemi' },
  };
  holder.read = openRead();
});

describe('ModerationLogPage', () => {
  it('puts the cited rule beside the removed text and names the staff moderator', async () => {
    await renderPage();

    expect(screen.getByRole('heading', { name: copy.heading, level: 1 })).toBeInTheDocument();
    expect(screen.getByText(copy.personalDataNotice)).toBeInTheDocument();
    expect(screen.getByText('1 open')).toBeInTheDocument();

    // The screen's declared focus: both panels lead the selected case.
    const removed = screen.getByRole('region', { name: copy.textPanelHeading });
    const cited = screen.getByRole('region', { name: copy.rulePanelHeading });
    expect(within(removed).getByText(caseRow().commentBody)).toBeInTheDocument();
    expect(within(cited).getByText('R-02')).toBeInTheDocument();
    expect(within(cited).getByText(ruleText)).toBeInTheDocument();

    expect(screen.getByText(copy.moderatorLabel)).toBeInTheDocument();
    expect(screen.getByText('M. Ojo')).toBeInTheDocument();
    expect(screen.getByText(copy.appealReasonLabel)).toBeInTheDocument();
    expect(
      screen.getByText('The comment criticises a procurement decision and names no person.'),
    ).toBeInTheDocument();

    expect(screen.getByRole('button', { name: copy.uphold })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: copy.reverse })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: copy.reassign })).toBeInTheDocument();
    expect(screen.getByText(copy.deadlineLabel)).toBeInTheDocument();
  });

  it('marks a removal that cited no rule as invalid and restored automatically', async () => {
    const read = openRead();
    holder.read = {
      ...read,
      cases: { ...read.cases, cases: [caseRow({ rule: null })] },
    };
    await renderPage();

    expect(screen.getByText(copy.noRuleHeading)).toBeInTheDocument();
    expect(screen.getByText(copy.noRuleBody)).toBeInTheDocument();
    expect(screen.getAllByText(copy.noRuleCode).length).toBeGreaterThan(0);
    expect(screen.queryByText(ruleText)).not.toBeInTheDocument();
  });

  it('shows a case without an appeal and keeps its decision controls closed', async () => {
    const read = openRead();
    holder.read = {
      ...read,
      cases: { ...read.cases, cases: [caseRow({ appeal: null })] },
    };
    await renderPage();

    expect(screen.getByText(copy.noAppealHeading)).toBeInTheDocument();
    expect(screen.getByText(copy.noAppealBody)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: copy.uphold })).not.toBeInTheDocument();
  });

  it('publishes the five-day delay on a case past it', async () => {
    const read = openRead();
    holder.read = {
      ...read,
      asAt: '2026-11-25T09:00:00Z',
      cases: { ...read.cases, cases: [caseRow({ occurredAt: '2026-11-18T11:00:00Z' })] },
    };
    await renderPage();

    expect(screen.getAllByText('2 days past the five-day window').length).toBeGreaterThan(0);
  });

  it('puts a reassigned case in the second reviewer’s queue without its controls', async () => {
    const read = openRead();
    holder.read = {
      ...read,
      cases: {
        ...read.cases,
        cases: [caseRow({ assignedReviewerId: 'stf_REV2' })],
      },
    };
    await renderPage();

    expect(screen.getByText(copy.reassignedHeading)).toBeInTheDocument();
    expect(screen.getAllByText(copy.reassignedBody).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: copy.uphold })).not.toBeInTheDocument();
  });

  it('shows a reassigned case as open in its own reviewer’s queue', async () => {
    const read = openRead();
    holder.read = {
      ...read,
      cases: {
        ...read.cases,
        cases: [caseRow({ assignedReviewerId: 'stf_REV1' })],
      },
    };
    await renderPage();

    expect(screen.getByText(copy.reassignedToYou)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: copy.uphold })).toBeInTheDocument();
  });

  it('renders the reversed and upheld states from the history view', async () => {
    const read = openRead();
    holder.read = {
      ...read,
      cases: {
        ...read.cases,
        openCount: 0,
        cases: [caseRow({ moderationActionId: 'mda_02', reviewStatus: 'reversed' })],
      },
    };

    await renderPage({ state: 'all' });
    expect(holder.queries.at(-1)?.state).toBe('all');
    expect(screen.getByText(copy.reversedHeading)).toBeInTheDocument();
    expect(screen.getByText(copy.reversedBody)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: copy.uphold })).not.toBeInTheDocument();

    holder.read = {
      ...read,
      cases: {
        ...read.cases,
        openCount: 0,
        cases: [caseRow({ moderationActionId: 'mda_03', reviewStatus: 'upheld' })],
      },
    };
    await renderPage({ state: 'all' });
    expect(screen.getByText(copy.upheldHeading)).toBeInTheDocument();
    expect(screen.getByText(copy.upheldBody)).toBeInTheDocument();
  });

  it('names the outcome a decision returned with', async () => {
    await renderPage({ decided: 'reversed' });
    expect(screen.getByText(copy.decidedReversed)).toBeInTheDocument();

    await renderPage({ decided: 'invalid' });
    expect(screen.getByText(copy.invalidRestored)).toBeInTheDocument();
  });

  it('states an empty log with the dates it covers', async () => {
    const read = openRead();
    holder.read = {
      ...read,
      cases: { ...read.cases, openCount: 0, cases: [] },
      appeals: { ...read.appeals!, appeals: [], overdueCount: 0 },
    };
    await renderPage();

    expect(screen.getByText(copy.empty)).toBeInTheDocument();
    expect(screen.getByText(/No removal is recorded in the period\./)).toBeInTheDocument();
  });

  it('renders the error state with a retry and no stale case', async () => {
    holder.read = {
      ok: false,
      code: 'SERVICE_DEGRADED',
      cause: 'MODERATION_QUEUE_UNAVAILABLE',
      message: 'The moderation log could not be read.',
      fields: {},
    } satisfies ModerationReadStub;
    await renderPage();

    expect(screen.getByText(copy.readErrorHeading)).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: copy.retry })[0]).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: copy.textPanelHeading })).not.toBeInTheDocument();
    expect(screen.getByText(copy.personalDataNotice)).toBeInTheDocument();
  });

  it('tells a role without the log what the role would require', async () => {
    holder.access = {
      kind: 'ready',
      staff: { id: 'stf_RSP1', role: 'response_staff', fullName: 'B. Bello' },
    };
    await renderPage();

    expect(screen.getByText(copy.noPermission)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: copy.textPanelHeading })).not.toBeInTheDocument();
  });

  it('gives a moderator their own removal log read-only', async () => {
    holder.access = {
      kind: 'ready',
      staff: { id: 'stf_MOD1', role: 'moderator', fullName: 'M. Ojo' },
    };
    await renderPage();

    expect(screen.getByText(copy.moderatorReadOnly)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: copy.uphold })).not.toBeInTheDocument();
    // The appeal queue is the external reviewer's; a moderator's read carries no appeal timing.
    expect(holder.queries.at(-1)).toBeDefined();
  });

  it('selects the case the address named', async () => {
    const read = openRead();
    holder.read = {
      ...read,
      cases: {
        ...read.cases,
        cases: [
          caseRow(),
          caseRow({
            moderationActionId: 'mda_02',
            commentBody: 'A second removal with its own text.',
          }),
        ],
      },
    };
    await renderPage({ case: 'mda_02' });

    expect(holder.queries.at(-1)?.case).toBe('mda_02');
    const removed = screen.getByRole('region', { name: copy.textPanelHeading });
    expect(within(removed).getByText('A second removal with its own text.')).toBeInTheDocument();
  });
});
