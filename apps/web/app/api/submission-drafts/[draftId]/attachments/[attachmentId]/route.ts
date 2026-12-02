/**
 * `GET`, `PATCH` and `DELETE /api/submission-drafts/{draftId}/attachments/{attachmentId}` -
 * attachment state, description and removal (`C-094`, `FEAT-015`, `screens/06-submission-form.md`).
 *
 * The three methods speak for one upload held by the caller's unpublished draft. The state read names
 * the processing and scan lifecycle and the same-origin variant paths once processing has produced
 * them. The description write is the domain's own `describeAttachment`, which enforces the kind's
 * field, the 300-character limit, the unpublished rule and the audit append. Removal deletes the
 * row and its stored media together, idempotently on the request key.
 */
import { NextRequest } from 'next/server';
import type { AttachmentCaller } from '@odp/domain';
import { describeAttachment } from '@odp/domain';
import { withTransaction } from '@odp/db';
import { getSubmissionRuntime } from '../../../../../(record)/submit/_lib/runtime';
import { rateLimited } from '../../../../../../lib/http/rate-limit';
import { readCorrelationId } from '../../../../../../lib/logging';
import { resolveDraftWriter } from '../../../../../../lib/media/access';
import { createAttachmentPorts } from '../../../../../../lib/media/ports';
import { removeAttachment } from '../../../../../../lib/media/removal';
import { readAttachmentState } from '../../../../../../lib/media/state';
import {
  boundaryFailure,
  failureResponse,
  noContentResponse,
  readIdempotencyKey,
  validationResponse,
} from '../../../../commitments/_lib/route-envelope';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** The draft and attachment a request addresses. */
interface AttachmentContext {
  readonly params: Promise<{ readonly draftId: string; readonly attachmentId: string }>;
}

/** The caller a write acts for, and the refusal when there is none. */
async function callerOrRefusal(
  correlationId: string,
): Promise<{ readonly caller: AttachmentCaller } | { readonly response: Response }> {
  const session = await resolveDraftWriter();
  if (session.kind === 'degraded') {
    return {
      response: failureResponse(
        boundaryFailure(
          'SERVICE_DEGRADED',
          'SESSION_STORE_UNAVAILABLE',
          'The session could not be read.',
        ),
        correlationId,
      ),
    };
  }
  if (session.kind === 'forbidden') {
    return {
      response: failureResponse(
        boundaryFailure(
          'FORBIDDEN_ROLE',
          'ROLE_NOT_PERMITTED',
          'This role may not change a draft’s media.',
        ),
        correlationId,
      ),
    };
  }
  if (session.kind === 'signed-out') {
    return {
      response: failureResponse(
        boundaryFailure(
          'UNAUTHENTICATED',
          'MEMBER_SESSION_REQUIRED',
          'Sign in to change this attachment.',
        ),
        correlationId,
      ),
    };
  }
  return { caller: { ...session.caller, correlationId } };
}

/** Reads one attachment's state. */
async function handleGet(request: NextRequest, context: AttachmentContext): Promise<Response> {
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
  const resolved = await callerOrRefusal(correlationId);
  if ('response' in resolved) return resolved.response;

  const { draftId, attachmentId } = await context.params;
  const runtime = await getSubmissionRuntime();
  const result = await readAttachmentState(
    runtime.database.db,
    runtime.platform,
    resolved.caller,
    draftId,
    attachmentId,
  );
  if ('ok' in result) return failureResponse(result, correlationId);

  return Response.json(
    {
      data: { attachment: result },
      meta: {
        correlationId,
        asAt: runtime.platform.clock.now().toISOString().replace(/\.\d{3}Z$/, 'Z'),
      },
    },
    { status: 200, headers: { 'Cache-Control': 'no-store', 'X-Correlation-Id': correlationId } },
  );
}

/** Sets or clears one attachment's description. */
async function handlePatch(request: NextRequest, context: AttachmentContext): Promise<Response> {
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
  const resolved = await callerOrRefusal(correlationId);
  if ('response' in resolved) return resolved.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return validationResponse(
      'ATTACHMENT_DESCRIPTION_INVALID',
      'The description could not be read.',
      { altText: 'PATTERN_MISMATCH' },
      correlationId,
    );
  }
  if (typeof body !== 'object' || body === null) {
    return validationResponse(
      'ATTACHMENT_DESCRIPTION_INVALID',
      'The description could not be read.',
      { altText: 'PATTERN_MISMATCH' },
      correlationId,
    );
  }
  const record = body as Record<string, unknown>;

  const { draftId, attachmentId } = await context.params;
  const runtime = await getSubmissionRuntime();
  const result = await withTransaction(
    (scope) =>
      describeAttachment(
        resolved.caller,
        createAttachmentPorts(scope, runtime.platform),
        {
          draftId,
          attachmentId,
          ...('altText' in record ? { altText: record['altText'] } : {}),
          ...('caption' in record ? { caption: record['caption'] } : {}),
          idempotencyKey: idempotency.key,
        },
      ),
    runtime.database.db,
  );

  if (!result.ok) return failureResponse(result, correlationId);

  const state = await readAttachmentState(
    runtime.database.db,
    runtime.platform,
    resolved.caller,
    draftId,
    attachmentId,
  );

  return Response.json(
    {
      data: {
        attachment: {
          id: result.attachment.id,
          kind: result.attachment.kind,
          altText: result.attachment.altText ?? null,
          caption: result.attachment.caption ?? null,
          position: result.attachment.position,
          processingState: 'processingState' in state ? state.processingState : 'queued',
          scanState: result.attachment.scanState,
          createdAt: result.attachment.createdAt,
        },
      },
      meta: {
        correlationId,
        asAt: runtime.platform.clock.now().toISOString().replace(/\.\d{3}Z$/, 'Z'),
        idempotentReplay: false,
      },
    },
    { status: 200, headers: { 'Cache-Control': 'no-store', 'X-Correlation-Id': correlationId } },
  );
}

/** Removes one attachment from the caller's unpublished draft. */
async function handleDelete(request: NextRequest, context: AttachmentContext): Promise<Response> {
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
  const resolved = await callerOrRefusal(correlationId);
  if ('response' in resolved) return resolved.response;

  const { draftId, attachmentId } = await context.params;
  const runtime = await getSubmissionRuntime();
  const result = await removeAttachment(runtime.platform, runtime.database.db, resolved.caller, {
    draftId,
    attachmentId,
    idempotencyKey: idempotency.key,
  });
  if (!result.ok) return failureResponse(result, correlationId);
  return noContentResponse(correlationId);
}

export const GET: (request: NextRequest, context: AttachmentContext) => Promise<Response> =
  rateLimited(handleGet);
export const PATCH: (request: NextRequest, context: AttachmentContext) => Promise<Response> =
  rateLimited(handlePatch);
export const DELETE: (request: NextRequest, context: AttachmentContext) => Promise<Response> =
  rateLimited(handleDelete);
