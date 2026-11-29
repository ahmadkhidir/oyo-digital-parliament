/**
 * The Decision Composer's declared states (`screens/16-decision-composer.md`, `C-041`, `C-043`,
 * `C-044`).
 *
 * The page is rendered against a stubbed session and record: the suite proves the states the screen
 * names — first answer, revision, a colleague's reservation, the caller's own reservation with its
 * restored draft, and the three records that never reach the form — rather than re-testing the domain
 * use cases.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { catalogues } from '../../../../../../messages';
import type { Commitment, Decision, DecisionDraft, Submission } from '@odp/domain';

const submission: Submission = {
  id: 'sub_01',
  reference: 'ODP-004821',
  authorId: 'mbr_01',
  wardId: 'wrd_01',
  wardStatus: 'resolved',
  type: 'proposal',
  body: 'The borehole on Oke Are has been dry since March.',
  pillar: 'infrastructure',
  locationText: 'Oke Are, Ibadan North',
  locationScope: 'in_state',
  costBand: '5m_to_20m',
  responsibleAuthority: 'Ibadan North Local Government',
  status: 'awaiting_decision',
  containsNamedEntity: false,
  source: 'web',
  submittedAt: '2026-11-18T09:40:00Z',
};

const decision: Decision = {
  id: 'dec_01',
  submissionId: 'sub_01',
  version: 1,
  type: 'commit',
  reason: 'The borehole is on the 2027 water programme.',
  signatoryId: 'stf_02',
  publishedAt: '2026-11-20T10:00:00Z',
};

const commitment: Commitment = {
  id: 'com_01',
  decisionId: 'dec_01',
  submissionId: 'sub_01',
  wardId: 'wrd_01',
  owner: 'Director, Water Resources, Ibadan North',
  costBand: '5m_to_20m',
  targetDate: '2027-06-30',
  status: 'committed',
  withdrawnByAuthor: false,
  pillar: 'infrastructure',
  updatedAt: '2026-11-20T10:00:00Z',
};

const draft: DecisionDraft = {
  id: 'ddr_01',
  submissionId: 'sub_01',
  staffId: 'stf_01',
  type: 'decline',
  reason: 'The appropriation is not in this year’s budget.',
  reservedUntil: '2026-11-26T10:00:00Z',
  createdAt: '2026-11-25T10:00:00Z',
  updatedAt: '2026-11-25T10:00:00Z',
};

const holder = vi.hoisted(() => ({
  access: {
    kind: 'ready' as const,
    staff: {
      id: 'stf_01',
      role: 'response_staff' as string,
      fullName: 'A. Adeyemi',
    },
  },
  submission: null as Submission | null,
  decision: null as Decision | null,
  commitment: null as Commitment | null,
  liveDraft: null as DecisionDraft | null,
  holder: null as {
    draftId: string;
    staffId: string;
    staffDisplayName: string;
    reservedUntil: string;
  } | null,
}));

vi.mock('../../../../../../lib/i18n/locale', () => ({ resolveLocale: async () => 'en-NG' }));
vi.mock('../../../../../../lib/staff-session/session', () => ({
  readStaffAccess: async () => holder.access,
}));
vi.mock('../../_lib/runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../_lib/runtime')>();
  return {
    ...actual,
    asAtNow: () => '2026-11-25T10:00:00Z',
    getDecisionRuntime: async () => ({
      submissions: { findByReference: async () => holder.submission },
      decisions: {
        findLive: async () => holder.decision,
        findForSubmission: async () => holder.commitment,
        findLiveForSubmission: async () => holder.holder,
        findLiveForStaff: async () => holder.liveDraft,
      },
      backing: { tally: async () => ({ backingCount: 55, checkedBackingCount: 22 }) },
      wards: { getById: async () => ({ id: 'wrd_01', name: 'Ward IV, Agbowo' }) },
    }),
  };
});
vi.mock('./actions', () => ({
  publishDecisionAction: async () => ({ status: 'idle', values: {} }),
  reviseDecisionAction: async () => ({ status: 'idle', values: {} }),
  releaseReservationAction: async () => {},
}));

import DecisionComposerPage from './page';

const copy = catalogues['en-NG'].staff.composer;

/** Renders the page for the composed reference. */
async function renderPage(
  params: Readonly<Record<string, string | string[] | undefined>> = {},
): Promise<void> {
  render(
    await DecisionComposerPage({
      params: Promise.resolve({ reference: 'ODP-004821' }),
      searchParams: Promise.resolve(params),
    }),
  );
}

beforeEach(() => {
  holder.access = {
    kind: 'ready',
    staff: { id: 'stf_01', role: 'response_staff', fullName: 'A. Adeyemi' },
  };
  holder.submission = submission;
  holder.decision = null;
  holder.commitment = null;
  holder.liveDraft = null;
  holder.holder = null;
});

describe('DecisionComposerPage', () => {
  it('renders the first answer with the commit fields and the signatory', async () => {
    await renderPage();

    expect(
      screen.getByRole('heading', { name: 'Record a decision on ODP-004821', level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getByText('Signing as A. Adeyemi')).toBeInTheDocument();
    expect(screen.getByText(submission.body)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Commit/ })).toBeChecked();
    expect(screen.getByLabelText(copy.owner.label)).toBeInTheDocument();
    expect(screen.queryByText(copy.conflictHeading)).not.toBeInTheDocument();
  });

  it('renders decline and refer modes with their own fields', async () => {
    const { rerender } = render(
      await DecisionComposerPage({
        params: Promise.resolve({ reference: 'ODP-004821' }),
        searchParams: Promise.resolve({}),
      }),
    );

    const decline = screen.getByRole('radio', { name: /Decline/ });
    decline.click();
    expect(screen.queryByLabelText(copy.owner.label)).not.toBeInTheDocument();
    expect(screen.getByLabelText(copy.reason.label)).toBeInTheDocument();

    const refer = screen.getByRole('radio', { name: /Refer/ });
    refer.click();
    expect(screen.getByLabelText(copy.authority.label)).toBeInTheDocument();
    expect(screen.queryByLabelText(copy.owner.label)).not.toBeInTheDocument();
    rerender(await DecisionComposerPage({
      params: Promise.resolve({ reference: 'ODP-004821' }),
      searchParams: Promise.resolve({}),
    }));
  });

  it('states a live decision and prefills the revision', async () => {
    holder.decision = decision;
    holder.commitment = commitment;
    await renderPage();

    expect(screen.getByText(copy.conflictHeading)).toBeInTheDocument();
    expect(screen.getByText(/Version 1 was published on/)).toBeInTheDocument();
    expect(screen.getByLabelText(copy.reason.label)).toHaveValue(decision.reason);
    expect(screen.getByLabelText(copy.owner.label)).toHaveValue(commitment.owner);
    expect(screen.queryByRole('button', { name: copy.saveDraft })).not.toBeInTheDocument();
  });

  it("names a colleague's reservation and offers no publish action", async () => {
    holder.holder = {
      draftId: 'ddr_02',
      staffId: 'stf_02',
      staffDisplayName: 'A. Balogun',
      reservedUntil: '2026-11-26T10:00:00Z',
    };
    await renderPage();

    expect(screen.getByText(/A\. Balogun holds a draft/)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: copy.publish }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText(copy.reason.label)).not.toBeInTheDocument();
  });

  it('restores the caller’s own draft and offers its release', async () => {
    holder.liveDraft = draft;
    holder.holder = {
      draftId: draft.id,
      staffId: 'stf_01',
      staffDisplayName: 'A. Adeyemi',
      reservedUntil: draft.reservedUntil,
    };
    await renderPage();

    expect(screen.getByText(/You hold this case until/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: copy.release })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Decline/ })).toBeChecked();
    expect(screen.getByLabelText(copy.reason.label)).toHaveValue(draft.reason);
  });

  it('stops a withheld submission before the form', async () => {
    holder.submission = { ...submission, status: 'withheld' };
    await renderPage();

    expect(screen.getByText(copy.withheldHeading)).toBeInTheDocument();
    expect(screen.getByText(copy.withheldBody)).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /Commit/ })).not.toBeInTheDocument();
  });

  it('tells a role without the composer what it would require', async () => {
    holder.access = {
      kind: 'ready',
      staff: { id: 'stf_03', role: 'operator', fullName: 'O. Bello' },
    };
    await renderPage();

    expect(screen.getByText(copy.noPermission)).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /Commit/ })).not.toBeInTheDocument();
  });
});
