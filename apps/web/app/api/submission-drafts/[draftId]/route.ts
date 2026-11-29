/**
 * `DELETE /api/submission-drafts/{draftId}` — submission draft discard (`C-013`, `FEAT-003`,
 * `screens/06-submission-form.md`).
 *
 * The handler parses the transport, resolves the member session, hands the caller and the draft
 * identifier to `discardSubmissionDraft` and prints the `C-001` envelope. It decides no ownership
 * rule of its own: the use case answers `NOT_FOUND` for a draft that is unknown, expired or held by
 * another member, so the endpoint is never an ownership oracle (`C-013`).
 *
 * A staff session is refused by role rather than treated as signed out. A malformed correlation
 * identifier and a missing or malformed `Idempotency-Key` are refused at the boundary before the
 * session store is read.
 */
import type { NextRequest } from 'next/server';
import { discardSubmissionDraft as discardSubmissionDraftUseCase } from '@odp/domain';
import { rateLimited } from '../../../../lib/http/rate-limit';
import { readCorrelationId } from '../../../../lib/logging';
import {
  getSubmissionRuntime,
  buildSubmissionPorts,
} from '../../../(record)/submit/_lib/runtime';
import {
  boundaryFailure,
  failureResponse,
  inTransaction,
  noContentResponse,
  readIdempotencyKey,
  readMemberRouteSession,
  validationResponse,
} from '../../commitments/_lib/route-envelope';

export const dynamic = 'force-dynamic';

/** The draft identifier a request addresses. */
interface DraftContext {
  readonly params: Promise<{ readonly draftId: string }>;
}

/** Answers the discard. */
async function handleDelete(request: NextRequest, context: DraftContext): Promise<Response> {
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
        'The session could not be read, so the draft was not discarded.',
      ),
      correlationId,
    );
  }
  if (session.kind === 'staff') {
    return failureResponse(
      boundaryFailure(
        'FORBIDDEN_ROLE',
        'MEMBER_SESSION_REQUIRED',
        'A staff session has no view of a private draft.',
      ),
      correlationId,
    );
  }
  if (session.kind === 'signed-out') {
    return failureResponse(
      boundaryFailure(
        'UNAUTHENTICATED',
        'MEMBER_SESSION_REQUIRED',
        'Sign in to discard a draft.',
      ),
      correlationId,
    );
  }

  const { draftId } = await context.params;
  const runtime = await getSubmissionRuntime();
  const result = await inTransaction(
    (scope) =>
      discardSubmissionDraftUseCase(
        {
          kind: 'member',
          memberId: session.member.id,
          correlationId,
        },
        buildSubmissionPorts(
          scope,
          runtime.platform,
          session.member.id,
          session.member.locale,
          correlationId,
        ),
        { draftId, idempotencyKey: idempotency.key },
      ),
    runtime.database.db,
  );

  if (!result.ok) return failureResponse(result, correlationId);
  return noContentResponse(correlationId);
}

/** Every answer carries the `C-001` rate-limit triple, a refusal included. */
export const DELETE: (request: NextRequest, context: DraftContext) => Promise<Response> =
  rateLimited(handleDelete);
