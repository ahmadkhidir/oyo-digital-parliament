/**
 * `POST /api/submissions/similar` — similar submission suggestion (`C-016`, `FEAT-003`, `FEAT-005`,
 * `NFR-012`, `screens/06-submission-form.md`).
 *
 * The handler parses the draft, finds the ward's published submissions through
 * `findSimilarSubmissions`, reads each candidate's public record for the status and backing summary
 * `C-016` prints, and answers the envelope. It ranks, merges, hides and rewrites nothing: the sheet
 * is advisory, `blocking` is false, and the submission publishes with no suggestion when the set is
 * empty (`FEAT-003` Model Behavior).
 *
 * The answer is always `capabilityStatus:"fallback"`: no inference client is composed into this
 * deployable, so the deterministic path is the only producer of the set, and the response says so
 * rather than claiming a model produced it (`C-079`).
 */
import type { NextRequest } from 'next/server';
import { createWardRepository } from '@odp/db';
import {
  findSimilarSubmissions,
  readSubmissionRecord,
  toIsoSeconds,
} from '@odp/domain';
import { rateLimited } from '../../../../lib/http/rate-limit';
import { readCorrelationId } from '../../../../lib/logging';
import { buildSubmissionPorts, getSubmissionRuntime } from '../../../(record)/submit/_lib/runtime';
import {
  boundaryFailure,
  failureResponse,
  originRefused,
  readIdempotencyKey,
  readMemberRouteSession,
  validationResponse,
  writeResponse,
} from '../../commitments/_lib/route-envelope';

export const dynamic = 'force-dynamic';

/** One candidate-shaped body, as the contract names its fields. */
interface SimilarRequestBody {
  readonly body?: unknown;
  readonly wardId?: unknown;
}

/** Reads the JSON body, or `null` when the request carried none. */
async function readJson(request: NextRequest): Promise<SimilarRequestBody | null> {
  try {
    const value: unknown = await request.json();
    if (typeof value !== 'object' || value === null) return null;
    return value as SimilarRequestBody;
  } catch {
    return null;
  }
}

/** Answers the suggestion. */
async function handlePost(request: NextRequest): Promise<Response> {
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

  const origin = originRefused(request, correlationId);
  if (origin !== null) return origin;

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
        'The session could not be read, so no suggestion was made.',
      ),
      correlationId,
    );
  }
  if (session.kind === 'staff') {
    return failureResponse(
      boundaryFailure(
        'FORBIDDEN_ROLE',
        'MEMBER_SESSION_REQUIRED',
        'The Similar Submission sheet belongs to a member session.',
      ),
      correlationId,
    );
  }
  if (session.kind === 'signed-out') {
    return failureResponse(
      boundaryFailure(
        'UNAUTHENTICATED',
        'MEMBER_SESSION_REQUIRED',
        'Sign in before a similar submission can be looked for.',
      ),
      correlationId,
    );
  }

  const parsed = await readJson(request);
  const wardId = typeof parsed?.wardId === 'string' ? parsed.wardId.trim() : '';
  if (wardId === '') {
    return validationResponse(
      'SIMILARITY_WARD_REQUIRED',
      'The suggestion needs the ward the draft is recorded against.',
      { wardId: 'REQUIRED' },
      correlationId,
    );
  }

  const runtime = await getSubmissionRuntime();

  // `C-016` answers `NOT_FOUND` when the named ward is not in the reference. The reference read is
  // the ward port's own; the ranking below stays with the domain and the member's recorded ward.
  let ward: Awaited<ReturnType<ReturnType<typeof createWardRepository>['getById']>>;
  try {
    ward = await createWardRepository(runtime.database.db).getById(wardId);
  } catch {
    return failureResponse(
      boundaryFailure(
        'SERVICE_DEGRADED',
        'WARD_REFERENCE_UNAVAILABLE',
        'The ward reference could not be read, so no suggestion was made.',
      ),
      correlationId,
    );
  }
  if (ward === null) {
    return failureResponse(
      boundaryFailure('NOT_FOUND', 'WARD_NOT_FOUND', 'That ward is not in the reference.'),
      correlationId,
    );
  }

  const rawBody = parsed?.body;
  if (rawBody !== undefined && rawBody !== null && typeof rawBody !== 'string') {
    return validationResponse(
      'SIMILARITY_BODY_INVALID',
      'The draft text is not a string.',
      { body: 'PATTERN_MISMATCH' },
      correlationId,
    );
  }
  const body = typeof rawBody === 'string' ? rawBody : '';

  const ports = buildSubmissionPorts(
    runtime.database.db,
    runtime.platform,
    session.member.id,
    session.member.locale,
    correlationId,
  );
  const similar = await findSimilarSubmissions(
    {
      kind: 'member',
      memberId: session.member.id,
      correlationId,
    },
    ports,
    { body },
  );
  if (!similar.ok) {
    // `C-016` names `SEARCH_UNAVAILABLE` for a degraded suggestion: the draft stays publishable, and
    // the caller must be able to tell that the failure was the search rather than the session.
    if (similar.code === 'SERVICE_DEGRADED') {
      return failureResponse(
        { ...similar, cause: 'SEARCH_UNAVAILABLE' },
        correlationId,
      );
    }
    return failureResponse(similar, correlationId);
  }

  const candidates: Array<{
    readonly submissionId: string;
    readonly reference: string;
    readonly body: string;
    readonly status: string;
    readonly backingCount: number;
    readonly checkedBackingCount: number;
    readonly similarityScore: number;
    readonly rank: number;
  }> = [];
  for (const candidate of similar.candidates) {
    const record = await readSubmissionRecord(
      { kind: 'public' },
      ports,
      { reference: candidate.reference, commentLimit: 1 },
    );
    // A candidate whose record cannot be read is not offered: the sheet is advisory, and a stale
    // candidate must never be shown with a status the record no longer holds.
    if (!record.ok) continue;
    const row = record.record.submission;
    candidates.push({
      submissionId: candidate.submissionId,
      reference: candidate.reference,
      body: row.body,
      status: row.status,
      backingCount: row.backing.backingCount,
      checkedBackingCount: row.backing.checkedBackingCount,
      similarityScore: candidate.similarityScore,
      rank: candidates.length + 1,
    });
  }

  return writeResponse({
    correlationId,
    asAt: toIsoSeconds(runtime.platform.clock.now()),
    degraded: false,
    data: {
      candidates,
      capabilityStatus: 'fallback',
      blocking: false,
    },
  });
}

/** Every answer carries the `C-001` rate-limit triple, a refusal included. */
export const POST: (request: NextRequest) => Promise<Response> = rateLimited(handlePost);
