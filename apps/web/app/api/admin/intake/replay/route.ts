/**
 * `POST /api/admin/intake/replay` — `C-059` assisted-intake offline replay (`FEAT-004`, `FEAT-015`,
 * `NFR-008`, `screens/14-assisted-intake.md`).
 *
 * Staff session (ward_organiser). Replays a batch (≤100) queued on the device; each item idempotent
 * on `clientRecordId`, original `submittedAt` preserved, at most one submission, one item's failure
 * never fails the batch. `Idempotency-Key` required. `SERVICE_DEGRADED PRIMARY_WRITE_UNAVAILABLE`
 * keeps the batch queued. No resident name/number/media in a URL, cache key, log or event.
 */
import type { NextRequest } from 'next/server';
import { withTransaction, createFeatureFlagRepository } from '@odp/db';
import { isFeatureFlagEnabled } from '@odp/domain';
import { readCorrelationId } from '../../../../../lib/logging';
import { rateLimited } from '../../../../../lib/http/rate-limit';
import { readStaffAccess } from '../../../../../lib/staff-session/session';
import { getStaffAdminDependencies } from '../../../../../lib/staff-session/deps';
import { buildIntakePorts, replayIntakeBatch, type ReplayBatchInput } from '../../../../../lib/intake';
import { createWardRepository } from '@odp/db';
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

  const access = await readStaffAccess().catch(() => null);
  if (access === null || access.kind === 'degraded') return failureResponse(boundaryFailure('SERVICE_DEGRADED', 'SESSION_STORE_UNAVAILABLE', 'The session could not be read.'), correlationId);
  if (access.kind !== 'ready') return failureResponse(boundaryFailure(access.kind === 'challenge' ? 'FORBIDDEN_ROLE' : 'UNAUTHENTICATED', 'SECOND_FACTOR_REQUIRED', 'A satisfied staff session is required.'), correlationId);
  if (access.staff.role !== 'ward_organiser') return failureResponse(boundaryFailure('FORBIDDEN_ROLE', 'WARD_ORGANISER_REQUIRED', 'Offline replay needs a ward organiser.'), correlationId);

  const body = (await readJson(request)) as Partial<ReplayBatchInput> | null;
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
  // `release.md` kill switch: with `assisted_intake` off the queued intake does not replay either, so
  // the switch stops intake rather than only its screen.
  if (!(await isFeatureFlagEnabled({ flags: createFeatureFlagRepository(dependencies.database.db) }, 'assisted_intake'))) {
    return failureResponse(
      boundaryFailure(
        'POLICY_VIOLATION',
        'ASSISTED_INTAKE_DISABLED',
        'Assisted intake is paused just now. The batch stays queued on the device.',
      ),
      correlationId,
    );
  }
  const wardNames = createWardRepository(dependencies.database.db);
  const readWardName = async (wardId: string): Promise<string | null> => {
    try { return (await wardNames.getById(wardId))?.name ?? null; } catch { return null; }
  };

  try {
    const result = await withTransaction(async (scope) => {
      const ports = buildIntakePorts(scope, dependencies.platform, { actorId: caller.staffId, locale: 'en-NG', correlationId });
      return replayIntakeBatch(caller, ports, { batchId: typeof body.batchId === 'string' ? body.batchId : '', items: Array.isArray(body.items) ? body.items : [] }, readWardName);
    }, dependencies.database.db);
    if (!result.ok) return failureResponse(result, correlationId);
    return Response.json(
      { data: result.data, meta: { correlationId, asAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z') } },
      { status: 200, headers: { 'Cache-Control': 'no-store', 'X-Correlation-Id': correlationId } },
    );
  } catch {
    return failureResponse(boundaryFailure('SERVICE_DEGRADED', 'PRIMARY_WRITE_UNAVAILABLE', 'The batch could not be applied. It stays queued on the device; replay with the same identifiers.'), correlationId);
  }
}

export const POST: (request: NextRequest) => Promise<Response> = rateLimited(handlePost);
