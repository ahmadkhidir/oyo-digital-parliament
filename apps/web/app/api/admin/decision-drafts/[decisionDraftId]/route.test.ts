/**
 * `DELETE /api/admin/decision-drafts/{decisionDraftId}` (`C-042`, `FEAT-007`).
 *
 * The three paths `C-042` names: a signed-out caller, a reservation another staff member holds
 * (`FORBIDDEN_ROLE`), and the release that settles with an empty body. The second-factor challenge
 * is kept distinct from a signed-out caller.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  readStaffRouteSession: vi.fn(),
  releaseDecisionReservation: vi.fn(),
  getDecisionRuntime: vi.fn(),
  decisionPortsFor: vi.fn(),
  resolveLocale: vi.fn(),
}));

vi.mock('../../../commitments/_lib/route-envelope', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../commitments/_lib/route-envelope')>();
  return { ...actual, readStaffRouteSession: mocks.readStaffRouteSession };
});

vi.mock('../../../../(admin)/admin/queue/_lib/runtime', () => ({
  getDecisionRuntime: mocks.getDecisionRuntime,
  decisionPortsFor: mocks.decisionPortsFor,
}));

vi.mock('../../../../../lib/i18n/locale', () => ({ resolveLocale: mocks.resolveLocale }));

vi.mock('@odp/domain', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@odp/domain')>();
  return { ...actual, releaseDecisionReservation: mocks.releaseDecisionReservation };
});

import { DELETE } from './route';

const DRAFT = 'dcd_01J9Z6Q7D2V4B8N0M3X5C1Z9KA';
const KEY = '3f9c2b1a-4d5e-4f6a-8b7c-9d0e1f2a3b4c';

/** A request with the idempotency key `C-001` requires. */
function request(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`http://localhost/api/admin/decision-drafts/${DRAFT}`, {
    method: 'DELETE',
    headers: { 'idempotency-key': KEY, ...headers },
  });
}

/** Calls the exported route handler the way Next does. */
function call(headers: Record<string, string> = {}): Promise<Response> {
  return DELETE(request(headers), { params: Promise.resolve({ decisionDraftId: DRAFT }) });
}

describe('DELETE /api/admin/decision-drafts/{decisionDraftId} (C-042)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.readStaffRouteSession.mockResolvedValue({
      kind: 'ready',
      staffId: 'stf_01J9Z6Q7D2V4B8N0M3X5C1Z9KA',
      role: 'response_staff',
    });
    mocks.getDecisionRuntime.mockResolvedValue({ marker: 'runtime' });
    mocks.decisionPortsFor.mockReturnValue({ marker: 'ports' });
    mocks.resolveLocale.mockResolvedValue('en-NG');
    mocks.releaseDecisionReservation.mockResolvedValue({ ok: true, released: true });
  });

  it('refuses a signed-out caller with UNAUTHENTICATED', async () => {
    mocks.readStaffRouteSession.mockResolvedValue({ kind: 'signed-out' });

    const response = await call();

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      error: {
        code: 'UNAUTHENTICATED',
        cause: 'STAFF_SESSION_REQUIRED',
        meta: { recoveryPath: '/staff/sign-in' },
      },
    });
    expect(mocks.releaseDecisionReservation).not.toHaveBeenCalled();
  });

  it('refuses a session that still owes its second factor', async () => {
    mocks.readStaffRouteSession.mockResolvedValue({ kind: 'challenge' });

    const response = await call();

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      error: { code: 'UNAUTHENTICATED', cause: 'SECOND_FACTOR_REQUIRED' },
    });
    expect(mocks.releaseDecisionReservation).not.toHaveBeenCalled();
  });

  it('answers FORBIDDEN_ROLE when another staff member holds the reservation', async () => {
    mocks.releaseDecisionReservation.mockResolvedValue({
      ok: false,
      code: 'FORBIDDEN_ROLE',
      cause: 'RESERVATION_HELD_BY_ANOTHER',
      message: 'Only the staff member holding this reservation or an operator can release it.',
      fields: {},
    });

    const response = await call();

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { code: 'FORBIDDEN_ROLE', cause: 'RESERVATION_HELD_BY_ANOTHER' },
    });
  });

  it('answers 204 with no body when the holder releases the reservation', async () => {
    const response = await call();

    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(mocks.releaseDecisionReservation).toHaveBeenCalledWith(
      expect.objectContaining({
        staffId: 'stf_01J9Z6Q7D2V4B8N0M3X5C1Z9KA',
        role: 'response_staff',
      }),
      { marker: 'ports' },
      { decisionDraftId: DRAFT, idempotencyKey: KEY },
    );
    expect(response.headers.get('ratelimit-limit')).not.toBeNull();
  });
});
