/**
 * In-product search across published submissions (`C-038`; `FEAT-003`, `NFR-009`).
 *
 * The query runs over the derived full-text projection, which holds only a published submission's own
 * words: no draft, no held text, no withdrawn body can reach a result. When the index cannot be read
 * the answer is still a success with no results and a ward fallback, because a search that fails is a
 * poorer record than a search that offers the ward list instead (`C-038`).
 */
import type {
  ReportingCaller,
  ReportingFailure,
  SearchPage,
  SearchResultRow,
} from '../entities.ts';
import {
  REPORTING_DEFAULT_LIMIT,
  readReportingLimit,
  readPillarFilter,
  readReportingCursor,
  readSearchQuery,
  readWardFilter,
  searchFallbackPath,
  titleFromBody,
  toIsoSeconds,
} from '../policies.ts';
import type { ReportingPorts } from '../ports.ts';
import { allRead, queryFailure } from '../support.ts';

/** The `C-038` request. */
export interface SearchSubmissionsInput {
  readonly q?: string;
  readonly wardId?: string;
  readonly pillar?: string;
  readonly cursor?: string;
  readonly limit?: number | string;
}

/** The `C-038` answer, or the refusal that stopped it. */
export type SearchSubmissionsResult =
  | ({ readonly ok: true; readonly asAt: string } & SearchPage)
  | ReportingFailure;

/**
 * Searches the published record.
 *
 * @param caller - Public, member or staff; search is public either way.
 * @param deps - The search, ward and clock ports.
 * @param input - The terms, the filters and the page.
 */
export async function searchSubmissions(
  caller: ReportingCaller,
  deps: ReportingPorts,
  input: SearchSubmissionsInput,
): Promise<SearchSubmissionsResult> {
  void caller.correlationId;

  const query = readSearchQuery(input.q);
  const limit = readReportingLimit(input.limit);
  const pillar = readPillarFilter(input.pillar);
  const ward = readWardFilter(input.wardId);
  if (!allRead([query, limit, pillar, ward])) {
    return queryFailure(
      'SEARCH_QUERY_INVALID',
      'That search cannot be run as sent.',
      [query, limit, pillar, ward],
    );
  }

  const at = toIsoSeconds(deps.clock.now());
  const wardId = ward.ok && ward.value !== null ? ward.value : null;
  const cursor = readReportingCursor(input.cursor);

  let read: Awaited<ReturnType<ReportingPorts['search']['search']>>;
  try {
    read = await deps.search.search({
      // The reading above refused every non-string; this branch only runs when it succeeded.
      q: query.ok ? query.value : '',
      ...(wardId === null ? {} : { wardId }),
      ...(pillar.ok && pillar.value !== null ? { pillar: pillar.value } : {}),
      ...(cursor === null ? {} : { cursor }),
      limit: limit.ok ? limit.value : REPORTING_DEFAULT_LIMIT,
    });
  } catch {
    // `C-038`: a degraded index is a successful answer with the ward fallback and no results.
    return {
      ok: true,
      asAt: at,
      results: [],
      resultCount: 0,
      fallbackPath: searchFallbackPath(wardId),
      degraded: true,
      degradedReason: 'SEARCH_UNAVAILABLE',
      nextCursor: null,
      hasMore: false,
    };
  }

  const results: SearchResultRow[] = read.results.map((row) => ({
    reference: row.reference,
    title: titleFromBody(row.body),
    snippet: row.snippet,
    pillar: row.pillar,
    ...(row.wardId === undefined ? {} : { wardId: row.wardId }),
    status: row.status,
    rank: row.rank,
  }));

  return {
    ok: true,
    asAt: at,
    results,
    resultCount: read.resultCount,
    fallbackPath: null,
    degraded: false,
    nextCursor: read.nextCursor,
    hasMore: read.hasMore,
  };
}
