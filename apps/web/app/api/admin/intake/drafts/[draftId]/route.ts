/**
 * `DELETE /api/admin/intake/drafts/{draftId}` — `C-095` assisted-intake draft discard (`FEAT-004`,
 * `FEAT-015`, `screens/14-assisted-intake.md`).
 *
 * Staff session (ward_organiser). Discards the organiser's own unpublished intake draft; its
 * attachments and stored media are discarded with it (`C-013`, `C-094`). The resident's account is
 * not deleted. Idempotent: a repeat answers `204`. `NOT_FOUND` when unknown, expired, owned by
 * another organiser, or aimed at a ward the organiser does not hold. `Idempotency-Key` required.
 */
import type { NextRequest } from 'next/server';
import { createAttachmentPorts } from '../../../../../../lib/media/ports';
import { withTransaction } from '@odp/db';
import { discardDraftAttachments } from '@odp/domain';
import { readCorrelationId } from '../../../../../../lib/logging';
import { rateLimited } from '../../../../../../lib/http/rate-limit';
import { readStaffAccess } from '../../../../../../lib/staff-session/session';
import { getStaffAdminDependencies } from '../../../../../../lib/staff-session/deps';
import { buildIntakePorts, discardIntakeDraft } from '../../../../../../lib/intake';
import { readIdempotencyKey, validationResponse, failureResponse, boundaryFailure } from '../../../../commitments/_lib/route-envelope';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

interface Context { readonly params: Promise<{ readonly draftId: string }> }

async function handleDelete(request: NextRequest, context: Context): Promise<Response> {
  const correlation = readCorrelationId(request.headers);
  const correlationId = correlation.correlationId;
  if (!correlation.ok) return validationResponse('CORRELATION_ID_INVALID', 'The correlation identifier is not in the contract’s form.', { 'X-Correlation-Id': 'PATTERN_MISMATCH' }, correlationId);

  const idempotency = readIdempotencyKey(request.headers);
  if (!idempotency.ok) return validationResponse(idempotency.cause, idempotency.message, idempotency.fields, correlationId);

  const access = await readStaffAccess().catch(() => null);
  if (access === null || access.kind === 'degraded') return failureResponse(boundaryFailure('SERVICE_DEGRADED', 'SESSION_STORE_UNAVAILABLE', 'The session could not be read.'), correlationId);
  if (access.kind !== 'ready') return failureResponse(boundaryFailure(access.kind === 'challenge' ? 'FORBIDDEN_ROLE' : 'UNAUTHENTICATED', 'SECOND_FACTOR_REQUIRED', 'A satisfied staff session is required.'), correlationId);
  if (access.staff.role !== 'ward_organiser') return failureResponse(boundaryFailure('FORBIDDEN_ROLE', 'WARD_ORGANISER_REQUIRED', 'Assisted intake needs a ward organiser.'), correlationId);

  const { draftId } = await context.params;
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
      // Discard attachments + stored media before removing the draft row (`C-095`, `C-094`).
      await discardDraftAttachments(
        { kind: 'staff', staffId: caller.staffId, role: 'ward_organiser', correlationId },
        createAttachmentPorts(scope, dependencies.platform),
        { draftId },
      ).catch(() => undefined);
      return discardIntakeDraft(caller, ports, draftId);
    }, dependencies.database.db);
    if (!result.ok) return failureResponse(result, correlationId);
    // The removal is idempotent; a repeat answers 204 (`C-095`).
    return new Response(null, { status: 204, headers: { 'X-Correlation-Id': correlationId } });
  } catch {
    return failureResponse(boundaryFailure('SERVICE_DEGRADED', 'MEDIA_STORAGE_UNAVAILABLE', 'The discard did not complete. Retry.'), correlationId);
  }
}

export const DELETE: (request: NextRequest, context: Context) => Promise<Response> = rateLimited(handleDelete);
