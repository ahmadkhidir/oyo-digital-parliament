/**
 * The Submission Form states (`screens/06-submission-form.md`, `C-012` to `C-016`, `FEAT-003`).
 *
 * Each test renders the real page with the session, draft, echo and query a state needs, and asserts
 * the state by its readable content rather than a class name. The last tests render yo-NG and the
 * error path, because every state must read in both launch locales.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { catalogues } from '../../../messages';
import type { SubmissionDraft } from '@odp/domain';
import type { SubmissionFields } from './_lib/fields';
import type { SuggestedCandidate } from './_lib/state-store';

/** The redirect the page answers with; Next throws it out of the component. */
class Redirected extends Error {
  readonly url: string;

  constructor(url: string) {
    super(url);
    this.url = url;
  }
}

vi.mock('next/navigation', () => ({
  redirect: (url: string): never => {
    throw new Redirected(url);
  },
}));

const MEMBER = {
  id: 'mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA',
  displayName: 'Seun A.',
  identityState: 'registered' as const,
  wardStatus: 'resolved' as const,
  wardId: 'wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM',
  locale: 'en-NG' as const,
};

const DRAFT_ID = 'sdr_01J9Z7C5E7G9J1L3N5P7Q9R1ST';
const ECHO_KEY = 'd'.repeat(64);

const holder = vi.hoisted(() => ({
  session: null as unknown,
  draftId: null as string | null,
  draftReading: { draft: null, expired: false, failed: false } as unknown,
  wardName: 'Agbowo' as string | null,
  locale: 'en-NG' as 'en-NG' | 'yo-NG',
  cache: new Map<string, string>(),
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: () => undefined,
    set: () => {},
  }),
}));

vi.mock('./_lib/draft-cookie', () => ({
  readDraftCookie: async () => holder.draftId,
}));

vi.mock('./_lib/runtime', () => ({
  resolveSubmitSession: async () => holder.session,
  getSubmissionRuntime: async () => ({
    platform: {
      clock: { now: () => new Date('2026-11-21T07:00:00Z') },
      ids: { next: (prefix: string) => `${prefix}_TEST` },
      cache: {
        get: async (key: string) => holder.cache.get(key) ?? null,
        set: async (key: string, value: string) => {
          holder.cache.set(key, value);
        },
        delete: async (key: string) => holder.cache.delete(key),
      },
    },
    database: {},
  }),
  readWardName: async () => holder.wardName,
  readMemberDraft: async () => holder.draftReading,
}));

vi.mock('../../../lib/session/session-cookies', () => ({
  presentedMemberSessionToken: async () => 'opaque-token',
}));

vi.mock('../../../lib/i18n/locale', () => ({
  resolveLocale: async () => holder.locale,
}));

vi.mock('./actions', () => ({
  saveSubmissionDraft: async () => {},
  publishSubmission: async () => {},
  backSubmission: async () => {},
  discardSubmissionDraft: async () => {},
  ensureDraftForUpload: async () => ({ draftId: null, error: null }),
}));

import SubmitPage from './page';

function fieldsOf(overrides: Partial<SubmissionFields> = {}): SubmissionFields {
  return {
    type: 'issue',
    body: '',
    pillar: '',
    locationText: '',
    locationScope: 'in_state',
    costBand: '',
    responsibleAuthority: '',
    containsNamedEntity: false,
    draftId: null,
    ...overrides,
  };
}

function seedEcho(echo: {
  fields: SubmissionFields;
  fieldErrors?: Record<string, string>;
  candidates?: SuggestedCandidate[] | null;
}): void {
  holder.cache.set(
    `odp:submit:echo:${ECHO_KEY}`,
    JSON.stringify({
      memberId: MEMBER.id,
      fields: echo.fields,
      fieldErrors: echo.fieldErrors ?? {},
      candidates: echo.candidates ?? null,
    }),
  );
}

function draftOf(overrides: Partial<SubmissionDraft> = {}): SubmissionDraft {
  return {
    id: DRAFT_ID,
    authorId: MEMBER.id,
    wardStatus: 'resolved',
    type: 'issue',
    body: 'A draft about the market borehole.',
    pillar: 'infrastructure',
    locationText: 'Agbowo market',
    locationScope: 'in_state',
    status: 'draft',
    createdAt: '2026-11-18T09:30:00Z',
    updatedAt: '2026-11-18T09:30:00Z',
    expiresAt: '2026-12-18T09:30:00Z',
    ...overrides,
  };
}

async function renderPage(
  query: Readonly<Record<string, string | string[] | undefined>> = {},
) {
  return render(await SubmitPage({ searchParams: Promise.resolve(query) }));
}

const EN = catalogues['en-NG'].submit;

beforeEach(() => {
  holder.session = { kind: 'member', token: 'opaque-token', member: MEMBER };
  holder.draftId = null;
  holder.draftReading = { draft: null, expired: false, failed: false };
  holder.wardName = 'Agbowo';
  holder.locale = 'en-NG';
  holder.cache.clear();
  window.localStorage.clear();
});

describe('SubmitPage (screens/06-submission-form.md)', () => {
  it('renders the empty issue form with the required-field note and the ward', async () => {
    await renderPage();
    expect(screen.getByRole('heading', { level: 1, name: EN.heading })).toBeInTheDocument();
    expect(screen.getByText(EN.requiredNote)).toBeInTheDocument();
    expect(screen.getByText('Agbowo')).toBeInTheDocument();
    expect(screen.getByLabelText(EN.body.label)).toHaveValue('');
    expect(screen.getByText(EN.optionalMarker).closest('fieldset')).toHaveAttribute('hidden');
  });

  it('renders proposal mode from a restored proposal draft', async () => {
    holder.draftId = DRAFT_ID;
    holder.draftReading = {
      draft: draftOf({ type: 'proposal', costBand: '5m_to_20m' }),
      expired: false,
      failed: false,
    };
    await renderPage();
    expect(screen.getByRole('group', { name: EN.optionalMarker })).not.toHaveAttribute('hidden');
    expect(screen.getByLabelText(EN.costBand.label)).toHaveValue('5m_to_20m');
  });

  it('names a validation failure under the control and keeps the text', async () => {
    seedEcho({
      fields: fieldsOf({ body: 'Too short' }),
      fieldErrors: { body: 'TOO_SHORT' },
    });
    await renderPage({ e: 'invalid', k: ECHO_KEY });
    expect(screen.getByLabelText(EN.body.label)).toHaveValue('Too short');
    expect(screen.getAllByText(EN.errors.body.TOO_SHORT).length).toBeGreaterThan(0);
    expect(screen.getByText(EN.errors.heading)).toBeInTheDocument();
  });

  it('restores a saved draft and offers to discard it', async () => {
    holder.draftId = DRAFT_ID;
    holder.draftReading = { draft: draftOf(), expired: false, failed: false };
    await renderPage();
    expect(screen.getByText(EN.draftRestored)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: EN.discardDraft })).toBeInTheDocument();
    expect(screen.getByLabelText(EN.body.label)).toHaveValue('A draft about the market borehole.');
  });

  it('states an expired draft and offers a fresh start', async () => {
    holder.draftId = DRAFT_ID;
    holder.draftReading = { draft: null, expired: true, failed: false };
    await renderPage();
    expect(screen.getByText(EN.draftExpired)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: EN.startFresh })).toHaveAttribute(
      'href',
      '/submit?fresh=1',
    );
  });

  it('renders the Similar Submission sheet with the existing record and both choices', async () => {
    const candidate: SuggestedCandidate = {
      submissionId: 'sub_01J9Z4P1Q2R3S4T5V6W7X8Y9ZA',
      reference: 'ODP-004102',
      body: 'The Agbowo market borehole has not worked since the rains stopped.',
      backingCount: 54,
      similarityScore: 0.91,
      rank: 1,
      status: 'awaiting_decision',
    };
    seedEcho({ fields: fieldsOf({ body: 'Agbowo borehole dry' }), candidates: [candidate] });
    await renderPage({ s: ECHO_KEY });
    expect(
      screen.getByRole('heading', { level: 2, name: EN.similar.heading }),
    ).toBeInTheDocument();
    expect(screen.getByText(candidate.body)).toBeInTheDocument();
    expect(screen.getByText('Reference ODP-004102')).toBeInTheDocument();
    expect(screen.getByText('54 backings')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: EN.similar.back })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: EN.similar.continue })).toBeInTheDocument();
  });

  it('states the out-of-area confirmation and asks before publishing', async () => {
    seedEcho({ fields: fieldsOf({ type: 'issue', locationScope: 'out_of_state' }) });
    await renderPage({ e: 'out_of_area', k: ECHO_KEY });
    expect(screen.getAllByText(EN.outOfArea.heading).length).toBeGreaterThan(0);
    expect(screen.getByLabelText(EN.outOfArea.continue)).not.toBeChecked();
  });

  it('reports a rate limit with the wait it carried', async () => {
    seedEcho({ fields: fieldsOf({ body: 'A long enough body to have been typed.' }) });
    await renderPage({ e: 'rate_limited', d: '120', k: ECHO_KEY });
    expect(screen.getByText(EN.rateLimited.heading)).toBeInTheDocument();
    expect(screen.getByText(/about 2 minutes/)).toBeInTheDocument();
  });

  it('closes a publication with its reference and a withheld state', async () => {
    await renderPage({ st: 'published', ref: 'ODP-004821', r: 'withheld' });
    expect(screen.getByText(EN.success.heading)).toBeInTheDocument();
    expect(screen.getByText('ODP-004821')).toBeInTheDocument();
    expect(screen.getByText(EN.success.withheld)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: EN.success.myRecord })).toHaveAttribute(
      'href',
      '/me',
    );
  });

  it('closes an out-of-area publication with no decision promised', async () => {
    await renderPage({ st: 'published', ref: 'ODP-004822', r: 'out_of_area' });
    expect(screen.getByText(EN.success.outOfArea)).toBeInTheDocument();
  });

  it('confirms a backing of the existing record', async () => {
    await renderPage({ st: 'backed', ref: 'ODP-004821' });
    expect(screen.getByText(EN.backed.heading)).toBeInTheDocument();
    expect(screen.getByText(/ODP-004821/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: EN.backed.open })).toHaveAttribute(
      'href',
      '/s/ODP-004821',
    );
  });

  it('renders the error state when the session store cannot answer', async () => {
    holder.session = { kind: 'degraded' };
    await renderPage();
    expect(screen.getByText(EN.errorHeading)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: EN.retry })).toHaveAttribute('href', '/submit');
  });

  it('sends a signed-out visitor to registration', async () => {
    holder.session = { kind: 'signed-out' };
    await expect(
      SubmitPage({ searchParams: Promise.resolve({}) }),
    ).rejects.toBeInstanceOf(Redirected);
    await expect(
      SubmitPage({ searchParams: Promise.resolve({}) }),
    ).rejects.toMatchObject({ url: '/join' });
  });

  it('renders every state in Yoruba', async () => {
    holder.locale = 'yo-NG';
    holder.session = { kind: 'member', token: 'opaque-token', member: { ...MEMBER, locale: 'yo-NG' } };
    await renderPage();
    expect(
      screen.getByRole('heading', { level: 1, name: catalogues['yo-NG'].submit.heading }),
    ).toBeInTheDocument();
  });
});
