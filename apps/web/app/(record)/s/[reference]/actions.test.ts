/**
 * The Submission Detail actions' boundary checks (`C-001`, `C-015`, `C-017`, `C-018`).
 *
 * Each case drives a real server action and reads the answer it produces: a refusal envelope for a
 * malformed correlation identifier, the record home for a reference the contract does not admit,
 * and the sign-in door for a visitor with no session. The domain calls sit behind the runtime seam
 * and are not reached by any of these paths, which is the point of each case.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActionFailureEnvelope } from '../../../../lib/http/rate-limit';

vi.mock('@odp/domain', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@odp/domain')>();
  return {
    ...actual,
    postComment: vi.fn(),
    withdrawComment: vi.fn(),
    reportContent: vi.fn(),
    createAppeal: vi.fn(),
  };
});

vi.mock('@odp/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@odp/db')>();
  return {
    ...actual,
    withTransaction: async (work: (scope: unknown) => Promise<unknown>) => work({}),
  };
});

vi.mock('./_lib/discourse', () => ({
  buildDiscoursePorts: () => ({}),
  buildLegalPorts: () => ({}),
  buildModerationPorts: () => ({}),
}));

vi.mock('./_lib/echo', () => ({
  saveEcho: async () => 'echo-key',
  isEchoKey: () => true,
  readEcho: async () => null,
}));

/** The redirect the action answers with; Next throws it out of the action. */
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

const holder = vi.hoisted(() => ({
  headers: new Headers(),
  session: null as unknown,
}));

vi.mock('next/headers', () => ({
  headers: async () => holder.headers,
  cookies: async () => ({ set: () => {} }),
}));

vi.mock('../../../../lib/session/session-cookies', () => ({
  presentedMemberSessionToken: async () => 'opaque-token',
}));

vi.mock('./_lib/runtime', () => ({
  getDetailRuntime: async () => ({ database: {}, platform: {} }),
  resolveDetailSession: async () => holder.session,
}));

vi.mock('../../submit/_lib/runtime', () => ({
  buildBackingPorts: () => ({}),
  buildSubmissionPorts: () => ({}),
}));

vi.mock('../../me/_lib/runtime', () => ({
  getMyRecordRuntime: async () => ({ ports: {} }),
}));

import {
  createAppeal,
  postComment,
  reportContent,
  withdrawComment,
} from '@odp/domain';
import {
  appealRemovalAction,
  backSubmissionAction,
  postCommentAction,
  reportContentAction,
  withdrawBackingAction,
  withdrawCommentAction,
  withdrawSubmissionAction,
} from './actions';

const REFERENCE = 'ODP-004821';
const KEY = '3f9c2b1a-4d5e-4f6a-8b7c-9d0e1f2a3b4c';

/** A form with the two fields every write control posts. */
function formWith(overrides: Record<string, string> = {}): FormData {
  const form = new FormData();
  form.set('reference', REFERENCE);
  form.set('idempotencyKey', KEY);
  for (const [name, value] of Object.entries(overrides)) form.set(name, value);
  return form;
}

/** Runs the action and captures the redirect it answers with. */
async function capture(
  action: (formData: FormData) => Promise<void | ActionFailureEnvelope>,
  formData: FormData,
): Promise<Redirected> {
  try {
    await action(formData);
  } catch (error) {
    if (error instanceof Redirected) return error;
    throw error;
  }
  throw new Error('the action did not redirect');
}

describe('the write actions’ boundary checks', () => {
  beforeEach(() => {
    holder.headers = new Headers();
    holder.session = {
      kind: 'member',
      token: 'opaque-token',
      member: {
        id: 'mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA',
        displayName: 'Seun A.',
        identityState: 'registered',
        wardStatus: 'resolved',
        wardId: 'wrd_01',
        locale: 'en-NG',
      },
    };
  });

  it('sends a reference outside the contract to the record home', async () => {
    for (const action of [backSubmissionAction, withdrawBackingAction, withdrawSubmissionAction]) {
      const redirect = await capture(action, formWith({ reference: 'ODP-12' }));
      expect(redirect.url).toBe('/');
    }
  });

  it('opens the sign-in door with the record to return to', async () => {
    holder.session = { kind: 'signed-out' };
    for (const action of [backSubmissionAction, withdrawBackingAction, withdrawSubmissionAction]) {
      const redirect = await capture(action, formWith());
      expect(redirect.url).toBe(`/sign-in?returnTo=${encodeURIComponent(`/s/${REFERENCE}`)}`);
    }
  });

  it('refuses a malformed correlation identifier before any write', async () => {
    holder.headers = new Headers({ 'x-correlation-id': 'not-a-correlation' });
    const answer = await backSubmissionAction(formWith());
    expect(answer).toMatchObject({
      ok: false,
      error: {
        code: 'VALIDATION_FAILED',
        cause: 'CORRELATION_ID_INVALID',
        fields: { 'X-Correlation-Id': 'PATTERN_MISMATCH' },
      },
    });
  });

  it('checks every discussion action at the same boundary', async () => {
    const cases = [
      { action: postCommentAction, fields: { body: 'A comment.' } },
      { action: withdrawCommentAction, fields: { commentId: 'cmt_01' } },
      { action: reportContentAction, fields: { submissionId: 'sub_01', reason: 'A reason.' } },
      { action: appealRemovalAction, fields: { commentId: 'cmt_01', reason: 'A reason.' } },
    ];

    for (const { action, fields } of cases) {
      const redirect = await capture(action, formWith({ ...fields, reference: 'ODP-12' }));
      expect(redirect.url).toBe('/');
    }

    holder.session = { kind: 'signed-out' };
    for (const { action, fields } of cases) {
      const redirect = await capture(action, formWith(fields));
      expect(redirect.url).toBe(`/sign-in?returnTo=${encodeURIComponent(`/s/${REFERENCE}`)}`);
    }
  });

  it('refuses a malformed correlation identifier on a discussion action too', async () => {
    holder.headers = new Headers({ 'x-correlation-id': 'not-a-correlation' });
    const answer = await postCommentAction(formWith({ body: 'A comment.' }));
    expect(answer).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', cause: 'CORRELATION_ID_INVALID' },
    });
  });

  it('returns to the record when a comment identifier is absent', async () => {
    expect((await capture(withdrawCommentAction, formWith())).url).toBe(`/s/${REFERENCE}`);
    expect((await capture(appealRemovalAction, formWith())).url).toBe(`/s/${REFERENCE}`);
  });
});

/** One comment the domain answers with. */
const POSTED = {
  ok: true as const,
  queued: false as const,
  comment: {
    id: 'cmt_01J9Z7G3H5J7K9L1M3N5P7Q9RS',
    submissionId: 'sub_01J9Z7D8F1H3J5L7N9P1Q3R5ST',
    authorId: 'mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA',
    body: 'A comment.',
    status: 'published' as const,
    createdAt: '2026-11-18T10:12:00Z',
  },
  routingFlagApplied: false,
};

describe('the discussion writes’ round trips (C-019, C-020, C-021, C-022)', () => {
  beforeEach(() => {
    holder.headers = new Headers();
    holder.session = {
      kind: 'member',
      token: 'opaque-token',
      member: {
        id: 'mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA',
        displayName: 'Seun A.',
        identityState: 'registered',
        wardStatus: 'resolved',
        wardId: 'wrd_01',
        locale: 'en-NG',
      },
    };
    vi.mocked(postComment).mockReset();
    vi.mocked(withdrawComment).mockReset();
    vi.mocked(reportContent).mockReset();
    vi.mocked(createAppeal).mockReset();
  });

  it('reports a published comment and a held one with its own token', async () => {
    vi.mocked(postComment).mockResolvedValueOnce(POSTED);
    expect((await capture(postCommentAction, formWith({ body: 'A comment.' }))).url).toBe(
      `/s/${REFERENCE}?st=comment_posted`,
    );

    vi.mocked(postComment).mockResolvedValueOnce({
      ...POSTED,
      comment: { ...POSTED.comment, status: 'held_for_legal' },
    });
    expect((await capture(postCommentAction, formWith({ body: 'A comment.' }))).url).toBe(
      `/s/${REFERENCE}?st=comment_held`,
    );
  });

  it('states a queued comment rather than pretending it published', async () => {
    vi.mocked(postComment).mockResolvedValueOnce({
      ok: true,
      queued: true,
      queuedWriteId: 'qwr_01',
      acceptedAt: '2026-11-18T10:12:00Z',
      replayBy: '2026-11-19T10:12:00Z',
      durable: true,
    });
    expect((await capture(postCommentAction, formWith({ body: 'A comment.' }))).url).toBe(
      `/s/${REFERENCE}?st=comment_queued`,
    );
  });

  it('returns a refused comment to its field with the wait a limit carried', async () => {
    vi.mocked(postComment).mockResolvedValueOnce({
      ok: false,
      code: 'RATE_LIMITED',
      cause: 'COMMENT_LIMITED',
      message: 'Refused.',
      fields: {},
      meta: { retryAfterSeconds: 90 },
    });
    const redirect = await capture(postCommentAction, formWith({ body: 'A comment.' }));
    expect(redirect.url).toContain('e=comment_limited');
    expect(redirect.url).toContain('d=90');
    expect(redirect.url).toContain('ce=echo-key');
  });

  it('returns a refused comment with the field reason and the text', async () => {
    vi.mocked(postComment).mockResolvedValueOnce({
      ok: false,
      code: 'VALIDATION_FAILED',
      cause: 'COMMENT_PUBLICATION_INVALID',
      message: 'Refused.',
      fields: { body: 'TOO_SHORT' },
    });
    const redirect = await capture(postCommentAction, formWith({ body: '' }));
    expect(redirect.url).toContain('e=comment_invalid');
    expect(redirect.url).toContain('ce=echo-key');
  });

  it('confirms a withdrawn comment and returns the review date on a hold', async () => {
    vi.mocked(withdrawComment).mockResolvedValueOnce({
      ok: true,
      comment: { id: 'cmt_01J9Z7G3H5J7K9L1M3N5P7Q9RS', status: 'withdrawn' },
      repliesRetained: 2,
    });
    expect(
      (
        await capture(
          withdrawCommentAction,
          formWith({ commentId: 'cmt_01J9Z7G3H5J7K9L1M3N5P7Q9RS' }),
        )
      ).url,
    ).toBe(`/s/${REFERENCE}?st=comment_withdrawn`);

    vi.mocked(withdrawComment).mockResolvedValueOnce({
      ok: false,
      code: 'LEGAL_HOLD',
      cause: 'COMMENT_UNDER_LEGAL_REVIEW',
      message: 'Refused.',
      fields: {},
      meta: { reviewDate: '2026-12-01T10:12:00Z' },
    });
    const redirect = await capture(
      withdrawCommentAction,
      formWith({ commentId: 'cmt_01J9Z7G3H5J7K9L1M3N5P7Q9RS' }),
    );
    expect(redirect.url).toContain('e=comment_withdraw_hold');
    expect(redirect.url).toContain('r=2026-12-01T10%3A12%3A00Z');
  });

  it('confirms a report and returns an open case’s review date', async () => {
    vi.mocked(reportContent).mockResolvedValueOnce({
      ok: true,
      legalReview: {
        id: 'lrv_01',
        submissionId: 'sub_01J9Z7D8F1H3J5L7N9P1Q3R5ST',
        commentId: null,
        requestedById: 'mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA',
        reason: 'A reason.',
        status: 'open',
        requestedAt: '2026-11-18T10:40:00Z',
      },
    });
    expect(
      (
        await capture(
          reportContentAction,
          formWith({ submissionId: 'sub_01J9Z7D8F1H3J5L7N9P1Q3R5ST', reason: 'A reason.' }),
        )
      ).url,
    ).toBe(`/s/${REFERENCE}?st=report_sent`);

    vi.mocked(reportContent).mockResolvedValueOnce({
      ok: false,
      code: 'LEGAL_HOLD',
      cause: 'CASE_ALREADY_OPEN',
      message: 'Refused.',
      fields: {},
      meta: { existingLegalReviewId: 'lrv_01', reviewDate: '2026-12-01T10:40:00Z' },
    });
    const redirect = await capture(
      reportContentAction,
      formWith({ submissionId: 'sub_01J9Z7D8F1H3J5L7N9P1Q3R5ST', reason: 'A reason.' }),
    );
    expect(redirect.url).toContain('e=report_hold');
    expect(redirect.url).toContain('ce=echo-key');
  });

  it('confirms an appeal and refuses another member’s', async () => {
    vi.mocked(createAppeal).mockResolvedValueOnce({
      ok: true,
      appeal: {
        id: 'apl_01',
        commentId: 'cmt_01J9Z7G3H5J7K9L1M3N5P7Q9RS',
        memberId: 'mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA',
        reason: 'A reason.',
        status: 'open',
        createdAt: '2026-11-18T10:30:00Z',
      },
      decisionDueAt: '2026-11-23T10:30:00Z',
    });
    expect(
      (
        await capture(
          appealRemovalAction,
          formWith({ commentId: 'cmt_01J9Z7G3H5J7K9L1M3N5P7Q9RS', reason: 'A reason.' }),
        )
      ).url,
    ).toBe(`/s/${REFERENCE}?st=appeal_sent`);

    vi.mocked(createAppeal).mockResolvedValueOnce({
      ok: false,
      code: 'FORBIDDEN_ROLE',
      cause: 'APPEAL_BY_ANOTHER_MEMBER',
      message: 'Refused.',
      fields: {},
    });
    const redirect = await capture(
      appealRemovalAction,
      formWith({ commentId: 'cmt_01J9Z7G3H5J7K9L1M3N5P7Q9RS', reason: 'A reason.' }),
    );
    expect(redirect.url).toContain('e=appeal_forbidden');
    expect(redirect.url).toContain('ce=echo-key');
  });
});
