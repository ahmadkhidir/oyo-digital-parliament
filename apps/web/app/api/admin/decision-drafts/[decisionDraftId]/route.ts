/**
 * `DELETE /api/admin/decision-drafts/{decisionDraftId}` — decision reservation release (`C-042`,
 * `FEAT-007`, `screens/16-decision-composer.md`).
 *
 * The handler resolves the staff session and its second factor, hands the caller and the draft
 * identifier to `releaseDecisionReservation`, and answers `204`. The use case decides ownership:
 * only the holder or an operator may release the case, and a draft that has expired or been
 * published is `NOT_FOUND` rather than a conflict (`C-042`).
 *
 * The reservation's draft text is discarded by the use case; the handler never reads it.
 */
import type { NextRequest } from 'next/server';
import { releaseDecisionReservation } from '@odp/domain';
import { rateLimited } from '../../../../../lib/http/rate-limit';
import { resolveLocale } from '../../../../../lib/i18n/locale';
import { readCorrelationId } from '../../../../../lib/logging';
import {
  decisionPortsFor,
  getDecisionRuntime,
} from '../../../../(admin)/admin/queue/_lib/runtime';
import {
  boundaryFailure,
  failureResponse,
  noContentResponse,
  readIdempotencyKey,
  readStaffRouteSession,
  validationResponse,
} from '../../../commitments/_lib/route-envelope';

export const dynamic = 'force-dynamic';

/** The decision draft a request addresses. */
interface DecisionDraftContext {
  readonly params: Promise<{ readonly decisionDraftId: string }>;
}

/** Answers the release. */
async function handleDelete(
  request: NextRequest,
  context: DecisionDraftContext,
): Promise<Response> {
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

  const session = await readStaffRouteSession();
  if (session.kind === 'degraded') {
    return failureResponse(
      boundaryFailure(
        'SERVICE_DEGRADED',
        'SESSION_STORE_UNAVAILABLE',
        'The session could not be read, so the reservation was not released.',
      ),
      correlationId,
    );
  }
  if (session.kind === 'challenge') {
    return failureResponse(
      boundaryFailure(
        'UNAUTHENTICATED',
        'SECOND_FACTOR_REQUIRED',
        'Confirm your second factor before releasing a reservation.',
        {},
        { recoveryPath: '/staff/2fa' },
      ),
      correlationId,
    );
  }
  if (session.kind === 'signed-out') {
    return failureResponse(
      boundaryFailure(
        'UNAUTHENTICATED',
        'STAFF_SESSION_REQUIRED',
        'Sign in to release a reservation.',
        {},
        { recoveryPath: '/staff/sign-in' },
      ),
      correlationId,
    );
  }
  if (session.role !== 'response_staff' && session.role !== 'operator') {
    return failureResponse(
      boundaryFailure(
        'FORBIDDEN_ROLE',
        'RESERVATION_RELEASE_REQUIRES_RESPONSE_STAFF',
        'Only response staff or an operator can release a reservation.',
      ),
      correlationId,
    );
  }

  const { decisionDraftId } = await context.params;
  const runtime = await getDecisionRuntime();
  const locale = await resolveLocale();
  const result = await releaseDecisionReservation(
    { staffId: session.staffId, role: session.role, correlationId },
    decisionPortsFor(runtime, locale),
    { decisionDraftId, idempotencyKey: idempotency.key },
  );

  if (!result.ok) return failureResponse(result, correlationId);
  return noContentResponse(correlationId);
}

/** Every answer carries the `C-001` rate-limit triple, a role refusal included. */
export const DELETE: (
  request: NextRequest,
  context: DecisionDraftContext,
) => Promise<Response> = rateLimited(handleDelete);
