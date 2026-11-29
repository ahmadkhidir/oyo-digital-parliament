/**
 * `GET /api/commitments` (`C-024`, `FEAT-007`, `NFR-001`).
 *
 * The register is public: the route test covers the envelope the handler prints, the domain's query
 * refusal with its field map, and the transport refusal for a malformed correlation identifier.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  getRecordRuntime: vi.fn(),
  readRegister: vi.fn(),
}));

vi.mock('../../(record)/commitments/_lib/runtime', () => ({
  getRecordRuntime: mocks.getRecordRuntime,
  readRegister: mocks.readRegister,
}));

import { GET } from './route';

/** Calls the exported route handler the way Next does. */
function call(url = 'http://localhost/api/commitments'): Promise<Response> {
  return GET(new NextRequest(url));
}

const TOTALS = {
  committed: 41,
  delivered: 12,
  slipped: 5,
  dropped: 3,
  asAt: '2026-11-25T12:00:00Z',
};

describe('GET /api/commitments (C-024)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getRecordRuntime.mockResolvedValue({ marker: 'runtime' });
    mocks.readRegister.mockResolvedValue({
      ok: true,
      totals: TOTALS,
      resultCount: 1,
      commitments: [
        {
          id: 'com_01J9ZB2D4E6F8G1H3J5K7L9MNP',
          reference: 'ODP-004821',
          pillar: 'infrastructure',
          owner: 'Director, Water Resources, Ibadan North',
          costBand: '5m_to_20m',
          targetDate: '2027-03-31',
          status: 'committed',
          statusReason: null,
          withdrawnByAuthor: false,
          ward: { id: 'wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM', name: 'Ward IV, Agbowo' },
          updatedAt: '2026-11-25T12:00:00Z',
        },
      ],
      ledgerPath: '/declined',
      nextCursor: null,
      hasMore: false,
    });
  });

  it('refuses a malformed correlation identifier before reading the register', async () => {
    const response = await GET(
      new NextRequest('http://localhost/api/commitments', {
        headers: { 'x-correlation-id': 'not-a-correlation' },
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
    expect(mocks.readRegister).not.toHaveBeenCalled();
  });

  it('prints the register’s totals, rows, ledger path and page', async () => {
    const response = await call('http://localhost/api/commitments?pillar=infrastructure');
    const body = (await response.json()) as {
      data: {
        totals: typeof TOTALS;
        resultCount: number;
        commitments: unknown[];
        ledgerPath: string;
      };
      meta: { asAt: string; degraded: boolean };
      page: { nextCursor: string | null; hasMore: boolean };
    };

    expect(response.status).toBe(200);
    expect(body.data.totals).toEqual(TOTALS);
    expect(body.data.resultCount).toBe(1);
    expect(body.data.commitments).toHaveLength(1);
    expect(body.data.ledgerPath).toBe('/declined');
    expect(body.meta).toMatchObject({ asAt: TOTALS.asAt, degraded: false });
    expect(body.page).toEqual({ nextCursor: null, hasMore: false });
    expect(mocks.readRegister).toHaveBeenCalledWith(
      { marker: 'runtime' },
      expect.objectContaining({ pillar: 'infrastructure' }),
    );
  });

  it('answers the domain’s query refusal with its field map', async () => {
    mocks.readRegister.mockResolvedValue({
      ok: false,
      code: 'VALIDATION_FAILED',
      cause: 'COMMITMENT_REGISTER_QUERY_INVALID',
      message: 'One of the register filters cannot be used as sent.',
      fields: { limit: 'OUT_OF_BAND' },
    });

    const response = await call('http://localhost/api/commitments?limit=500');

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: {
        code: 'VALIDATION_FAILED',
        cause: 'COMMITMENT_REGISTER_QUERY_INVALID',
        fields: { limit: 'OUT_OF_BAND' },
      },
    });
  });
});
