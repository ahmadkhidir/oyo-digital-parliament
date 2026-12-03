/**
 * `POST /api/submission-drafts/{draftId}/attachments` - evidence attachment upload (`C-094`,
 * `FEAT-015`, `NFR-016`, `NFR-017`, `NFR-030`, `screens/06-submission-form.md`).
 *
 * The handler parses the multipart transport, resolves the member or ward organiser, and hands the
 * bytes to the media module, which asks the domain's admission rule, stages the received file and
 * records the queued row. The answer carries the `att_` identifier and the queued state, never the
 * storage key, the browser's filename or the checksum.
 *
 * The browser validates the count, format and size before it sends, so a sixth image never starts a
 * transfer; this boundary refuses the same conditions again because the browser's claims are not
 * trusted.
 */
import type { NextRequest } from 'next/server';
import type { AttachmentCaller } from '@odp/domain';
import {
  evidenceAttachmentsEnabled,
  getSubmissionRuntime,
} from '../../../../(record)/submit/_lib/runtime';
import { rateLimited } from '../../../../../lib/http/rate-limit';
import { createJsonLogger, readCorrelationId } from '../../../../../lib/logging';
import { resolveDraftWriter } from '../../../../../lib/media/access';
import { receiveAttachment } from '../../../../../lib/media/uploads';
import {
  boundaryFailure,
  failureResponse,
  readIdempotencyKey,
  validationResponse,
} from '../../../commitments/_lib/route-envelope';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** `C-094`'s video ceiling plus room for the multipart envelope. */
const MAX_UPLOAD_BYTES = 27 * 1024 * 1024;

/** Where the handler reports its own failure; a cause token, never a file or a person. */
const logger = createJsonLogger({ service: 'web' });

/** The draft identifier a request addresses. */
interface AttachmentsContext {
  readonly params: Promise<{ readonly draftId: string }>;
}

/** A posted part that carries bytes, without trusting the browser's class name. */
interface PostedFile {
  readonly size: number;
  readonly type: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** Whether a form part is a file with bytes. */
function isPostedFile(value: unknown): value is PostedFile {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as { readonly size?: unknown; readonly arrayBuffer?: unknown };
  return typeof candidate.size === 'number' && typeof candidate.arrayBuffer === 'function';
}

/** Answers one upload. */
async function handlePost(request: NextRequest, context: AttachmentsContext): Promise<Response> {
  try {
    return await upload(request, context);
  } catch (error) {
    logger.error('attachment.upload_failed', { error });
    return Response.json(
      {
        error: {
          code: 'SERVICE_DEGRADED',
          cause: 'MEDIA_PROCESSING_UNAVAILABLE',
          message: 'The file could not be accepted just now. Nothing was stored; try again.',
          correlationId: readCorrelationId(request.headers).correlationId,
        },
      },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

/** The upload's body, separated so one failure line names the cause. */
async function upload(request: NextRequest, context: AttachmentsContext): Promise<Response> {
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

  const session = await resolveDraftWriter();
  if (session.kind === 'degraded') {
    return failureResponse(
      boundaryFailure(
        'SERVICE_DEGRADED',
        'SESSION_STORE_UNAVAILABLE',
        'The session could not be read, so nothing was uploaded.',
      ),
      correlationId,
    );
  }
  if (session.kind === 'forbidden') {
    return failureResponse(
      boundaryFailure(
        'FORBIDDEN_ROLE',
        'ROLE_NOT_PERMITTED',
        'This role may not add media to a draft.',
      ),
      correlationId,
    );
  }
  if (session.kind === 'signed-out') {
    return failureResponse(
      boundaryFailure(
        'UNAUTHENTICATED',
        'MEMBER_SESSION_REQUIRED',
        'Sign in to add media to a draft.',
      ),
      correlationId,
    );
  }
  const caller: AttachmentCaller = {
    ...session.caller,
    correlationId,
  };

  const runtime = await getSubmissionRuntime();

  // `release.md` kill switch: with `evidence_attachments` off no upload is accepted. The gate runs
  // before a byte is read or staged, so nothing partial is stored and existing media is untouched
  // (`C-094`, `FEAT-015`).
  if (!(await evidenceAttachmentsEnabled(runtime.database))) {
    return failureResponse(
      boundaryFailure(
        'POLICY_VIOLATION',
        'ATTACHMENT_UPLOAD_DISABLED',
        'Evidence attachments are not being accepted just now. Nothing was uploaded.',
      ),
      correlationId,
    );
  }

  const length = Number.parseInt(request.headers.get('content-length') ?? '', 10);
  if (Number.isFinite(length) && length > MAX_UPLOAD_BYTES) {
    return validationResponse(
      'ATTACHMENT_FILE_INVALID',
      'That upload is above the size this submission accepts.',
      { file: 'OUT_OF_BAND' },
      correlationId,
    );
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return validationResponse(
      'ATTACHMENT_FILE_INVALID',
      'The upload could not be read.',
      { file: 'PATTERN_MISMATCH' },
      correlationId,
    );
  }

  const part = form.get('file');
  if (!isPostedFile(part) || part.size < 1) {
    return validationResponse(
      'ATTACHMENT_FILE_INVALID',
      'Choose an image or a video to upload.',
      { file: 'REQUIRED' },
      correlationId,
    );
  }

  const { draftId } = await context.params;
  let result;
  try {
    result = await receiveAttachment(runtime.platform, runtime.database.db, {
      caller,
      draftId,
      idempotencyKey: idempotency.key,
      file: {
        bytes: new Uint8Array(await part.arrayBuffer()),
        declaredContentType: part.type === '' ? null : part.type,
      },
      correlationId,
    });
  } catch (error) {
    logger.error('attachment.upload_failed', { error });
    return failureResponse(
      boundaryFailure(
        'SERVICE_DEGRADED',
        'MEDIA_PROCESSING_UNAVAILABLE',
        'The file could not be accepted just now. Nothing was stored; try again.',
      ),
      correlationId,
    );
  }

  if (!result.ok) return failureResponse(result, correlationId);

  return Response.json(
    {
      data: { attachment: result.attachment },
      meta: {
        correlationId,
        asAt: runtime.platform.clock.now().toISOString().replace(/\.\d{3}Z$/, 'Z'),
        idempotentReplay: result.idempotentReplay,
      },
    },
    { status: 201, headers: { 'Cache-Control': 'no-store', 'X-Correlation-Id': correlationId } },
  );
}

/** Every answer carries the `C-001` rate-limit triple. */
export const POST: (request: NextRequest, context: AttachmentsContext) => Promise<Response> =
  rateLimited(handlePost);
