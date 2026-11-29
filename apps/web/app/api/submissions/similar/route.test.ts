/**
 * `POST /api/submissions/similar` (`C-016`, `FEAT-003`, `NFR-012`).
 *
 * The route test covers the signed-out caller, the unknown ward the contract answers `NOT_FOUND`
 * for, and the suggestion that answers the deterministic fallback with its ranked candidates. It
 * never lets the sheet block publication: `blocking` is false on every success.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  readMemberRouteSession: vi.fn(),
  findSimilarSubmissions: vi.fn(),
  readSubmissionRecord: vi.fn(),
  getWardById: vi.fn(),
  getSubmissionRuntime: vi.fn(),
  buildSubmissionPorts: vi.fn(),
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
  return {
    ...actual,
    findSimilarSubmissions: mocks.findSimilarSubmissions,
    readSubmissionRecord: mocks.readSubmissionRecord,
  };
});

vi.mock('@odp/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@odp/db')>();
  return {
    ...actual,
    createWardRepository: () => ({ getById: mocks.getWardById }),
  };
});

import { POST } from './route';

const WARD = 'wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM';
const KEY = '3f9c2b1a-4d5e-4f6a-8b7c-9d0e1f2a3b4c';

/** A request carrying a draft, its ward and the required idempotency key. */
function request(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest('http://localhost/api/submissions/similar', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': KEY, ...headers },
    body: JSON.stringify({
      body: 'The borehole at Agbowo market has been dry since March.',
      wardId: WARD,
      type: 'proposal',
      pillar: 'infrastructure',
    }),
  });
}

/** Calls the exported route handler the way Next does. */
function call(headers: Record<string, string> = {}): Promise<Response> {
  return POST(request(headers));
}

describe('POST /api/submissions/similar (C-016)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.readMemberRouteSession.mockResolvedValue({
      kind: 'member',
      member: {
        id: 'mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA',
        displayName: 'Seun A.',
        identityState: 'registered',
        wardStatus: 'resolved',
        wardId: WARD,
        locale: 'en-NG',
      },
    });
    mocks.getSubmissionRuntime.mockResolvedValue({
      platform: { clock: { now: () => new Date('2026-11-18T09:35:00Z') } },
      database: { db: { marker: 'db' } },
    });
    mocks.buildSubmissionPorts.mockReturnValue({ marker: 'ports' });
    mocks.getWardById.mockResolvedValue({ id: WARD, name: 'Ward IV, Agbowo' });
    mocks.findSimilarSubmissions.mockResolvedValue({
      ok: true,
      candidates: [
        {
          submissionId: 'sub_01J9Z4P1Q2R3S4T5V6W7X8Y9ZA',
          reference: 'ODP-004102',
          body: 'Agbowo market borehole has not worked since the rains stopped.',
          backingCount: 54,
          similarityScore: 0.91,
          rank: 1,
        },
      ],
    });
    mocks.readSubmissionRecord.mockResolvedValue({
      ok: true,
      record: {
        submission: {
          status: 'awaiting_decision',
          body: 'Agbowo market borehole has not worked since the rains stopped.',
          backing: { backingCount: 54, checkedBackingCount: 21, countState: 'published' },
        },
      },
      page: { nextCursor: null, hasMore: false },
    });
  });

  it('refuses a signed-out caller with UNAUTHENTICATED', async () => {
    mocks.readMemberRouteSession.mockResolvedValue({ kind: 'signed-out' });

    const response = await call();

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      error: { code: 'UNAUTHENTICATED', cause: 'MEMBER_SESSION_REQUIRED' },
    });
    expect(mocks.findSimilarSubmissions).not.toHaveBeenCalled();
  });

  it('answers NOT_FOUND when the named ward is not in the reference', async () => {
    mocks.getWardById.mockResolvedValue(null);

    const response = await call();

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({
      error: { code: 'NOT_FOUND', cause: 'WARD_NOT_FOUND' },
    });
    expect(mocks.findSimilarSubmissions).not.toHaveBeenCalled();
  });

  it('answers the deterministic fallback with the ranked candidates', async () => {
    const response = await call();
    const body = (await response.json()) as {
      data: {
        candidates: Array<Record<string, unknown>>;
        capabilityStatus: string;
        blocking: boolean;
      };
    };

    expect(response.status).toBe(200);
    expect(body.data.capabilityStatus).toBe('fallback');
    expect(body.data.blocking).toBe(false);
    expect(body.data.candidates).toEqual([
      {
        submissionId: 'sub_01J9Z4P1Q2R3S4T5V6W7X8Y9ZA',
        reference: 'ODP-004102',
        body: 'Agbowo market borehole has not worked since the rains stopped.',
        status: 'awaiting_decision',
        backingCount: 54,
        checkedBackingCount: 21,
        similarityScore: 0.91,
        rank: 1,
      },
    ]);
  });

  it('refuses a request with no ward', async () => {
    const requestWithoutWard = new NextRequest('http://localhost/api/submissions/similar', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': KEY },
      body: JSON.stringify({ body: 'The borehole at Agbowo market has been dry since March.' }),
    });

    const response = await POST(requestWithoutWard);

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: { code: 'VALIDATION_FAILED', fields: { wardId: 'REQUIRED' } },
    });
    expect(mocks.getWardById).not.toHaveBeenCalled();
  });
});
