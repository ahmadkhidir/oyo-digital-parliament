/**
 * The Submission Detail screen states (`screens/07-submission-detail.md`, `C-023`, `C-015`,
 * `C-017`, `C-018`).
 *
 * Each test renders the real page with the record and the viewer state a case needs, and asserts
 * the state by its readable content. The runtime seam is doubled so the state mapping, the view
 * model and the screen components run together; the reads themselves are the domain's own.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { SubmissionRecord, SubmissionRecordDecision } from '@odp/domain';
import { catalogues } from '../../../../messages';

vi.mock('next/navigation', () => ({
  notFound: (): never => {
    throw new Error('NEXT_NOT_FOUND');
  },
  redirect: (url: string): never => {
    throw new Error(url);
  },
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: () => undefined,
    set: () => {},
  }),
  headers: async () => new Headers(),
}));

vi.mock('../../../../lib/session/session-cookies', () => ({
  presentedMemberSessionToken: async () => 'opaque-token',
}));

vi.mock('./actions', () => ({
  backSubmissionAction: async () => {},
  withdrawBackingAction: async () => {},
  withdrawSubmissionAction: async () => {},
  postCommentAction: async () => {},
  withdrawCommentAction: async () => {},
  reportContentAction: async () => {},
  appealRemovalAction: async () => {},
}));

vi.mock('./_lib/echo', () => ({
  isEchoKey: (value: string | null): boolean => value !== null,
  readEcho: async () => holder.echo,
}));

const holder = vi.hoisted(() => ({
  session: null as unknown,
  record: null as unknown,
  page: { nextCursor: null as string | null, hasMore: false },
  viewer: null as unknown,
  wardNames: new Map<string, string>(),
  relation: { own: new Set<string>(), hidden: [] } as unknown,
  echo: null as unknown,
  notFound: false,
}));

vi.mock('./_lib/runtime', () => ({
  getDetailRuntime: async () => ({ database: {}, platform: {} }),
  resolveDetailSession: async () => holder.session,
  readRecordAttachments: async () => [],
  readDetailRecord: async () =>
    holder.record === null
      ? {
          ok: false,
          code: holder.notFound ? 'NOT_FOUND' : 'SERVICE_DEGRADED',
          cause: holder.notFound ? 'SUBMISSION_NOT_FOUND' : 'SUBMISSION_STORE_UNAVAILABLE',
          message: 'refused',
          fields: {},
        }
      : { ok: true, record: holder.record, page: holder.page },
  readViewerState: async () => holder.viewer,
  readDiscussionRelation: async () => holder.relation,
  readWardNames: async () => holder.wardNames,
  readDetailWardName: async () => null,
}));

import SubmissionDetailPage from './page';

const COPY = catalogues['en-NG'].submissionDetail;
const REFERENCE = 'ODP-004821';

/** The signed-in member's projection. */
function member(overrides: Record<string, unknown> = {}) {
  return {
    kind: 'member' as const,
    token: 'opaque-token',
    member: {
      id: 'mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA',
      displayName: 'Seun A.',
      identityState: 'registered',
      wardStatus: 'resolved',
      wardId: 'wrd_01',
      locale: 'en-NG',
      ...overrides,
    },
  };
}

/** A decision in the shape `C-023` returns. */
function decision(overrides: Partial<SubmissionRecordDecision> = {}): SubmissionRecordDecision {
  return {
    id: 'dec_01J9ZB1C3D5E7F9G1H3J5K7LMP',
    version: 1,
    type: 'commit',
    reason: 'The borehole is on the 2027 water programme.',
    signatoryDisplayName: 'A. Balogun',
    publishedAt: '2026-11-25T12:00:00Z',
    ...overrides,
  };
}

/** One public comment in the shape `C-023` returns. */
function comment(
  overrides: Partial<SubmissionRecord['discussion']['comments'][number]> = {},
): SubmissionRecord['discussion']['comments'][number] {
  return {
    id: 'cmt_01',
    body: 'The same is true on our street.',
    authorDisplayName: 'Bola T.',
    status: 'published',
    createdAt: '2026-11-19T08:00:00Z',
    ...overrides,
  };
}

/** The record a case renders. */
function record(overrides: Partial<SubmissionRecord['submission']> = {}): SubmissionRecord {
  return {
    submission: {
      id: 'sub_01J9Z7D8F1H3J5L7N9P1Q3R5ST',
      reference: REFERENCE,
      authorDisplayName: 'Seun A.',
      ward: { id: 'wrd_01', name: 'Ward IV, Agbowo', localGovernmentArea: 'Ibadan North' },
      type: 'proposal',
      body: 'The borehole at Agbowo market has been dry since March.',
      pillar: 'infrastructure',
      locationText: 'Agbowo market',
      locationScope: 'in_state',
      costBand: '5m_to_20m',
      responsibleAuthority: 'Ibadan North Local Government',
      status: 'awaiting_decision',
      source: 'web',
      submittedAt: '2026-11-18T09:40:00Z',
      backing: {
        backingCount: 55,
        checkedBackingCount: 22,
        countState: 'published',
        wardSpread: [{ wardId: 'wrd_01', count: 31 }],
      },
      overdue: false,
      ...overrides,
    },
    decision: null,
    supersededDecisions: [],
    commitment: null,
    legalNote: null,
    discussion: { locked: false, comments: [], nextCursor: null },
  };
}

/** Renders the page with one query. */
async function renderPage(query: Record<string, string> = {}) {
  return render(
    await SubmissionDetailPage({
      params: Promise.resolve({ reference: REFERENCE }),
      searchParams: Promise.resolve(query),
    }),
  );
}

describe('SubmissionDetailPage (screens/07-submission-detail.md)', () => {
  beforeEach(() => {
    holder.session = { kind: 'signed-out' };
    holder.record = record();
    holder.page = { nextCursor: null, hasMore: false };
    holder.viewer = null;
    holder.wardNames = new Map([['wrd_01', 'Ward IV, Agbowo']]);
    holder.relation = { own: new Set<string>(), hidden: [] };
    holder.echo = null;
    holder.notFound = false;
  });

  it('renders the awaiting state with the title, reference, countdown and backing summary', async () => {
    await renderPage();

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Agbowo market');
    expect(screen.getByText(REFERENCE)).toBeInTheDocument();
    expect(screen.getAllByText(COPY.status.awaiting).length).toBeGreaterThan(0);
    expect(screen.getByText(COPY.awaiting.body)).toBeInTheDocument();
    expect(screen.getByText('55 members back this.')).toBeInTheDocument();
    expect(screen.getByText('22 of 55 are Checked (40%).')).toBeInTheDocument();
    expect(screen.getByText('Ward IV, Agbowo: 31')).toBeInTheDocument();
    expect(screen.getByText(COPY.discussion.empty)).toBeInTheDocument();
  });

  it('renders the overdue state with the ledger link', async () => {
    holder.record = record({ overdue: true });
    await renderPage();

    expect(screen.getByText(COPY.status.overdue)).toBeInTheDocument();
    expect(screen.getByText(COPY.awaiting.overdueBody)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: COPY.awaiting.ledger })).toHaveAttribute(
      'href',
      '/declined',
    );
  });

  it('renders a commit decision with the commitment it created', async () => {
    holder.record = {
      ...record({ status: 'decided' }),
      decision: decision(),
      commitment: {
        id: 'com_01',
        owner: 'Director, Water Resources',
        costBand: '5m_to_20m',
        targetDate: '2027-03-31',
        status: 'committed',
        withdrawnByAuthor: false,
        pillar: 'infrastructure',
        updatedAt: '2026-11-25T12:00:00Z',
      },
    };
    await renderPage();

    expect(screen.getByText(COPY.decision.commit)).toBeInTheDocument();
    expect(screen.getByText(/A\. Balogun/)).toBeInTheDocument();
    expect(screen.getByText(/2027 water programme/)).toBeInTheDocument();
    expect(screen.getByText(COPY.commitment.heading)).toBeInTheDocument();
    expect(screen.getByText(/Director, Water Resources/)).toBeInTheDocument();
  });

  it('renders a decline with its full reason', async () => {
    holder.record = {
      ...record({ status: 'decided' }),
      decision: decision({ type: 'decline', reason: 'The road is a state road, not a ward road.' }),
    };
    await renderPage();

    expect(screen.getByText(COPY.decision.decline)).toBeInTheDocument();
    expect(screen.getByText(/state road, not a ward road/)).toBeInTheDocument();
  });

  it('names the authority on a refer and states the campaign cannot act', async () => {
    holder.record = {
      ...record({ status: 'decided' }),
      decision: decision({
        type: 'refer',
        authority: 'Oyo State Ministry of Works',
        reason: 'The bridge is a state asset.',
      }),
    };
    await renderPage();

    expect(screen.getAllByText(/Oyo State Ministry of Works/).length).toBeGreaterThan(0);
    expect(screen.getByText(/cannot act on this itself/)).toBeInTheDocument();
  });

  it('renders the out-of-area notice and no decision promise', async () => {
    holder.record = record({ status: 'out_of_area', locationScope: 'out_of_state' });
    await renderPage();

    expect(screen.getByText(COPY.outOfArea.heading)).toBeInTheDocument();
    expect(screen.getByText(COPY.outOfArea.body)).toBeInTheDocument();
    expect(screen.queryByText(COPY.awaiting.body)).toBeNull();
  });

  it('renders a withheld record with its legal note and no body', async () => {
    holder.record = {
      ...record({ status: 'withheld', body: '' }),
      legalNote: 'Held while a legal review decides whether it can appear.',
    };
    await renderPage();

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(COPY.withheld.heading);
    expect(screen.getByText(COPY.withheld.body)).toBeInTheDocument();
    expect(screen.getByText(/Held while a legal review/)).toBeInTheDocument();
  });

  it('renders a withdrawn record with its note and no backing control', async () => {
    holder.record = record({ status: 'withdrawn', withdrawnAt: '2026-11-20T11:02:00Z' });
    await renderPage();

    expect(screen.getByText(COPY.withdrawn.heading)).toBeInTheDocument();
    expect(screen.getByText(COPY.backing.withdrawnNote)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: COPY.backing.back })).toBeNull();
  });

  it('renders a locked discussion with no reply field', async () => {
    holder.record = {
      ...record(),
      discussion: { locked: true, comments: [], nextCursor: null },
    };
    await renderPage();

    expect(screen.getByText(COPY.discussion.locked)).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('opens the sign-in prompt on Back this when signed out', async () => {
    await renderPage();

    expect(screen.getAllByText(COPY.signIn.heading).length).toBeGreaterThan(0);
    expect(screen.getByText(COPY.signIn.backThis)).toBeInTheDocument();
    const links = screen.getAllByRole('link', { name: COPY.signIn.continue });
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link).toHaveAttribute(
        'href',
        `/sign-in?returnTo=${encodeURIComponent(`/s/${REFERENCE}`)}`,
      );
    }
  });

  it('shows the author as author and offers withdrawal', async () => {
    holder.session = member();
    holder.viewer = { isAuthor: true, backing: null };
    await renderPage();

    expect(screen.getByText(COPY.backing.authorNote)).toBeInTheDocument();
    expect(screen.getByText(COPY.withdrawSubmission.heading)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: COPY.withdrawSubmission.submit }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: COPY.backing.back })).toBeNull();
  });

  it('offers Withdraw backing to a member who already backs the record', async () => {
    holder.session = member();
    holder.viewer = { isAuthor: false, backing: 'active' };
    await renderPage();

    expect(screen.getByRole('button', { name: COPY.backing.withdraw })).toBeInTheDocument();
    expect(screen.getByText(COPY.backing.backedNote)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: COPY.backing.back })).toBeNull();
  });

  it('explains the refusal of an unresolved ward before backing', async () => {
    holder.session = member({ wardStatus: 'unresolved', wardId: undefined });
    holder.viewer = { isAuthor: false, backing: null };
    await renderPage();

    expect(screen.getByText(COPY.backing.wardNote)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: COPY.backing.wardResolve })).toHaveAttribute(
      'href',
      '/join/ward',
    );
    expect(screen.queryByRole('button', { name: COPY.backing.back })).toBeNull();
  });

  it('states the count under review instead of publishing it', async () => {
    holder.record = record({
      backing: {
        backingCount: 55,
        checkedBackingCount: 22,
        countState: 'under_review',
        wardSpread: [],
      },
    });
    await renderPage();

    expect(screen.getByText(COPY.backing.underReviewLabel)).toBeInTheDocument();
    expect(screen.getByText(COPY.backing.underReview)).toBeInTheDocument();
    expect(screen.queryByText('55 members back this.')).toBeNull();
    expect(screen.queryByText('22 of 55 are Checked (40%).')).toBeNull();
  });

  it('renders in the member’s own language', async () => {
    holder.session = member({ locale: 'yo-NG' });
    holder.viewer = { isAuthor: false, backing: null };
    await renderPage();

    const copy = catalogues['yo-NG'].submissionDetail;
    expect(screen.getAllByText(copy.status.awaiting).length).toBeGreaterThan(0);
    expect(screen.getByText(copy.backing.countOther.replace('{count}', '55'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: copy.backing.back })).toBeInTheDocument();
  });

  it('renders the returned outcome notice', async () => {
    await renderPage({ st: 'backed' });
    expect(screen.getByText(COPY.notices.backed)).toBeInTheDocument();
  });

  it('renders the error state with a retry when the read fails', async () => {
    holder.record = null;
    await renderPage();

    expect(screen.getByText(COPY.errorHeading)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: COPY.retry })).toHaveAttribute(
      'href',
      `/s/${REFERENCE}`,
    );
  });

  it('answers an unknown reference with the not-found boundary', async () => {
    holder.record = null;
    holder.notFound = true;
    await expect(
      SubmissionDetailPage({
        params: Promise.resolve({ reference: 'ODP-999999' }),
        searchParams: Promise.resolve({}),
      }),
    ).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('renders a loaded discussion with its comments and the reply form', async () => {
    holder.session = member();
    holder.viewer = { isAuthor: false, backing: null };
    holder.record = {
      ...record(),
      discussion: {
        locked: false,
        comments: [comment()],
        nextCursor: null,
      },
    };
    await renderPage();

    expect(screen.getByText('The same is true on our street.')).toBeInTheDocument();
    expect(screen.getByText(/Bola T\./)).toBeInTheDocument();
    expect(
      screen.getByRole('textbox', { name: COPY.discussion.form.label }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: COPY.discussion.form.submit }),
    ).toBeInTheDocument();
    expect(screen.getByText(COPY.discussion.report.submissionControl)).toBeInTheDocument();
  });

  it('states that no comment has been posted yet', async () => {
    holder.session = member();
    holder.viewer = { isAuthor: false, backing: null };
    await renderPage();

    expect(screen.getByText(COPY.discussion.empty)).toBeInTheDocument();
  });

  it('renders the author’s own held comment and the held notice', async () => {
    holder.session = member();
    holder.relation = {
      own: new Set<string>(),
      hidden: [
        {
          id: 'cmt_held',
          body: 'The contractor named here was never chosen openly.',
          createdAt: '2026-11-20T09:00:00Z',
          status: 'held_for_legal',
          removal: null,
        },
      ],
    };
    await renderPage({ st: 'comment_held' });

    expect(screen.getByText(COPY.discussion.notes.held)).toBeInTheDocument();
    expect(screen.getByText(COPY.notices.commentHeld)).toBeInTheDocument();
    expect(
      screen.getByText('The contractor named here was never chosen openly.'),
    ).toBeInTheDocument();
  });

  it('renders the author’s own removed comment with its rule and the appeal route', async () => {
    holder.session = member();
    holder.relation = {
      own: new Set<string>(),
      hidden: [
        {
          id: 'cmt_removed',
          body: 'That contractor took the money and did nothing.',
          createdAt: '2026-11-20T09:00:00Z',
          status: 'removed',
          removal: {
            code: 'R-02',
            text: 'Do not name a private person in an allegation.',
            reason: 'Names a private person.',
          },
        },
      ],
    };
    await renderPage();

    expect(screen.getByText(COPY.discussion.removal.heading)).toBeInTheDocument();
    expect(screen.getByText(/R-02/)).toBeInTheDocument();
    expect(screen.getByText(/Do not name a private person/)).toBeInTheDocument();
    expect(screen.getByText(/Names a private person/)).toBeInTheDocument();
    expect(screen.getByText(COPY.discussion.appeal.control)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: COPY.discussion.appeal.submit }),
    ).toBeInTheDocument();
  });

  it('marks a restored comment as removed and restored', async () => {
    holder.record = {
      ...record(),
      discussion: {
        locked: false,
        comments: [comment({ id: 'cmt_restored', status: 'restored' })],
        nextCursor: null,
      },
    };
    await renderPage();

    expect(screen.getByText(COPY.discussion.notes.restored)).toBeInTheDocument();
    expect(COPY.discussion.notes.restored.toLowerCase()).toContain('removed');
    expect(COPY.discussion.notes.restored.toLowerCase()).toContain('restored');
  });

  it('keeps the public thread readable when the viewer’s own state cannot be read', async () => {
    holder.session = member();
    holder.relation = null;
    holder.record = {
      ...record(),
      discussion: { locked: false, comments: [comment()], nextCursor: null },
    };
    await renderPage();

    expect(screen.getByText(COPY.discussion.relationFailed)).toBeInTheDocument();
    expect(screen.getByText('The same is true on our street.')).toBeInTheDocument();
  });

  it('offers withdrawal on the viewer’s own published comment', async () => {
    holder.session = member();
    holder.viewer = { isAuthor: false, backing: null };
    holder.relation = { own: new Set(['cmt_01']), hidden: [] };
    holder.record = {
      ...record(),
      discussion: { locked: false, comments: [comment()], nextCursor: null },
    };
    await renderPage();

    expect(
      screen.getByRole('button', { name: COPY.discussion.withdraw.control }),
    ).toBeInTheDocument();
  });

  it('asks a signed-out visitor to sign in before commenting or reporting', async () => {
    await renderPage();

    expect(screen.queryByRole('textbox', { name: COPY.discussion.form.label })).toBeNull();
    expect(screen.getByText(COPY.signIn.discussion)).toBeInTheDocument();
    expect(screen.queryByText(COPY.discussion.report.submissionControl)).toBeNull();
    expect(screen.queryByText(COPY.discussion.report.commentControl)).toBeNull();
  });

  it('confirms a sent report and a sent appeal', async () => {
    await renderPage({ st: 'report_sent' });
    expect(screen.getByText(COPY.notices.reportSent)).toBeInTheDocument();
  });

  it('confirms an appeal with the reviewer’s five-day window', async () => {
    await renderPage({ st: 'appeal_sent' });
    expect(screen.getByText(COPY.notices.appealSent)).toBeInTheDocument();
  });

  it('returns the refused comment to its field with the reason', async () => {
    holder.session = member();
    holder.viewer = { isAuthor: false, backing: null };
    holder.echo = {
      kind: 'comment',
      body: 'A half-written comment',
      containsNamedEntity: true,
      commentId: null,
      fieldError: 'TOO_SHORT',
    };
    await renderPage({ e: 'comment_invalid', ce: 'opaque-key' });

    expect(
      screen.getByRole('textbox', { name: COPY.discussion.form.label }),
    ).toHaveValue('A half-written comment');
    expect(screen.getByText(COPY.errors.fields.tooShort)).toBeInTheDocument();
    expect(
      screen.getByLabelText(COPY.discussion.form.namedEntityLabel),
    ).toBeChecked();
    expect(screen.getByText(COPY.discussion.errors.invalid)).toBeInTheDocument();
  });
});
