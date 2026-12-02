/**
 * `GET /api/attachments/{attachmentId}` - evidence attachment media read (`C-094`, `FEAT-015`,
 * `NFR-001`, `NFR-030`, `screens/07-submission-detail.md`).
 *
 * The read is authorised against the parent's visibility, never against the `att_` identifier. A
 * visible submission's media is public; a withheld or taken-down submission's media is served only
 * to its author and to a legal reviewer holding the case; a draft's media belongs to its author.
 * Deleted, invisible and unknown media answer one `NOT_FOUND`, so an identifier never confirms that
 * something once existed.
 *
 * The answer is the bytes themselves, never a redirect to storage. `Cache-Control: private,
 * no-cache` makes a takedown effective on the next read, the `ETag` is built from the identifier and
 * the variant (never from the bytes), and a video's `Range` request is honoured or clamped.
 */
import type { NextRequest } from 'next/server';
import { readAttachmentMedia } from '@odp/domain';
import { getSubmissionRuntime } from '../../../(record)/submit/_lib/runtime';
import { rateLimited } from '../../../../lib/http/rate-limit';
import { readCorrelationId } from '../../../../lib/logging';
import { resolveMediaCaller } from '../../../../lib/media/access';
import { createAttachmentPorts } from '../../../../lib/media/ports';
import {
  boundaryFailure,
  failureResponse,
  validationResponse,
} from '../../commitments/_lib/route-envelope';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** The attachment identifier a request addresses. */
interface MediaContext {
  readonly params: Promise<{ readonly attachmentId: string }>;
}

/** One readable byte range, or `null` when the header is absent or outside the contract's form. */
function rangeOf(
  header: string | null,
  size: number,
): { readonly start: number; readonly end: number } | null {
  if (header === null) return null;
  const match = /^bytes=(\d{0,12})-(\d{0,12})$/.exec(header.trim());
  if (match === null) return null;
  const rawStart = match[1] ?? '';
  const rawEnd = match[2] ?? '';
  if (rawStart === '' && rawEnd === '') return null;

  if (rawStart === '') {
    const suffix = Number.parseInt(rawEnd, 10);
    if (!Number.isFinite(suffix) || suffix < 1) return null;
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number.parseInt(rawStart, 10);
  if (!Number.isFinite(start) || start >= size) return { start: size - 1, end: size - 1 };
  const requestedEnd = rawEnd === '' ? size - 1 : Number.parseInt(rawEnd, 10);
  const end = Number.isFinite(requestedEnd) ? Math.min(requestedEnd, size - 1) : size - 1;
  return end < start ? { start, end: start } : { start, end };
}

/** The headers every media answer carries. */
function mediaHeaders(etag: string, variant: string): Record<string, string> {
  return {
    'Cache-Control': 'private, no-cache',
    ETag: etag,
    ...(variant === 'media' ? { 'Accept-Ranges': 'bytes' } : {}),
  };
}

/** Answers one media read. */
async function handleGet(request: NextRequest, context: MediaContext): Promise<Response> {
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

  const session = await resolveMediaCaller();
  if (session.kind === 'degraded') {
    return failureResponse(
      boundaryFailure(
        'SERVICE_DEGRADED',
        'SESSION_STORE_UNAVAILABLE',
        'The session could not be read, so the media was not served.',
      ),
      correlationId,
    );
  }
  if (session.kind !== 'caller') {
    return failureResponse(
      boundaryFailure('NOT_FOUND', 'ATTACHMENT_NOT_FOUND', 'That media is not available.'),
      correlationId,
    );
  }

  const { attachmentId } = await context.params;
  const variant = request.nextUrl.searchParams.get('variant') ?? 'media';
  const runtime = await getSubmissionRuntime();
  const ports = createAttachmentPorts(runtime.database.db, runtime.platform);
  const authorised = await readAttachmentMedia(session.caller, ports, {
    attachmentId,
    variant,
  });
  if (!authorised.ok) return failureResponse(authorised, correlationId);

  const stored = await runtime.platform.mediaStorage
    .get(authorised.attachmentId, authorised.variant)
    .catch(() => null);
  if (stored === null) {
    return failureResponse(
      boundaryFailure(
        'SERVICE_DEGRADED',
        'MEDIA_STORAGE_UNAVAILABLE',
        'The media could not be reached. Try again in a moment.',
      ),
      correlationId,
    );
  }

  // The validator names the attachment and the variant only; it is never derived from the bytes,
  // so a takedown changes the answer without depending on a checksum.
  const etag = `"${authorised.attachmentId}-${authorised.variant}"`;
  const headers = mediaHeaders(etag, authorised.variant);
  const ifNoneMatch = request.headers.get('if-none-match');
  if (ifNoneMatch !== null && ifNoneMatch.split(',').some((value) => value.trim() === etag)) {
    return new Response(null, { status: 304, headers: { ...headers, 'X-Correlation-Id': correlationId } });
  }

  const range =
    authorised.variant === 'media' && stored.contentType === 'video/mp4'
      ? rangeOf(request.headers.get('range'), stored.body.byteLength)
      : null;
  if (range === null) {
    const body = stored.body.buffer.slice(
      stored.body.byteOffset,
      stored.body.byteOffset + stored.body.byteLength,
    ) as ArrayBuffer;
    return new Response(body, {
      status: 200,
      headers: {
        ...headers,
        'Content-Type': stored.contentType,
        'Content-Length': String(stored.body.byteLength),
        'X-Correlation-Id': correlationId,
      },
    });
  }

  const slice = stored.body.subarray(range.start, range.end + 1);
  const body = slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength) as ArrayBuffer;
  return new Response(body, {
    status: 206,
    headers: {
      ...headers,
      'Content-Type': stored.contentType,
      'Content-Length': String(slice.byteLength),
      'Content-Range': `bytes ${String(range.start)}-${String(range.end)}/${String(stored.body.byteLength)}`,
      'X-Correlation-Id': correlationId,
    },
  });
}

/** Every answer carries the `C-001` rate-limit triple. */
export const GET: (request: NextRequest, context: MediaContext) => Promise<Response> =
  rateLimited(handleGet);
