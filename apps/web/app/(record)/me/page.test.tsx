/**
 * The My Record screen states (`screens/13-my-record.md`, `C-032` to `C-035`).
 *
 * Each test renders the real page with the session and record a state needs, and asserts the state
 * by its readable content — never by a class name. The member ports are in memory and the real
 * `readMyRecord` runs over them, so the page's projection and the state mapping are exercised
 * together.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { dataRequestDueAt, type IdentityPorts, type MemberRecord } from '@odp/domain';
import { catalogues } from '../../../messages';
import { formatRecordDate } from './_lib/dates';

/** The browser's locale cookie; one jar per test. */
const jar = new Map<string, string>();
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    set: (name: string, value: string) => {
      jar.set(name, value);
    },
  }),
}));

vi.mock('next/navigation', () => ({
  redirect: (url: string): never => {
    throw new Error(url);
  },
}));

/** The password-less sign-out control is not this page's subject. */
vi.mock('../../../lib/session/actions', () => ({ signOutAction: async () => {} }));
vi.mock('./actions', () => ({
  correctMyDetailsAction: async () => {},
  updateConsentAction: async () => {},
  createDataRequestAction: async () => {},
}));

const MEMBER: MemberRecord = {
  id: 'mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA',
  telephoneNumber: '+2348031234567',
  fullName: 'Oluwaseun Adeyemi',
  displayName: 'Seun A.',
  declaredAge: 24,
  wardStatus: 'unresolved',
  identityState: 'registered',
  verificationMethod: 'self_code',
  locale: 'en-NG',
  createdAt: '2026-11-18T09:16:00Z',
};

const NOW = '2026-11-21T07:00:00Z';

/** The state a test seeds. */
const holder = vi.hoisted(() => ({
  session: null as unknown,
  readFails: false,
  member: null as unknown,
  consents: [] as unknown[],
  submissions: [] as unknown[],
  nextCursor: null as string | null,
  lastQuery: null as unknown,
  backings: [] as unknown[],
  heldItems: [] as unknown[],
  requests: [] as unknown[],
  cache: new Map<string, string>(),
  wardName: null as string | null,
}));

vi.mock('./_lib/runtime', () => ({
  resolveMyRecordSession: async () => holder.session,
  readWardName: async () => holder.wardName,
  getMyRecordRuntime: async () => ({
    platform: {
      clock: { now: () => new Date(NOW) },
      identifiers: { next: (prefix: string) => `${prefix}_TEST` },
      cache: {
        get: async (key: string) => holder.cache.get(key) ?? null,
        set: async (key: string, value: string) => {
          holder.cache.set(key, value);
        },
      },
    },
    database: {},
    wards: {},
    ports: {
      members: {
        async get() {
          if (holder.readFails) throw new Error('identity store unavailable');
          return holder.member;
        },
      },
      consents: {
        async listForMember() {
          return holder.consents;
        },
      },
      memberContent: {
        async listSubmissions(_memberId: string, query: unknown) {
          holder.lastQuery = query;
          return { rows: holder.submissions, nextCursor: holder.nextCursor };
        },
        async listHeldBackings() {
          return holder.backings;
        },
        async listHeldItems() {
          return holder.heldItems;
        },
        async withdrawAuthoredSubmissions() {
          return 0;
        },
      },
      dataRequests: {
        async listForMember() {
          return holder.requests;
        },
      },
      legalHolds: {
        async findOpenForMember() {
          return null;
        },
      },
      audit: {
        async append() {
          return { sequence: 1 };
        },
      },
      analytics: { async emit() {} },
      clock: { now: () => new Date(NOW) },
      identifiers: { next: (prefix: string) => `${prefix}_TEST` },
    } as unknown as IdentityPorts,
  }),
}));

vi.mock('../../../lib/session/session-cookies', () => ({
  presentedMemberSessionToken: async () => 'opaque-token',
}));

import MyRecordPage from './page';

/** The member session every populated test uses. */
function memberSession(locale: 'en-NG' | 'yo-NG' = 'en-NG') {
  return {
    kind: 'member' as const,
    token: 'opaque-token',
    member: {
      id: MEMBER.id,
      displayName: MEMBER.displayName,
      identityState: MEMBER.identityState,
      wardStatus: MEMBER.wardStatus,
      locale,
    },
  };
}

/** Renders the page with one query. */
async function renderPage(query: Record<string, string> = {}) {
  return render(await MyRecordPage({ searchParams: Promise.resolve(query) }));
}

describe('MyRecordPage (screens/13-my-record.md)', () => {
  const copy = catalogues['en-NG'].myRecord;

  beforeEach(() => {
    jar.clear();
    holder.session = memberSession();
    holder.readFails = false;
    holder.member = MEMBER;
    holder.consents = [];
    holder.submissions = [];
    holder.nextCursor = null;
    holder.lastQuery = null;
    holder.backings = [];
    holder.heldItems = [];
    holder.requests = [];
    holder.cache.clear();
    holder.wardName = null;
  });

  it('renders the signed-out state as a prompt, not an empty record', async () => {
    holder.session = { kind: 'signed-out' };
    await renderPage();

    expect(screen.getByRole('heading', { name: copy.signedOutHeading })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: copy.signedOutAction })).toHaveAttribute(
      'href',
      '/sign-in?returnTo=%2Fme',
    );
    expect(screen.queryByRole('heading', { name: copy.accountHeading })).toBeNull();
  });

  it('renders the error state with a retry and the rights controls', async () => {
    holder.session = { kind: 'degraded' };
    await renderPage();

    expect(screen.getByText(copy.errorHeading)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: copy.retry })).toHaveAttribute('href', '/me');
    expect(screen.getByText(copy.exportAction.summary)).toBeInTheDocument();
    expect(screen.getByText(copy.deleteAction.summary)).toBeInTheDocument();
  });

  it('renders the error state when the record cannot be read', async () => {
    holder.readFails = true;
    await renderPage();

    expect(screen.getByText(copy.errorHeading)).toBeInTheDocument();
    expect(screen.getByText(copy.exportAction.summary)).toBeInTheDocument();
  });

  it('renders the empty-submissions state with a route to raise something', async () => {
    await renderPage();

    expect(
      screen.getByRole('heading', { name: copy.submissions.emptyHeading }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: copy.submissions.emptyAction })).toHaveAttribute(
      'href',
      '/submit',
    );
  });

  it('renders a submission with its status and decision', async () => {
    holder.submissions = [
      {
        reference: 'ODP-004821',
        status: 'decided',
        decision: { type: 'commit', authority: null },
      },
    ];
    await renderPage();

    expect(screen.getByRole('link', { name: 'Open submission ODP-004821' })).toHaveAttribute(
      'href',
      '/s/ODP-004821',
    );
    expect(screen.getByText(copy.submissions.statuses.decided)).toBeInTheDocument();
    expect(screen.getByText(copy.submissions.decisions.commit)).toBeInTheDocument();
  });

  it('renders a referred decision with the authority it names', async () => {
    holder.submissions = [
      {
        reference: 'ODP-004830',
        status: 'decided',
        decision: { type: 'refer', authority: 'Ministry of Works' },
      },
    ];
    await renderPage();

    expect(screen.getByText(copy.submissions.decisions.refer)).toBeInTheDocument();
    expect(
      screen.getByText(copy.submissions.authority.replace('{authority}', 'Ministry of Works')),
    ).toBeInTheDocument();
  });

  it('renders a withdrawn submission with the note that keeps it on the record', async () => {
    holder.submissions = [{ reference: 'ODP-004900', status: 'withdrawn', decision: null }];
    await renderPage();

    expect(screen.getByText(copy.submissions.statuses.withdrawn)).toBeInTheDocument();
    expect(screen.getByText(copy.submissions.withdrawnNote)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open submission ODP-004900' })).toHaveAttribute(
      'href',
      '/s/ODP-004900',
    );
  });

  it('renders a withheld submission with its status', async () => {
    holder.submissions = [{ reference: 'ODP-004901', status: 'withheld', decision: null }];
    await renderPage();

    expect(screen.getByText(copy.submissions.statuses.withheld)).toBeInTheDocument();
    expect(screen.queryByText(copy.submissions.withdrawnNote)).toBeNull();
  });

  it('lists the items a legal review is withholding, with the reviewer’s reason', async () => {
    holder.heldItems = [
      {
        reference: 'cmt_01J9ZJ8K2M4N6P8Q1R3S5T7V9W',
        reason: 'Withheld while a legal review checks a complaint about it.',
      },
    ];
    await renderPage();

    expect(screen.getByRole('heading', { name: copy.heldItems.heading })).toBeInTheDocument();
    expect(
      screen.getByText('Withheld while a legal review checks a complaint about it.'),
    ).toBeInTheDocument();
  });

  it('explains an empty backing list rather than leaving the section blank', async () => {
    await renderPage();

    expect(screen.getByRole('heading', { name: copy.backings.heading })).toBeInTheDocument();
    expect(screen.getByText(copy.backings.empty)).toBeInTheDocument();
  });

  it('lists the proposals the member backed with each backing state', async () => {
    holder.backings = [
      {
        submissionReference: 'ODP-004102',
        submissionStatus: 'awaiting_decision',
        backingState: 'active',
      },
    ];
    await renderPage();

    expect(screen.getByRole('link', { name: 'ODP-004102' })).toHaveAttribute(
      'href',
      '/s/ODP-004102',
    );
    expect(screen.getByText(copy.submissions.statuses.awaiting_decision)).toBeInTheDocument();
    expect(screen.getByText(copy.backings.states.active)).toBeInTheDocument();
    expect(screen.queryByText(copy.backings.submissionWithdrawn)).toBeNull();
  });

  it('shows a backing as withdrawn when the proposal’s author withdrew it (FEAT-005)', async () => {
    holder.backings = [
      {
        submissionReference: 'ODP-004700',
        submissionStatus: 'withdrawn',
        backingState: 'active',
      },
    ];
    await renderPage();

    expect(screen.getByText(copy.backings.states.withdrawn)).toBeInTheDocument();
    expect(screen.getByText(copy.backings.submissionWithdrawn)).toBeInTheDocument();
    expect(screen.queryByText(copy.backings.states.active)).toBeNull();
  });

  it('keeps a backing the member withdrew as their own withdrawal', async () => {
    holder.backings = [
      {
        submissionReference: 'ODP-004701',
        submissionStatus: 'decided',
        backingState: 'withdrawn',
      },
    ];
    await renderPage();

    expect(screen.getByText(copy.backings.states.withdrawn)).toBeInTheDocument();
    expect(screen.queryByText(copy.backings.submissionWithdrawn)).toBeNull();
  });

  it('pages older submissions by the contract cursor (C-032)', async () => {
    holder.submissions = [{ reference: 'ODP-004821', status: 'awaiting_decision', decision: null }];
    holder.nextCursor = 'cur_01J9Z6Q7D2V4B8N0M3X5C1';
    await renderPage();

    expect(screen.getByRole('navigation', { name: copy.submissions.pages })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: copy.submissions.more })).toHaveAttribute(
      'href',
      '/me?after=cur_01J9Z6Q7D2V4B8N0M3X5C1',
    );
    expect(screen.queryByRole('link', { name: copy.submissions.latest })).toBeNull();
  });

  it('carries an older page’s cursor into the read and offers the way back', async () => {
    await renderPage({ after: 'cur_01J9Z6Q7D2V4B8N0M3X5C1' });

    expect(holder.lastQuery).toMatchObject({ cursor: 'cur_01J9Z6Q7D2V4B8N0M3X5C1', limit: 20 });
    expect(screen.getByRole('link', { name: copy.submissions.latest })).toHaveAttribute(
      'href',
      '/me',
    );
  });

  it('drops a cursor that is not the contract form, reading the first page', async () => {
    await renderPage({ after: MEMBER.id });

    expect(holder.lastQuery).toEqual({ limit: 20 });
    expect(screen.queryByRole('link', { name: copy.submissions.latest })).toBeNull();
  });

  it('puts no member identifier, telephone number or submitted word in an address', async () => {
    holder.submissions = [
      { reference: 'ODP-004821', status: 'withdrawn', decision: null },
      {
        reference: 'ODP-004822',
        status: 'decided',
        decision: { type: 'decline', authority: null },
      },
    ];
    holder.backings = [
      {
        submissionReference: 'ODP-004102',
        submissionStatus: 'withdrawn',
        backingState: 'active',
      },
    ];
    holder.nextCursor = 'cur_01J9Z6Q7D2V4B8N0M3X5C1';
    const { container } = await renderPage();

    const addresses = [...container.querySelectorAll('a')].map(
      (link) => link.getAttribute('href') ?? '',
    );
    expect(addresses.length).toBeGreaterThan(0);
    for (const address of addresses) {
      expect(address).not.toContain(MEMBER.id);
      expect(address).not.toContain(MEMBER.telephoneNumber);
      expect(address).not.toContain(MEMBER.fullName);
      expect(address).not.toContain(MEMBER.displayName);
      expect(address).not.toMatch(/mbr_|tel_|\+234/);
    }
    // The one value the record puts in an address is its own opaque submission cursor.
    expect(addresses).toContain('/me?after=cur_01J9Z6Q7D2V4B8N0M3X5C1');
  });

  it('names an unresolved ward and links to confirmation', async () => {
    await renderPage();

    expect(screen.getByText(copy.wardUnresolved)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: copy.wardConfirm })).toHaveAttribute(
      'href',
      '/join/ward',
    );
  });

  it('names the recorded ward when it resolves', async () => {
    holder.session = {
      ...memberSession(),
      member: { ...memberSession().member, wardStatus: 'resolved', wardId: 'wrd_01' },
    };
    holder.member = { ...MEMBER, wardStatus: 'resolved', wardId: 'wrd_01' };
    holder.wardName = 'Ward IV, Agbowo';
    await renderPage();

    expect(screen.getByText('Ward IV, Agbowo')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: copy.wardConfirm })).toBeNull();
  });

  it('renders a pending request with its expected date', async () => {
    holder.requests = [
      {
        id: 'drq_01',
        type: 'export',
        status: 'in_progress',
        requestedAt: NOW,
        legalHoldNote: null,
        legalHoldReviewAt: null,
      },
    ];
    await renderPage();

    expect(screen.getByText(copy.requests.statuses.in_progress)).toBeInTheDocument();
    const due = formatRecordDate('en-NG', dataRequestDueAt('export', NOW));
    expect(screen.getByText(new RegExp(due))).toBeInTheDocument();
    expect(screen.getByText(copy.exportAction.open)).toBeInTheDocument();
  });

  it('offers the short-lived download for a completed export', async () => {
    holder.requests = [
      {
        id: 'drq_01J9ZE2G4H6J8K1L3M5N7P9QRS',
        type: 'export',
        status: 'completed',
        requestedAt: NOW,
        fileReference: 'exports/mbr_01/2026-11-20.zip',
        legalHoldNote: null,
        legalHoldReviewAt: null,
      },
    ];
    await renderPage();

    expect(screen.getByRole('link', { name: copy.requests.download })).toHaveAttribute(
      'href',
      '/api/me/data-requests/drq_01J9ZE2G4H6J8K1L3M5N7P9QRS/file',
    );
    expect(screen.getByText(copy.requests.downloadNote)).toBeInTheDocument();
  });

  it('explains a deletion deferred for a legal hold, with the review date', async () => {
    holder.requests = [
      {
        id: 'drq_02',
        type: 'deletion',
        status: 'deferred_for_legal_hold',
        requestedAt: NOW,
        legalHoldNote: 'A submission is under legal review.',
        legalHoldReviewAt: '2026-12-01T00:00:00Z',
      },
    ];
    await renderPage();

    expect(screen.getAllByText(copy.requests.legalHoldHeading).length).toBeGreaterThan(0);
    expect(screen.getByText(copy.requests.legalHoldBody)).toBeInTheDocument();
    expect(screen.getByText(/A submission is under legal review\./)).toBeInTheDocument();
    const review = formatRecordDate('en-NG', '2026-12-01T00:00:00Z');
    expect(
      screen.getByText(
        catalogues['en-NG'].myRecord.requests.legalHoldReview.replace('{date}', review),
      ),
    ).toBeInTheDocument();
    // A held deletion already states its reason and review date; a second "in progress" notice
    // would contradict it.
    expect(screen.queryByText(copy.deleteAction.openHeading)).toBeNull();
  });

  it('shows each consent purpose with its state', async () => {
    holder.consents = [
      {
        id: 'cns_01',
        purpose: 'decision_notices',
        granted: true,
        recordedAt: NOW,
        withdrawnAt: null,
      },
      {
        id: 'cns_02',
        purpose: 'record_transfer',
        granted: false,
        recordedAt: NOW,
        withdrawnAt: '2026-11-20T09:00:00Z',
      },
    ];
    await renderPage();

    expect(screen.getByText(/Granted/)).toBeInTheDocument();
    expect(screen.getByText(/Withdrawn/)).toBeInTheDocument();
    expect(screen.getByText(copy.consent.notAnswered)).toBeInTheDocument();
    expect(
      screen.getByRole('checkbox', {
        name: copy.consent.toggleLabel.replace(
          '{purpose}',
          copy.consent.purposes.decision_notices.label,
        ),
      }),
    ).toBeChecked();
  });

  it('announces the outcome of a save left by the action', async () => {
    await renderPage({ st: 'details_saved' });
    expect(screen.getByText(copy.saved.details)).toBeInTheDocument();
  });

  it('explains a legal hold detected when the request was made (C-035)', async () => {
    await renderPage({ st: 'request_held', d: '2026-12-01T00:00:00Z' });
    const review = formatRecordDate('en-NG', '2026-12-01T00:00:00Z');
    expect(
      screen.getByText(copy.requests.heldImmediately.replace('{date}', review)),
    ).toBeInTheDocument();
  });

  it('renders the Yoruba screen for an account set to Yoruba', async () => {
    holder.session = memberSession('yo-NG');
    const yo = catalogues['yo-NG'].myRecord;
    await renderPage();

    expect(screen.getByRole('heading', { level: 1, name: yo.heading })).toBeInTheDocument();
    expect(screen.getByText(yo.submissions.heading)).toBeInTheDocument();
    expect(screen.getByText(yo.submissions.emptyHeading)).toBeInTheDocument();
    expect(screen.getByText(yo.backings.heading)).toBeInTheDocument();
    expect(screen.getByText(yo.backings.empty)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1, name: copy.heading })).toBeNull();
  });
});
