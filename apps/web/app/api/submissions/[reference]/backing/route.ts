/**
 * `DELETE /api/submissions/{reference}/backing` — backing withdrawal (`C-018`, `FEAT-005`,
 * `screens/07-submission-detail.md`).
 *
 * The handler parses the transport, resolves the member session, hands the caller and the public
 * reference to `withdrawBacking` and prints the contract's envelope. The use case sets the row to
 * `withdrawn`, never deletes it, and recalculates the published count; the handler republishes only
 * the count fields `C-018` names.
 *
 * `NOT_FOUND` covers a submission that does not exist and a member with no active backing on it.
 * `CONFLICT_ALREADY_DECIDED` with `cause:"BACKING_ALREADY_WITHDRAWN"` is the second withdrawal.
 */
import type { NextRequest } from 'next/server';
import { toIsoSeconds, withdrawBacking as withdrawBackingUseCase } from '@odp/domain';
import { rateLimited } from '../../../../../lib/http/rate-limit';
import { readCorrelationId } from '../../../../../lib/logging';
import { buildBackingPorts, getSubmissionRuntime } from '../../../../(record)/submit/_lib/runtime';
import {
  boundaryFailure,
  failureResponse,
  inTransaction,
  readIdempotencyKey,
  readMemberRouteSession,
  validationResponse,
  writeResponse,
} from '../../../commitments/_lib/route-envelope';

export const dynamic = 'force-dynamic';

/** The submission reference a request addresses. */
interface BackingContext {
  readonly params: Promise<{ readonly reference: string }>;
}

/** Answers the withdrawal. */
async function handleDelete(request: NextRequest, context: BackingContext): Promise<Response> {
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

  const idempotency = readIdempotencyKey(request.headers);
  if (!idempotency.ok) {
    return validationResponse(
      idempotency.cause,
      idempotency.message,
      idempotency.fields,
      correlationId,
    );
  }

  const session = await readMemberRouteSession();
  if (session.kind === 'degraded') {
    return failureResponse(
      boundaryFailure(
        'SERVICE_DEGRADED',
        'SESSION_STORE_UNAVAILABLE',
        'The session could not be read, so nothing was withdrawn.',
      ),
      correlationId,
    );
  }
  if (session.kind === 'staff') {
    return failureResponse(
      boundaryFailure(
        'FORBIDDEN_ROLE',
        'MEMBER_SESSION_REQUIRED',
        'A backing belongs to a member session, not a staff one.',
      ),
      correlationId,
    );
  }
  if (session.kind === 'signed-out') {
    return failureResponse(
      boundaryFailure('UNAUTHENTICATED', 'MEMBER_SESSION_REQUIRED', 'Sign in to withdraw a backing.'),
      correlationId,
    );
  }

  const { reference } = await context.params;
  const runtime = await getSubmissionRuntime();
  const result = await inTransaction(
    (scope) =>
      withdrawBackingUseCase(
        {
          kind: 'member',
          memberId: session.member.id,
          correlationId,
        },
        buildBackingPorts(
          scope,
          runtime.platform,
          session.member.id,
          session.member.locale,
          correlationId,
        ),
        { reference, idempotencyKey: idempotency.key },
      ),
    runtime.database.db,
  );

  if (!result.ok) return failureResponse(result, correlationId);

  return writeResponse({
    correlationId,
    asAt: toIsoSeconds(runtime.platform.clock.now()),
    data: {
      backing: { id: result.backing.id, state: result.backing.state },
      counts: {
        backingCount: result.counts.backingCount,
        checkedBackingCount: result.counts.checkedBackingCount,
        countState: result.counts.countState,
      },
    },
  });
}

/** Every answer carries the `C-001` rate-limit triple, a refusal included. */
export const DELETE: (request: NextRequest, context: BackingContext) => Promise<Response> =
  rateLimited(handleDelete);
