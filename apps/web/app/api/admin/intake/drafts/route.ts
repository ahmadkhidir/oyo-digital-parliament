/**
 * `POST /api/admin/intake/drafts` — `C-095` assisted-intake draft create/resume (`FEAT-004`, `FEAT-015`,
 * `NFR-008`, `NFR-027`, `screens/14-assisted-intake.md`).
 *
 * Staff session (ward_organiser). Parses, authorises, validates, calls the intake use case, returns
 * the shared `C-001` envelope. No rendering, no business rule invented. No resident name, number or
 * media enters a URL, cache key, log or event. `Idempotency-Key` required; idempotent on
 * `clientRecordId`.
 */
import type { NextRequest } from 'next/server';
import { withTransaction } from '@odp/db';
import { readCorrelationId } from '../../../../../lib/logging';
import { rateLimited } from '../../../../../lib/http/rate-limit';
import { readStaffAccess } from '../../../../../lib/staff-session/session';
import { getStaffAdminDependencies } from '../../../../../lib/staff-session/deps';
import { buildIntakePorts, reserveIntakeDraft } from '../../../../../lib/intake';
import { readIdempotencyKey, validationResponse, failureResponse, boundaryFailure } from '../../../commitments/_lib/route-envelope';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

async function readJson(request: NextRequest): Promise<unknown> {
  try { return await request.json(); } catch { return null; }
}

async function handlePost(request: NextRequest): Promise<Response> {
  const correlation = readCorrelationId(request.headers);
  const correlationId = correlation.correlationId;
  if (!correlation.ok) return validationResponse('CORRELATION_ID_INVALID', 'The correlation identifier is not in the contract’s form.', { 'X-Correlation-Id': 'PATTERN_MISMATCH' }, correlationId);

  const idempotency = readIdempotencyKey(request.headers);
  if (!idempotency.ok) return validationResponse(idempotency.cause, idempotency.message, idempotency.fields, correlationId);

  // staff session + ward organiser + second factor
  const access = await readStaffAccess().catch(() => null);
  if (access === null || access.kind === 'degraded') return failureResponse(boundaryFailure('SERVICE_DEGRADED', 'SESSION_STORE_UNAVAILABLE', 'The session could not be read.'), correlationId);
  if (access.kind !== 'ready') return failureResponse(boundaryFailure(access.kind === 'challenge' ? 'FORBIDDEN_ROLE' : 'UNAUTHENTICATED', 'SECOND_FACTOR_REQUIRED', 'A satisfied staff session is required.'), correlationId);
  if (access.staff.role !== 'ward_organiser') return failureResponse(boundaryFailure('FORBIDDEN_ROLE', 'WARD_ORGANISER_REQUIRED', 'Assisted intake needs a ward organiser.'), correlationId);

  const body = (await readJson(request)) as Record<string, unknown> | null;
  if (body === null || typeof body !== 'object') return validationResponse('BODY_MALFORMED', 'The request body is not valid.', { body: 'REQUIRED' }, correlationId);

  const caller = {
    kind: 'staff' as const,
    staffId: access.staff.id,
    role: 'ward_organiser',
    secondFactorSatisfied: access.staff.secondFactorSatisfied && access.staff.secondFactorEnrolled,
    authorisedWardIds: access.staff.authorisedWardIds,
    correlationId,
  };

  const dependencies = await getStaffAdminDependencies();
  try {
    const result = await withTransaction(async (scope) => {
      const ports = buildIntakePorts(scope, dependencies.platform, { actorId: caller.staffId, locale: 'en-NG', correlationId });
      return reserveIntakeDraft(caller, ports, {
        clientRecordId: typeof body['clientRecordId'] === 'string' ? body['clientRecordId'] : '',
        wardId: typeof body['wardId'] === 'string' ? body['wardId'] : '',
        resident: body['resident'],
      });
    }, dependencies.database.db);
    if (!result.ok) return failureResponse(result, correlationId);
    return Response.json(
      { data: result.data, meta: { correlationId, asAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'), idempotentReplay: result.idempotentReplay } },
      { status: result.status, headers: { 'Cache-Control': 'no-store', 'X-Correlation-Id': correlationId } },
    );
  } catch {
    return failureResponse(boundaryFailure('SERVICE_DEGRADED', 'PRIMARY_WRITE_UNAVAILABLE', 'The draft could not be saved. The intake stays queued; retry with the same identifier.'), correlationId);
  }
}

export const POST: (request: NextRequest) => Promise<Response> = rateLimited(handlePost);
