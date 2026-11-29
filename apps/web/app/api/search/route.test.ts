/**
 * `GET /api/search` (`C-038`, `FEAT-003`, `NFR-009`).
 *
 * The route test covers a normal result page, the degraded index that is still `200` with the ward
 * fallback, and the domain's `q` refusal.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  getRecordRuntime: vi.fn(),
  readSearch: vi.fn(),
}));

vi.mock('../../(record)/commitments/_lib/runtime', () => ({
  getRecordRuntime: mocks.getRecordRuntime,
  readSearch: mocks.readSearch,
}));

import { GET } from './route';

describe('GET /api/search (C-038)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getRecordRuntime.mockResolvedValue({ marker: 'runtime' });
    mocks.readSearch.mockResolvedValue({
      ok: true,
      asAt: '2026-11-18T09:14:00Z',
      results: [
        {
          reference: 'ODP-004821',
          title: 'Borehole at Agbowo market',
          snippet: '…has been dry since March…',
          pillar: 'infrastructure',
          wardId: 'wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM',
          status: 'decided',
          rank: 0.83,
        },
      ],
      resultCount: 1,
      fallbackPath: null,
      degraded: false,
      nextCursor: null,
      hasMore: false,
    });
  });

  it('prints the results, the count and the page', async () => {
    const response = await GET(new NextRequest('http://localhost/api/search?q=borehole'));
    const body = (await response.json()) as {
      data: { results: unknown[]; resultCount: number; fallbackPath: string | null };
      meta: { asAt: string; degraded: boolean };
    };

    expect(response.status).toBe(200);
    expect(body.data.resultCount).toBe(1);
    expect(body.data.results).toHaveLength(1);
    expect(body.data.fallbackPath).toBeNull();
    expect(body.meta).toMatchObject({ asAt: '2026-11-18T09:14:00Z', degraded: false });
    expect(mocks.readSearch).toHaveBeenCalledWith(
      { marker: 'runtime' },
      expect.objectContaining({ q: 'borehole' }),
    );
  });

  it('answers a degraded index with the ward fallback and no results', async () => {
    mocks.readSearch.mockResolvedValue({
      ok: true,
      asAt: '2026-11-18T09:14:00Z',
      results: [],
      resultCount: 0,
      fallbackPath: '/wards/wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM',
      degraded: true,
      degradedReason: 'SEARCH_UNAVAILABLE',
      nextCursor: null,
      hasMore: false,
    });

    const response = await GET(new NextRequest('http://localhost/api/search?q=borehole'));
    const body = (await response.json()) as {
      data: { results: unknown[]; fallbackPath: string | null };
      meta: { degraded: boolean; degradedReason?: string };
    };

    expect(response.status).toBe(200);
    expect(body.data.results).toEqual([]);
    expect(body.data.fallbackPath).toBe('/wards/wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM');
    expect(body.meta).toMatchObject({ degraded: true, degradedReason: 'SEARCH_UNAVAILABLE' });
  });

  it('answers the domain’s q refusal with its field map', async () => {
    mocks.readSearch.mockResolvedValue({
      ok: false,
      code: 'VALIDATION_FAILED',
      cause: 'SEARCH_QUERY_INVALID',
      message: 'That search cannot be run as sent.',
      fields: { q: 'REQUIRED' },
    });

    const response = await GET(new NextRequest('http://localhost/api/search'));

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: { code: 'VALIDATION_FAILED', fields: { q: 'REQUIRED' } },
    });
  });
});
