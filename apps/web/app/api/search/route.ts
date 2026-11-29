/**
 * `GET /api/search` — in-product search (`C-038`, `FEAT-003`, `NFR-009`,
 * `screens/01-record-home.md`, `screens/08-commitment-register.md`).
 *
 * Public by contract. The handler reads the terms, the ward, the pillar, the cursor and the page size,
 * hands them to `searchSubmissions` and prints the results, the result count and the fallback path.
 * The domain queries the full-text projection over published submissions only: no draft, held text or
 * withdrawn body can reach a result.
 *
 * A degraded index is still `200`, with `results:[]`, the ward fallback path and
 * `meta.degradedReason:"SEARCH_UNAVAILABLE"`, because a search that fails is a poorer record than a
 * search that offers the ward list instead.
 */
import type { NextRequest } from 'next/server';
import { rateLimited } from '../../../lib/http/rate-limit';
import { readCorrelationId } from '../../../lib/logging';
import { getRecordRuntime, readSearch } from '../../(record)/commitments/_lib/runtime';
import {
  failureResponse,
  readResponse,
  validationResponse,
} from '../commitments/_lib/route-envelope';

export const dynamic = 'force-dynamic';

/** Answers one page of search results. */
async function handleGet(request: NextRequest): Promise<Response> {
  const correlation = readCorrelationId(request.headers);
  const correlationId = correlation.correlationId;
  if (!correlation.ok) {
    return validationResponse(
      'CORRELATION_ID_INVALID',
      'The correlation identifier is not in the contract’s form.',
      { 'X-Correlation-Id': 'PATTERN_MISMATCH' },
      correlationId,
    );
  }

  const params = request.nextUrl.searchParams;
  const runtime = await getRecordRuntime();
  const result = await readSearch(runtime, {
    ...(params.get('q') === null ? {} : { q: params.get('q') ?? '' }),
    ...(params.get('wardId') === null ? {} : { wardId: params.get('wardId') ?? '' }),
    ...(params.get('pillar') === null ? {} : { pillar: params.get('pillar') ?? '' }),
    ...(params.get('cursor') === null ? {} : { cursor: params.get('cursor') ?? '' }),
    ...(params.get('limit') === null ? {} : { limit: params.get('limit') ?? '' }),
  });

  if (!result.ok) return failureResponse(result, correlationId);

  return readResponse({
    correlationId,
    asAt: result.asAt,
    data: {
      results: result.results,
      resultCount: result.resultCount,
      fallbackPath: result.fallbackPath,
    },
    nextCursor: result.nextCursor,
    hasMore: result.hasMore,
    degraded: result.degraded,
    ...(result.degradedReason === undefined ? {} : { degradedReason: result.degradedReason }),
  });
}

/** Every answer carries the `C-001` rate-limit triple, the public read included. */
export const GET: (request: NextRequest) => Promise<Response> = rateLimited(handleGet);
