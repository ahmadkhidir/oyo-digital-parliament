/**
 * `GET /api/admin/decision-queue` (`C-040`, `FEAT-007`, `FEAT-008`, `screens/15-decision-queue.md`).
 *
 * The paths `C-040` names: a signed-out caller, a session that still owes its second factor, a
 * session store that cannot answer, a role the queue is not read by, a filter the use case refuses,
 * a store the queue cannot be read from, and the page that settles with the queue, its counts and
 * its answer rate. The rate-limit triple is asserted on the happy path and on a refusal.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  readStaffRouteSession: vi.fn(),
  readDecisionQueue: vi.fn(),
  getDecisionRuntime: vi.fn(),
  decisionPortsFor: vi.fn(),
  asAtNow: vi.fn(),
  resolveLocale: vi.fn(),
}));

vi.mock('../../commitments/_lib/route-envelope', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../commitments/_lib/route-envelope')>();
  return { ...actual, readStaffRouteSession: mocks.readStaffRouteSession };
});

vi.mock('../../../(admin)/admin/queue/_lib/runtime', () => ({
  asAtNow: mocks.asAtNow,
  decisionPortsFor: mocks.decisionPortsFor,
  getDecisionRuntime: mocks.getDecisionRuntime,
}));

vi.mock('../../../../lib/i18n/locale', () => ({ resolveLocale: mocks.resolveLocale }));

vi.mock('@odp/domain', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@odp/domain')>();
  return { ...actual, readDecisionQueue: mocks.readDecisionQueue };
});

import { GET } from './route';

const AS_AT = '2026-11-25T10:00:00Z';
const STAFF_ID = 'stf_01J9Z4C8D1E2F3G4H5J6K7M8NP';

/** The queue row the repository projects, including the identifier the contract does not print. */
function row(overrides: Record<string, unknown> = {}) {
  return {
    submissionId: 'sub_01J9Z6Q7D2V4B8N0M3X5C1Z9KA',
    reference: 'ODP-004821',
    ward: { id: 'wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM', name: 'Ward IV, Agbowo' },
    submittedAt: '2026-11-18T09:40:00Z',
    decisionDueAt: '2026-12-09T09:40:00Z',
    daysRemaining: 14,
    daysOverdue: null,
    status: 'awaiting_decision',
    backingCount: 55,
    checkedBackingCount: 22,
    decisionDraft: null,
    ...overrides,
  };
}

/** A read that answered one page. */
function page(overrides: Record<string, unknown> = {}) {
  return {
    ok: true,
    answerRate: {
      value: 0.86,
      period: '2026-10-01/2026-11-25',
      answeredWithin21Days: 258,
      eligible: 300,
    },
    dueTodayCount: 6,
    overdueCount: 7,
    rows: [row()],
    nextCursor: 'cur_01J9ZF1G3H5J7K9L1M3N5P7QRS',
    ...overrides,
  };
}

/** Calls the exported route handler the way Next does. */
function call(path = '/api/admin/decision-queue'): Promise<Response> {
  return GET(
    new NextRequest(`http://localhost${path}`, {
      headers: { 'x-correlation-id': 'req_01J9Z6M2V4' },
    }),
  );
}

describe('GET /api/admin/decision-queue (C-040)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.readStaffRouteSession.mockResolvedValue({
      kind: 'ready',
      staffId: STAFF_ID,
      role: 'response_staff',
    });
    mocks.getDecisionRuntime.mockResolvedValue({ marker: 'runtime' });
    mocks.decisionPortsFor.mockReturnValue({ marker: 'ports' });
    mocks.asAtNow.mockReturnValue(AS_AT);
    mocks.resolveLocale.mockResolvedValue('en-NG');
    mocks.readDecisionQueue.mockResolvedValue(page());
  });

  it('prints the queue, the counts and the answer rate in the contract envelope', async () => {
    const response = await call();
    const body = (await response.json()) as {
      data: {
        answerRate: Record<string, unknown>;
        dueTodayCount: number;
        overdueCount: number;
        rows: Record<string, unknown>[];
      };
      meta: { correlationId: string; asAt: string; degraded: boolean };
      page: { nextCursor: string; hasMore: boolean };
    };

    expect(response.status).toBe(200);
    expect(body.data.answerRate).toEqual({
      value: 0.86,
      period: '2026-10-01/2026-11-25',
      answeredWithin21Days: 258,
      eligible: 300,
    });
    expect(body.data.dueTodayCount).toBe(6);
    expect(body.data.overdueCount).toBe(7);
    expect(body.data.rows).toHaveLength(1);
    expect(body.meta).toEqual({
      correlationId: 'req_01J9Z6M2V4',
      asAt: AS_AT,
      degraded: false,
    });
    expect(body.page).toEqual({ nextCursor: 'cur_01J9ZF1G3H5J7K9L1M3N5P7QRS', hasMore: true });
    expect(response.headers.get('ratelimit-limit')).not.toBeNull();
    expect(response.headers.get('ratelimit-remaining')).not.toBeNull();
    expect(response.headers.get('ratelimit-reset')).not.toBeNull();
    expect(response.headers.get('x-correlation-id')).toBe('req_01J9Z6M2V4');
  });

  it('prints the row exactly as C-040 shapes it, reservation without the draft', async () => {
    mocks.readDecisionQueue.mockResolvedValue(
      page({
        rows: [
          row({
            decisionDraft: {
              draftId: 'dcd_01J9Z6Q7D2V4B8N0M3X5C1Z9KA',
              staffId: 'stf_01J9Z4C8D1E2F3G4H5J6K7M8NP',
              staffDisplayName: 'A. Balogun',
              reservedUntil: '2026-11-25T14:00:00Z',
            },
          }),
        ],
      }),
    );

    const response = await call();
    const body = (await response.json()) as { data: { rows: Record<string, unknown>[] } };
    const [printed] = body.data.rows;

    expect(Object.keys(printed ?? {}).sort()).toEqual([
      'backingCount',
      'checkedBackingCount',
      'daysOverdue',
      'daysRemaining',
      'decisionDraft',
      'decisionDueAt',
      'reference',
      'status',
      'submittedAt',
      'ward',
    ]);
    expect(printed?.['decisionDraft']).toEqual({
      staffId: 'stf_01J9Z4C8D1E2F3G4H5J6K7M8NP',
      staffDisplayName: 'A. Balogun',
      reservedUntil: '2026-11-25T14:00:00Z',
    });
  });

  it('opens on awaiting when the address names no state', async () => {
    await call();

    expect(mocks.readDecisionQueue).toHaveBeenCalledWith(
      { staffId: STAFF_ID, role: 'response_staff', correlationId: 'req_01J9Z6M2V4' },
      { marker: 'ports' },
      { state: 'awaiting' },
    );
  });

  it('passes every C-040 filter through to the read', async () => {
    await call(
      '/api/admin/decision-queue?wardId=wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM' +
        '&localGovernmentArea=Ibadan%20North&state=overdue&cursor=cur_01J9ZF1G3H5J7K9L1M3N5P7QRS&limit=5',
    );

    expect(mocks.readDecisionQueue).toHaveBeenCalledWith(
      expect.objectContaining({ staffId: STAFF_ID }),
      { marker: 'ports' },
      {
        state: 'overdue',
        wardId: 'wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM',
        localGovernmentArea: 'Ibadan North',
        cursor: 'cur_01J9ZF1G3H5J7K9L1M3N5P7QRS',
        limit: '5',
      },
    );
  });

  it('reads the queue for an operator as well as response staff', async () => {
    mocks.readStaffRouteSession.mockResolvedValue({
      kind: 'ready',
      staffId: STAFF_ID,
      role: 'operator',
    });

    const response = await call();

    expect(response.status).toBe(200);
    expect(mocks.readDecisionQueue).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'operator' }),
      { marker: 'ports' },
      { state: 'awaiting' },
    );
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
    expect(mocks.readDecisionQueue).not.toHaveBeenCalled();
  });

  it('refuses a session that still owes its second factor', async () => {
    mocks.readStaffRouteSession.mockResolvedValue({ kind: 'challenge' });

    const response = await call();

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      error: {
        code: 'UNAUTHENTICATED',
        cause: 'SECOND_FACTOR_REQUIRED',
        meta: { recoveryPath: '/staff/2fa' },
      },
    });
    expect(mocks.readDecisionQueue).not.toHaveBeenCalled();
  });

  it('answers SERVICE_DEGRADED when the session store cannot answer', async () => {
    mocks.readStaffRouteSession.mockResolvedValue({ kind: 'degraded' });

    const response = await call();

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      error: { code: 'SERVICE_DEGRADED', cause: 'SESSION_STORE_UNAVAILABLE' },
    });
    expect(mocks.readDecisionQueue).not.toHaveBeenCalled();
  });

  it('answers FORBIDDEN_ROLE for a role the queue is not read by', async () => {
    mocks.readStaffRouteSession.mockResolvedValue({
      kind: 'ready',
      staffId: STAFF_ID,
      role: 'moderator',
    });

    const response = await call();

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { code: 'FORBIDDEN_ROLE', cause: 'DECISION_QUEUE_REQUIRES_RESPONSE_STAFF' },
    });
    expect(mocks.readDecisionQueue).not.toHaveBeenCalled();
    expect(response.headers.get('ratelimit-limit')).not.toBeNull();
  });

  it('prints the use case’s filter refusal with its field map', async () => {
    mocks.readDecisionQueue.mockResolvedValue({
      ok: false,
      code: 'VALIDATION_FAILED',
      cause: 'DECISION_QUEUE_QUERY_INVALID',
      message: 'Check the queue filters and try again.',
      fields: { state: 'ENUM_MISMATCH' },
    });

    const response = await call('/api/admin/decision-queue?state=later');

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: {
        code: 'VALIDATION_FAILED',
        cause: 'DECISION_QUEUE_QUERY_INVALID',
        fields: { state: 'ENUM_MISMATCH' },
      },
    });
    expect(mocks.readDecisionQueue).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      state: 'later',
    });
  });

  it('refuses a correlation identifier outside the contract’s pattern', async () => {
    const response = await GET(
      new NextRequest('http://localhost/api/admin/decision-queue', {
        headers: { 'x-correlation-id': 'not-a-request-id' },
      }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: {
        code: 'VALIDATION_FAILED',
        cause: 'CORRELATION_ID_INVALID',
        fields: { 'X-Correlation-Id': 'PATTERN_MISMATCH' },
      },
    });
    expect(mocks.readDecisionQueue).not.toHaveBeenCalled();
    expect(response.headers.get('ratelimit-limit')).not.toBeNull();
  });

  it('answers SERVICE_DEGRADED when the queue cannot be read', async () => {
    mocks.readDecisionQueue.mockResolvedValue({
      ok: false,
      code: 'SERVICE_DEGRADED',
      cause: 'DECISION_QUEUE_UNAVAILABLE',
      message:
        'The queue could not be read. The last successful read and its time are shown instead.',
      fields: {},
    });

    const response = await call();

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      error: { code: 'SERVICE_DEGRADED', cause: 'DECISION_QUEUE_UNAVAILABLE' },
    });
    expect(response.headers.get('ratelimit-limit')).not.toBeNull();
  });
});
