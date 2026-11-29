/**
 * `GET /api/ledger` — public ledger read (`C-025`, `FEAT-008`, `NFR-003`,
 * `screens/09-public-ledger.md`).
 *
 * Public by contract. The handler reads the ward, the month, the cursor and the page size, hands them
 * to `readPublicLedger` and prints the totals, the reconciliation note and one page of entries. The
 * domain excludes out-of-area submissions by construction, keeps a withheld row with its legal note,
 * and derives each label at read time; the handler adds nothing to those rules.
 *
 * The domain names the reconciliation sentence by catalogue key so it carries no interface copy. The
 * handler resolves that key in the requested locale before answering; a key the catalogue does not
 * hold is a defect and is refused with `SERVICE_DEGRADED` rather than printed to a reader (`C-025`).
 *
 * An empty ledger is `200` with zero totals, never `NOT_FOUND`.
 */
import type { NextRequest } from 'next/server';
import { rateLimited } from '../../../lib/http/rate-limit';
import { readCorrelationId } from '../../../lib/logging';
import { resolveLocale } from '../../../lib/i18n/locale';
import { getRecordRuntime, readLedger } from '../../(record)/commitments/_lib/runtime';
import {
  boundaryFailure,
  failureResponse,
  readResponse,
  validationResponse,
} from '../commitments/_lib/route-envelope';
import { resolveLedgerNote } from './_lib/reconciliation-note';

export const dynamic = 'force-dynamic';

/** Answers one page of the ledger. */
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
  const result = await readLedger(runtime, {
    ...(params.get('wardId') === null ? {} : { wardId: params.get('wardId') ?? '' }),
    ...(params.get('month') === null ? {} : { month: params.get('month') ?? '' }),
    ...(params.get('cursor') === null ? {} : { cursor: params.get('cursor') ?? '' }),
    ...(params.get('limit') === null ? {} : { limit: params.get('limit') ?? '' }),
  });

  if (!result.ok) return failureResponse(result, correlationId);

  const reconciliationNote = resolveLedgerNote(
    result.reconciliationNote,
    await resolveLocale(),
  );
  if (reconciliationNote === null) {
    return failureResponse(
      boundaryFailure(
        'SERVICE_DEGRADED',
        'LEDGER_NOTE_UNRESOLVED',
        'The ledger’s reconciliation note could not be resolved.',
      ),
      correlationId,
    );
  }

  return readResponse({
    correlationId,
    asAt: result.totals.asAt,
    data: {
      totals: result.totals,
      reconciliationNote,
      entries: result.entries,
    },
    nextCursor: result.nextCursor,
    hasMore: result.hasMore,
  });
}

/** Every answer carries the `C-001` rate-limit triple, the public read included. */
export const GET: (request: NextRequest) => Promise<Response> = rateLimited(handleGet);
