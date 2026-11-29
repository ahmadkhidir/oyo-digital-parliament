/**
 * `DELETE /api/submissions/{reference}/backing` (`C-018`, `FEAT-005`).
 *
 * The three paths `C-018` names: a signed-out caller, a member with no active backing on the
 * submission (`NOT_FOUND`), and the withdrawal that republishes the two counts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  readMemberRouteSession: vi.fn(),
  withdrawBacking: vi.fn(),
  getSubmissionRuntime: vi.fn(),
  buildBackingPorts: vi.fn(),
  withTransaction: vi.fn(),
}));

vi.mock('../../../commitments/_lib/route-envelope', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../commitments/_lib/route-envelope')>();
  return { ...actual, readMemberRouteSession: mocks.readMemberRouteSession };
});

vi.mock('../../../../(record)/submit/_lib/runtime', () => ({
  getSubmissionRuntime: mocks.getSubmissionRuntime,
  buildBackingPorts: mocks.buildBackingPorts,
}));

vi.mock('@odp/domain', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@odp/domain')>();
  return { ...actual, withdrawBacking: mocks.withdrawBacking };
});

vi.mock('@odp/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@odp/db')>();
  return { ...actual, withTransaction: mocks.withTransaction };
});

import { DELETE } from './route';

const REFERENCE = 'ODP-004821';
const KEY = '3f9c2b1a-4d5e-4f6a-8b7c-9d0e1f2a3b4c';

/** A request with the idempotency key `C-001` requires. */
function request(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`http://localhost/api/submissions/${REFERENCE}/backing`, {
    method: 'DELETE',
    headers: { 'idempotency-key': KEY, ...headers },
  });
}

/** Calls the exported route handler the way Next does. */
function call(headers: Record<string, string> = {}): Promise<Response> {
  return DELETE(request(headers), { params: Promise.resolve({ reference: REFERENCE }) });
}

describe('DELETE /api/submissions/{reference}/backing (C-018)', () => {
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
      platform: { clock: { now: () => new Date('2026-11-18T10:04:00Z') } },
      database: { db: { marker: 'db' } },
    });
    mocks.buildBackingPorts.mockReturnValue({ marker: 'ports' });
    mocks.withTransaction.mockImplementation(
      async (work: (scope: unknown) => Promise<unknown>) => work({ marker: 'scope' }),
    );
    mocks.withdrawBacking.mockResolvedValue({
      ok: true,
      backing: { id: 'bkg_01J9Z7F1G3H5J7K9L1M3N5P7QR', state: 'withdrawn' },
      counts: {
        backingCount: 54,
        checkedBackingCount: 21,
        countState: 'published',
        wardSpread: [],
      },
    });
  });

  it('refuses a signed-out caller with UNAUTHENTICATED', async () => {
    mocks.readMemberRouteSession.mockResolvedValue({ kind: 'signed-out' });

    const response = await call();

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      error: { code: 'UNAUTHENTICATED', cause: 'MEMBER_SESSION_REQUIRED' },
    });
    expect(mocks.withdrawBacking).not.toHaveBeenCalled();
  });

  it('answers NOT_FOUND when the member holds no active backing', async () => {
    mocks.withdrawBacking.mockResolvedValue({
      ok: false,
      code: 'NOT_FOUND',
      cause: 'BACKING_NOT_FOUND',
      message: 'You do not have an active backing on this submission.',
      fields: {},
    });

    const response = await call();

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({
      error: { code: 'NOT_FOUND', cause: 'BACKING_NOT_FOUND' },
    });
  });

  it('answers the withdrawn backing and the republished counts', async () => {
    const response = await call();
    const body = (await response.json()) as {
      data: {
        backing: { id: string; state: string };
        counts: { backingCount: number; checkedBackingCount: number; countState: string };
      };
      meta: { asAt: string };
    };

    expect(response.status).toBe(200);
    expect(body.data).toEqual({
      backing: { id: 'bkg_01J9Z7F1G3H5J7K9L1M3N5P7QR', state: 'withdrawn' },
      counts: { backingCount: 54, checkedBackingCount: 21, countState: 'published' },
    });
    expect(body.meta.asAt).toBe('2026-11-18T10:04:00Z');
  });
});
