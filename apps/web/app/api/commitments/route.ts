/**
 * `GET /api/commitments` — commitment register read (`C-024`, `FEAT-007`, `NFR-001`,
 * `screens/08-commitment-register.md`).
 *
 * Public by contract. The handler reads the six query parameters, hands them to the domain's
 * `readCommitmentRegister` and prints the register's totals, the filtered count, one page of rows and
 * the ledger path. No filter removes the ledger link or hides a status; the domain enforces that.
 *
 * A degraded store answers `SERVICE_DEGRADED` with the instant of the last figure the caller may
 * show, so a stale total is never printed without its date.
 */
import type { NextRequest } from 'next/server';
import { rateLimited } from '../../../lib/http/rate-limit';
import { readCorrelationId } from '../../../lib/logging';
import { getRecordRuntime, readRegister } from '../../(record)/commitments/_lib/runtime';
import {
  failureResponse,
  readResponse,
  validationResponse,
} from './_lib/route-envelope';

export const dynamic = 'force-dynamic';

/** Answers one page of the register. */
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
  const result = await readRegister(runtime, {
    ...(params.get('wardId') === null ? {} : { wardId: params.get('wardId') ?? '' }),
    ...(params.get('localGovernmentArea') === null
      ? {}
      : { localGovernmentArea: params.get('localGovernmentArea') ?? '' }),
    ...(params.get('pillar') === null ? {} : { pillar: params.get('pillar') ?? '' }),
    ...(params.get('status') === null ? {} : { status: params.get('status') ?? '' }),
    ...(params.get('cursor') === null ? {} : { cursor: params.get('cursor') ?? '' }),
    ...(params.get('limit') === null ? {} : { limit: params.get('limit') ?? '' }),
  });

  if (!result.ok) return failureResponse(result, correlationId);

  return readResponse({
    correlationId,
    asAt: result.totals.asAt,
    data: {
      totals: result.totals,
      resultCount: result.resultCount,
      commitments: result.commitments,
      ledgerPath: result.ledgerPath,
    },
    nextCursor: result.nextCursor,
    hasMore: result.hasMore,
  });
}

/** Every answer carries the `C-001` rate-limit triple, the public read included. */
export const GET: (request: NextRequest) => Promise<Response> = rateLimited(handleGet);
