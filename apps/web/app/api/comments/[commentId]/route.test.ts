/**
 * `DELETE /api/comments/{commentId}` (`C-020`, `FEAT-006`).
 *
 * The refusals `C-020` names and the withdrawal itself: a signed-out caller, a staff session, a
 * comment owned by another member, a removed comment, an already-withdrawn one, a comment under
 * legal review, and the `200` that republishes the withdrawn row with the replies it keeps readable.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  readMemberRouteSession: vi.fn(),
  withdrawComment: vi.fn(),
  getDetailRuntime: vi.fn(),
  buildDiscoursePorts: vi.fn(),
  withTransaction: vi.fn(),
}));

vi.mock('../../commitments/_lib/route-envelope', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../commitments/_lib/route-envelope')>();
  return { ...actual, readMemberRouteSession: mocks.readMemberRouteSession };
});

vi.mock('../../../(record)/s/[reference]/_lib/runtime', () => ({
  getDetailRuntime: mocks.getDetailRuntime,
}));

vi.mock('../../../(record)/s/[reference]/_lib/discourse', () => ({
  buildDiscoursePorts: mocks.buildDiscoursePorts,
}));

vi.mock('@odp/domain', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@odp/domain')>();
  return { ...actual, withdrawComment: mocks.withdrawComment };
});

vi.mock('@odp/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@odp/db')>();
  return { ...actual, withTransaction: mocks.withTransaction };
});

import { DELETE } from './route';

const COMMENT_ID = 'cmt_01J9Z7G3H5J7K9L1M3N5P7Q9RS';
const MEMBER_ID = 'mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA';
const KEY = '3f9c2b1a-4d5e-4f6a-8b7c-9d0e1f2a3b4c';

/** A request with the idempotency key `C-001` requires. */
function request(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`http://localhost/api/comments/${COMMENT_ID}`, {
    method: 'DELETE',
    headers: { 'idempotency-key': KEY, ...headers },
  });
}

/** Calls the exported route handler the way Next does. */
function call(headers: Record<string, string> = {}): Promise<Response> {
  return DELETE(request(headers), { params: Promise.resolve({ commentId: COMMENT_ID }) });
}

/** A member session scoped to the withdrawal. */
function memberSession(): unknown {
  return {
    kind: 'member',
    member: {
      id: MEMBER_ID,
      displayName: 'Seun A.',
      identityState: 'registered',
      wardStatus: 'resolved',
      wardId: 'wrd_01',
      locale: 'en-NG',
    },
  };
}

describe('DELETE /api/comments/{commentId} (C-020)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.readMemberRouteSession.mockResolvedValue(memberSession());
    mocks.getDetailRuntime.mockResolvedValue({
      platform: { clock: { now: () => new Date('2026-11-18T10:20:00Z') } },
      database: { db: { marker: 'db' } },
    });
    mocks.buildDiscoursePorts.mockReturnValue({ marker: 'ports' });
    mocks.withTransaction.mockImplementation(
      async (work: (scope: unknown) => Promise<unknown>) => work({ marker: 'scope' }),
    );
    mocks.withdrawComment.mockResolvedValue({
      ok: true,
      comment: { id: COMMENT_ID, status: 'withdrawn' },
      repliesRetained: 3,
    });
  });

  it('refuses a signed-out caller with UNAUTHENTICATED', async () => {
    mocks.readMemberRouteSession.mockResolvedValue({ kind: 'signed-out' });

    const response = await call();

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      error: { code: 'UNAUTHENTICATED', cause: 'MEMBER_SESSION_REQUIRED' },
    });
    expect(mocks.withdrawComment).not.toHaveBeenCalled();
  });

  it('refuses a staff session by role', async () => {
    mocks.readMemberRouteSession.mockResolvedValue({ kind: 'staff' });

    const response = await call();

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { code: 'FORBIDDEN_ROLE', cause: 'MEMBER_SESSION_REQUIRED' },
    });
    expect(mocks.withdrawComment).not.toHaveBeenCalled();
  });

  it('refuses a request with no idempotency key before the session is read', async () => {
    const response = await DELETE(
      new NextRequest(`http://localhost/api/comments/${COMMENT_ID}`, { method: 'DELETE' }),
      { params: Promise.resolve({ commentId: COMMENT_ID }) },
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: { code: 'VALIDATION_FAILED', cause: 'IDEMPOTENCY_KEY_REQUIRED' },
    });
    expect(mocks.readMemberRouteSession).not.toHaveBeenCalled();
    expect(mocks.withdrawComment).not.toHaveBeenCalled();
  });

  it("refuses another member's comment", async () => {
    mocks.withdrawComment.mockResolvedValue({
      ok: false,
      code: 'FORBIDDEN_ROLE',
      cause: 'COMMENT_OWNED_BY_ANOTHER_MEMBER',
      message: 'That comment belongs to another member.',
      fields: {},
    });

    const response = await call();

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { code: 'FORBIDDEN_ROLE', cause: 'COMMENT_OWNED_BY_ANOTHER_MEMBER' },
    });
  });

  it('refuses a removed comment with CONFLICT_ALREADY_DECIDED', async () => {
    mocks.withdrawComment.mockResolvedValue({
      ok: false,
      code: 'CONFLICT_ALREADY_DECIDED',
      cause: 'COMMENT_REMOVED',
      message: 'A removed comment is appealed to the external reviewer; it cannot be withdrawn.',
      fields: {},
    });

    const response = await call();

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: { code: 'CONFLICT_ALREADY_DECIDED', cause: 'COMMENT_REMOVED' },
    });
  });

  it('refuses a second withdrawal with CONFLICT_ALREADY_DECIDED', async () => {
    mocks.withdrawComment.mockResolvedValue({
      ok: false,
      code: 'CONFLICT_ALREADY_DECIDED',
      cause: 'COMMENT_ALREADY_WITHDRAWN',
      message: 'That comment has already been withdrawn.',
      fields: {},
    });

    const response = await call();

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: { code: 'CONFLICT_ALREADY_DECIDED', cause: 'COMMENT_ALREADY_WITHDRAWN' },
    });
  });

  it('refuses a comment under legal review and states the review date', async () => {
    mocks.withdrawComment.mockResolvedValue({
      ok: false,
      code: 'LEGAL_HOLD',
      cause: 'COMMENT_UNDER_LEGAL_REVIEW',
      message: 'This comment is under legal review, so it cannot be withdrawn.',
      fields: {},
      meta: { reviewDate: '2026-12-02T09:00:00Z' },
    });

    const response = await call();

    expect(response.status).toBe(423);
    expect(await response.json()).toMatchObject({
      error: {
        code: 'LEGAL_HOLD',
        cause: 'COMMENT_UNDER_LEGAL_REVIEW',
        meta: { reviewDate: '2026-12-02T09:00:00Z' },
      },
    });
  });

  it('answers the withdrawn comment and the replies it retains', async () => {
    const response = await call();
    const body = (await response.json()) as {
      data: { comment: { id: string; status: string }; repliesRetained: number };
      meta: { asAt: string };
    };

    expect(response.status).toBe(200);
    expect(response.headers.get('RateLimit-Limit')).not.toBeNull();
    expect(body.data).toEqual({
      comment: { id: COMMENT_ID, status: 'withdrawn' },
      repliesRetained: 3,
    });
    expect(body.meta.asAt).toBe('2026-11-18T10:20:00Z');
    expect(mocks.withdrawComment).toHaveBeenCalledWith(
      { kind: 'member', memberId: MEMBER_ID, correlationId: expect.any(String) },
      { marker: 'ports' },
      { commentId: COMMENT_ID, idempotencyKey: KEY },
    );
  });
});
