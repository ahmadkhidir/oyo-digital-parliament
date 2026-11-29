/**
 * `DELETE /api/submission-drafts/{draftId}` (`C-013`, `FEAT-003`).
 *
 * The route test exercises the three paths the contract names: a signed-out caller, a draft that is
 * not the caller's (the use case's `NOT_FOUND`), and the discard that settles with an empty body. A
 * missing idempotency key is refused before the session store is read.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  readMemberRouteSession: vi.fn(),
  discardSubmissionDraft: vi.fn(),
  getSubmissionRuntime: vi.fn(),
  buildSubmissionPorts: vi.fn(),
  withTransaction: vi.fn(),
}));

vi.mock('../../commitments/_lib/route-envelope', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../commitments/_lib/route-envelope')>();
  return { ...actual, readMemberRouteSession: mocks.readMemberRouteSession };
});

vi.mock('../../../(record)/submit/_lib/runtime', () => ({
  getSubmissionRuntime: mocks.getSubmissionRuntime,
  buildSubmissionPorts: mocks.buildSubmissionPorts,
}));

vi.mock('@odp/domain', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@odp/domain')>();
  return { ...actual, discardSubmissionDraft: mocks.discardSubmissionDraft };
});

vi.mock('@odp/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@odp/db')>();
  return { ...actual, withTransaction: mocks.withTransaction };
});

import { DELETE } from './route';

const DRAFT = 'drf_01J9Z6Q7D2V4B8N0M3X5C1Z9KA';
const KEY = '3f9c2b1a-4d5e-4f6a-8b7c-9d0e1f2a3b4c';

/** A request with the idempotency key `C-001` requires. */
function request(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`http://localhost/api/submission-drafts/${DRAFT}`, {
    method: 'DELETE',
    headers: { 'idempotency-key': KEY, ...headers },
  });
}

/** Calls the exported route handler the way Next does. */
function call(headers: Record<string, string> = {}): Promise<Response> {
  return DELETE(request(headers), { params: Promise.resolve({ draftId: DRAFT }) });
}

describe('DELETE /api/submission-drafts/{draftId} (C-013)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.readMemberRouteSession.mockResolvedValue({
      kind: 'member',
      member: {
        id: 'mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA',
        displayName: 'Seun A.',
        identityState: 'registered',
        wardStatus: 'resolved',
        wardId: 'wrd_01',
        locale: 'en-NG',
      },
    });
    mocks.getSubmissionRuntime.mockResolvedValue({
      platform: { clock: { now: () => new Date('2026-11-18T09:00:00Z') } },
      database: { db: { marker: 'db' } },
    });
    mocks.buildSubmissionPorts.mockReturnValue({ marker: 'ports' });
    mocks.withTransaction.mockImplementation(
      async (work: (scope: unknown) => Promise<unknown>) => work({ marker: 'scope' }),
    );
    mocks.discardSubmissionDraft.mockResolvedValue({ ok: true, discarded: true });
  });

  it('refuses a signed-out caller with UNAUTHENTICATED before reading a store', async () => {
    mocks.readMemberRouteSession.mockResolvedValue({ kind: 'signed-out' });

    const response = await call();

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      error: { code: 'UNAUTHENTICATED', cause: 'MEMBER_SESSION_REQUIRED' },
    });
    expect(mocks.getSubmissionRuntime).not.toHaveBeenCalled();
    expect(mocks.discardSubmissionDraft).not.toHaveBeenCalled();
  });

  it('refuses a staff session by role', async () => {
    mocks.readMemberRouteSession.mockResolvedValue({ kind: 'staff' });

    const response = await call();

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { code: 'FORBIDDEN_ROLE', cause: 'MEMBER_SESSION_REQUIRED' },
    });
    expect(mocks.discardSubmissionDraft).not.toHaveBeenCalled();
  });

  it('answers NOT_FOUND when the draft is another member’s', async () => {
    mocks.discardSubmissionDraft.mockResolvedValue({
      ok: false,
      code: 'NOT_FOUND',
      cause: 'DRAFT_NOT_FOUND',
      message: 'That draft is no longer available.',
      fields: {},
    });

    const response = await call();

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({
      error: { code: 'NOT_FOUND', cause: 'DRAFT_NOT_FOUND' },
    });
  });

  it('answers 204 with no body when the caller’s draft is discarded', async () => {
    const response = await call();

    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(mocks.discardSubmissionDraft).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'member' }),
      { marker: 'ports' },
      { draftId: DRAFT, idempotencyKey: KEY },
    );
    // The `C-001` triple travels on the empty answer too.
    expect(response.headers.get('ratelimit-limit')).not.toBeNull();
  });

  it('refuses a missing idempotency key before resolving the session', async () => {
    const response = await call({ 'idempotency-key': '' });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: {
        code: 'VALIDATION_FAILED',
        fields: { 'Idempotency-Key': 'REQUIRED' },
      },
    });
    expect(mocks.readMemberRouteSession).not.toHaveBeenCalled();
  });
});
