/**
 * The `C-001` transport shared by the record's route handlers (`C-013`, `C-016`, `C-018`,
 * `C-024`, `C-025`, `C-038`, `C-042`).
 *
 * Seven handlers answer on the same envelope, with the same status mapping, the same correlation
 * echo and the same idempotency reading. Keeping the shape in one module is what stops a member
 * refusal from printing a different body than an operator refusal, and it is why the tests beside
 * each route exercise the envelope rather than a second copy of it.
 *
 * The module owns transport only. It reads a session to say who is asking, never to decide a rule;
 * the domain use case decides what the caller may do. A failure carries the `C-001` code, cause,
 * message, field map and recovery metadata exactly as the domain built it.
 *
 * It lives under the Commitments handler's private folder because every one of the seven routes
 * imports it, and a private folder keeps it out of the route tree. The other handlers import it
 * across sibling route directories the same way the ward candidate handler imports its own
 * private envelope module.
 */
import type { NextRequest } from 'next/server';
import { withTransaction, type Database, type TransactionScope } from '@odp/db';
import {
  readSession,
  type SessionMemberProjection,
  type StaffRole,
} from '@odp/domain';
import { getMyRecordRuntime } from '../../../(record)/me/_lib/runtime';
import { presentedSessionTokens } from '../../../../lib/session/session-cookies';
import { readStaffAccess } from '../../../../lib/staff-session/session';

/** The HTTP status `C-001` fixes for each refusal code these handlers can produce. */
const FAILURE_STATUS: Readonly<Record<string, number>> = {
  VALIDATION_FAILED: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN_ROLE: 403,
  NOT_FOUND: 404,
  CONFLICT_ALREADY_DECIDED: 409,
  CONFLICT_RESERVED: 409,
  POLICY_VIOLATION: 422,
  LEGAL_HOLD: 423,
  RATE_LIMITED: 429,
  WRITE_QUEUED: 503,
  SERVICE_DEGRADED: 503,
};

/** A refusal in the shape every domain module builds (`C-001`). */
export interface RouteFailure {
  readonly code: string;
  readonly cause: string;
  readonly message: string;
  readonly fields: Readonly<Record<string, string>>;
  readonly meta?: object;
}

/** The `C-001` error body. */
interface ErrorBody {
  readonly error: {
    readonly code: string;
    readonly cause: string;
    readonly message: string;
    readonly correlationId: string;
    readonly fields?: Readonly<Record<string, string>>;
    readonly retryAfterSeconds?: number;
    readonly meta?: object;
  };
}

/** The headers every answer carries; a member answer is never a shared cache entry. */
function responseHeaders(correlationId: string): HeadersInit {
  return { 'Cache-Control': 'no-store', 'X-Correlation-Id': correlationId };
}

/** Prints one JSON body with the transport headers these routes share. */
function jsonResponse(status: number, body: unknown, correlationId: string): Response {
  return Response.json(body, { status, headers: responseHeaders(correlationId) });
}

/** The wait a refusal records beside its `rateLimit` metadata, or `null`. */
function waitSecondsOf(failure: RouteFailure): number | null {
  if (failure.meta === undefined) return null;
  const value = (failure.meta as { readonly retryAfterSeconds?: unknown }).retryAfterSeconds;
  return typeof value === 'number' && Number.isFinite(value) ? Math.ceil(value) : null;
}

/**
 * Turns a domain refusal into the `C-001` error envelope and its status.
 *
 * A use case that keeps its wait in `meta.retryAfterSeconds` (the submission and decision modules)
 * is printed where `C-001` puts it, as `error.retryAfterSeconds`, and the metadata travels unchanged
 * beside it.
 */
export function failureResponse(failure: RouteFailure, correlationId: string): Response {
  const status = FAILURE_STATUS[failure.code] ?? 503;
  const wait = waitSecondsOf(failure);
  const body: ErrorBody = {
    error: {
      code: failure.code,
      cause: failure.cause,
      message: failure.message,
      correlationId,
      ...(Object.keys(failure.fields).length === 0 ? {} : { fields: failure.fields }),
      ...(wait === null ? {} : { retryAfterSeconds: wait }),
      ...(failure.meta === undefined ? {} : { meta: failure.meta }),
    },
  };
  return jsonResponse(status, body, correlationId);
}

/** A refusal raised at the boundary, in the same envelope the domain's refusals use. */
export function validationResponse(
  cause: string,
  message: string,
  fields: Readonly<Record<string, string>>,
  correlationId: string,
): Response {
  return failureResponse(
    { code: 'VALIDATION_FAILED', cause, message, fields },
    correlationId,
  );
}

/** Builds one boundary refusal without printing it. */
export function boundaryFailure(
  code: string,
  cause: string,
  message: string,
  fields: Readonly<Record<string, string>> = {},
  meta?: object,
): RouteFailure {
  return { code, cause, message, fields, ...(meta === undefined ? {} : { meta }) };
}

/** The successful read body: `data`, `meta` and the page the entry prints. */
export interface ReadAnswerOptions {
  readonly data: unknown;
  readonly correlationId: string;
  readonly asAt: string;
  readonly nextCursor?: string | null;
  readonly hasMore?: boolean;
  readonly degraded?: boolean;
  readonly degradedReason?: string;
}

/** Prints a successful read answer (`C-024`, `C-025`, `C-038`). */
export function readResponse(options: ReadAnswerOptions): Response {
  const degraded = options.degraded ?? false;
  return jsonResponse(
    200,
    {
      data: options.data,
      meta: {
        correlationId: options.correlationId,
        asAt: options.asAt,
        degraded,
        ...(options.degradedReason === undefined
          ? {}
          : { degradedReason: options.degradedReason }),
      },
      ...(options.nextCursor === undefined
        ? {}
        : {
            page: {
              nextCursor: options.nextCursor,
              hasMore: options.hasMore ?? options.nextCursor !== null,
            },
          }),
    },
    options.correlationId,
  );
}

/** Prints a successful write answer that carries a body (`C-016`, `C-018`). */
export function writeResponse(input: {
  readonly data: unknown;
  readonly correlationId: string;
  readonly asAt: string;
  readonly degraded?: boolean;
}): Response {
  return jsonResponse(
    200,
    {
      data: input.data,
      meta: {
        correlationId: input.correlationId,
        asAt: input.asAt,
        ...(input.degraded === undefined ? {} : { degraded: input.degraded }),
      },
    },
    input.correlationId,
  );
}

/** Prints the `204` an exhausted state change answers with (`C-013`, `C-042`). */
export function noContentResponse(correlationId: string): Response {
  return new Response(null, { status: 204, headers: responseHeaders(correlationId) });
}

/** Whether a browser write came from this application's origin (`C-001`). */
export function originRefused(request: NextRequest, correlationId: string): Response | null {
  const origin = request.headers.get('origin');
  if (origin === null) return null;
  const host = request.headers.get('host');
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    originHost = '';
  }
  if (host !== null && originHost === host) return null;
  return validationResponse(
    'ORIGIN_REFUSED',
    'The request did not come from this application’s origin.',
    { Origin: 'PATTERN_MISMATCH' },
    correlationId,
  );
}

/** A `C-001` UUIDv4 idempotency key. */
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** The reading of a state-changing request's `Idempotency-Key`. */
export type IdempotencyReading =
  | { readonly ok: true; readonly key: string }
  | {
      readonly ok: false;
      readonly cause: string;
      readonly message: string;
      readonly fields: Readonly<Record<string, string>>;
    };

/**
 * Reads the `Idempotency-Key` header `C-001` requires on a state-changing call.
 *
 * A missing key is `REQUIRED`; a value outside the UUIDv4 form is `PATTERN_MISMATCH`. The refusal is
 * decided at the boundary, before the session is resolved or a use case is reached.
 */
export function readIdempotencyKey(headers: Headers): IdempotencyReading {
  const value = headers.get('idempotency-key');
  if (value === null || value.trim() === '') {
    return {
      ok: false,
      cause: 'IDEMPOTENCY_KEY_REQUIRED',
      message: 'A state-changing call needs an idempotency key.',
      fields: { 'Idempotency-Key': 'REQUIRED' },
    };
  }
  if (!UUID_V4.test(value.trim())) {
    return {
      ok: false,
      cause: 'IDEMPOTENCY_KEY_INVALID',
      message: 'The idempotency key is not in the contract’s form.',
      fields: { 'Idempotency-Key': 'PATTERN_MISMATCH' },
    };
  }
  return { ok: true, key: value.trim() };
}

/** The member session a member route handler acts for, or the state that stops it. */
export type MemberRouteSession =
  | {
      readonly kind: 'member';
      readonly member: SessionMemberProjection;
    }
  | { readonly kind: 'signed-out' }
  /** A staff session presented without a member session: a member route refuses it by role. */
  | { readonly kind: 'staff' }
  | { readonly kind: 'degraded' };

/**
 * Resolves the session a member route handler acts for (`C-007`).
 *
 * A staff session is distinguished from a signed-out caller so the handler can answer
 * `FORBIDDEN_ROLE` rather than pretending nobody is signed in (`C-013`). A store that cannot answer
 * is `degraded`, never a signed-out verdict.
 */
export async function readMemberRouteSession(): Promise<MemberRouteSession> {
  try {
    const runtime = await getMyRecordRuntime();
    const tokens = await presentedSessionTokens();
    const session = await readSession(runtime.ports, tokens);
    if (!session.ok) return { kind: 'degraded' };
    if (session.member !== null) return { kind: 'member', member: session.member };
    if (session.staff !== null) return { kind: 'staff' };
    return { kind: 'signed-out' };
  } catch {
    return { kind: 'degraded' };
  }
}

/** The staff session a console route handler acts for, or the state that stops it. */
export type StaffRouteSession =
  | { readonly kind: 'ready'; readonly staffId: string; readonly role: StaffRole }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'challenge' }
  | { readonly kind: 'degraded' };

/** Resolves the staff session, keeping the second-factor challenge distinct (`C-092`). */
export async function readStaffRouteSession(): Promise<StaffRouteSession> {
  try {
    const access = await readStaffAccess();
    switch (access.kind) {
      case 'ready':
        return { kind: 'ready', staffId: access.staff.id, role: access.staff.role };
      case 'signed_out':
        return { kind: 'signed-out' };
      case 'challenge':
        return { kind: 'challenge' };
      case 'degraded':
        return { kind: 'degraded' };
    }
  } catch {
    return { kind: 'degraded' };
  }
}

/** Carries a use case's refusal out of a transaction so PostgreSQL rolls the partial write back. */
class Refused<T> {
  readonly failure: T;

  constructor(failure: T) {
    this.failure = failure;
  }
}

/**
 * Runs one use case inside a transaction.
 *
 * The use cases return a `C-001` refusal rather than throwing, so the wrapper carries the refusal
 * out as a sentinel: that aborts the transaction, and the refusal is returned unchanged.
 */
export async function inTransaction<T extends { readonly ok: boolean }>(
  work: (scope: TransactionScope) => Promise<T>,
  client: Database,
): Promise<T> {
  try {
    return await withTransaction(async (scope) => {
      const result = await work(scope);
      if (!result.ok) throw new Refused(result);
      return result;
    }, client);
  } catch (error) {
    if (error instanceof Refused) return error.failure as T;
    throw error;
  }
}
