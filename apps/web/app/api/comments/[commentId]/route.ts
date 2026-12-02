/**
 * `DELETE /api/comments/{commentId}` — comment withdrawal by its author (`C-020`, `FEAT-006`,
 * `screens/07-submission-detail.md`).
 *
 * The handler parses the transport, requires the member session the contract names, hands the
 * caller and the comment identifier to `withdrawComment` and prints the `C-020` envelope. The use
 * case re-reads the comment and decides every rule: another member's comment answers
 * `FORBIDDEN_ROLE`, a removed or already-withdrawn one answers `CONFLICT_ALREADY_DECIDED`, and an
 * open legal review answers `LEGAL_HOLD` with the date it is next reviewed.
 *
 * Withdrawal is a state change, never a delete: the text stays on the row because the moderation and
 * legal record depend on it, and the replies beneath it remain readable. The answer carries the
 * withdrawn row and how many later comments remain.
 *
 * The answer carries the `C-001` rate-limit triple, and `Idempotency-Key` is required on every
 * state-changing call, so a replay returns the recorded answer instead of a second withdrawal.
 */
import type { NextRequest } from 'next/server';
import { toIsoSeconds, withdrawComment as withdrawCommentUseCase } from '@odp/domain';
import { rateLimited } from '../../../../lib/http/rate-limit';
import { readCorrelationId } from '../../../../lib/logging';
import { buildDiscoursePorts } from '../../../(record)/s/[reference]/_lib/discourse';
import { getDetailRuntime } from '../../../(record)/s/[reference]/_lib/runtime';
import {
  boundaryFailure,
  failureResponse,
  inTransaction,
  readIdempotencyKey,
  readMemberRouteSession,
  validationResponse,
  writeResponse,
} from '../../commitments/_lib/route-envelope';

export const dynamic = 'force-dynamic';

/** The comment a request addresses. */
interface CommentContext {
  readonly params: Promise<{ readonly commentId: string }>;
}

/** Answers the withdrawal. */
async function handleDelete(request: NextRequest, context: CommentContext): Promise<Response> {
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
        'A comment belongs to a member session, not a staff one.',
      ),
      correlationId,
    );
  }
  if (session.kind === 'signed-out') {
    return failureResponse(
      boundaryFailure('UNAUTHENTICATED', 'MEMBER_SESSION_REQUIRED', 'Sign in to withdraw a comment.'),
      correlationId,
    );
  }

  const { commentId } = await context.params;
  const runtime = await getDetailRuntime();
  const result = await inTransaction(
    (scope) =>
      withdrawCommentUseCase(
        {
          kind: 'member',
          memberId: session.member.id,
          correlationId,
        },
        buildDiscoursePorts(
          scope,
          runtime.platform,
          session.member.id,
          session.member.locale,
          correlationId,
        ),
        { commentId, idempotencyKey: idempotency.key },
      ),
    runtime.database.db,
  );

  if (!result.ok) return failureResponse(result, correlationId);

  return writeResponse({
    correlationId,
    asAt: toIsoSeconds(runtime.platform.clock.now()),
    data: {
      comment: { id: result.comment.id, status: result.comment.status },
      repliesRetained: result.repliesRetained,
    },
  });
}

/** Every answer carries the `C-001` rate-limit triple, a refusal included. */
export const DELETE: (request: NextRequest, context: CommentContext) => Promise<Response> =
  rateLimited(handleDelete);
