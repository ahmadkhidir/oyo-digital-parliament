/**
 * In-product search (`C-038`, `FEAT-003`, `NFR-009`).
 */
import { describe, expect, it } from 'vitest';
import { createReportingHarness, FAKE_NOW } from '../fakes.ts';
import { searchSubmissions } from './search-submissions.ts';

const caller = { kind: 'public' as const };

describe('searchSubmissions', () => {
  it('derives a title from the published words and returns the ranked results', async () => {
    const harness = createReportingHarness({
      search: {
        resultCount: 1,
        results: [
          {
            reference: 'ODP-004821',
            body: 'Borehole at Agbowo market has been dry since March. Residents walk to Bodija.',
            snippet: '…has been dry since March…',
            pillar: 'infrastructure',
            wardId: 'wrd_0001',
            status: 'decided',
            rank: 0.83,
          },
        ],
      },
    });

    const result = await searchSubmissions(caller, harness.ports, {
      q: ' borehole ',
      wardId: 'wrd_0001',
      pillar: 'infrastructure',
      limit: 10,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.results[0]).toEqual({
      reference: 'ODP-004821',
      title: 'Borehole at Agbowo market has been dry since March',
      snippet: '…has been dry since March…',
      pillar: 'infrastructure',
      wardId: 'wrd_0001',
      status: 'decided',
      rank: 0.83,
    });
    expect(result.resultCount).toBe(1);
    expect(result.fallbackPath).toBeNull();
    expect(result.degraded).toBe(false);
    expect(result.asAt).toBe(FAKE_NOW);
    expect(harness.searchQueries[0]).toMatchObject({
      q: 'borehole',
      wardId: 'wrd_0001',
      pillar: 'infrastructure',
      limit: 10,
    });
  });

  it('requires a term and refuses one that cannot match', async () => {
    const harness = createReportingHarness();
    expect(await searchSubmissions(caller, harness.ports, {})).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { q: 'REQUIRED' },
    });
    expect(await searchSubmissions(caller, harness.ports, { q: '   ' })).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { q: 'REQUIRED' },
    });
    expect(await searchSubmissions(caller, harness.ports, { q: 'a' })).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { q: 'TOO_SHORT' },
    });
    expect(harness.searchQueries).toHaveLength(0);
  });

  it('answers a degraded index with no results and a ward fallback', async () => {
    const harness = createReportingHarness({ searchUnavailable: true });
    const result = await searchSubmissions(caller, harness.ports, {
      q: 'borehole',
      wardId: 'wrd_0001',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.results).toEqual([]);
    expect(result.resultCount).toBe(0);
    expect(result.fallbackPath).toBe('/wards/wrd_0001');
    expect(result.degraded).toBe(true);
    expect(result.degradedReason).toBe('SEARCH_UNAVAILABLE');
  });

  it('falls back to the ward list when no ward was named', async () => {
    const harness = createReportingHarness({ searchUnavailable: true });
    const result = await searchSubmissions(caller, harness.ports, { q: 'borehole' });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.fallbackPath).toBe('/wards');
  });
});
