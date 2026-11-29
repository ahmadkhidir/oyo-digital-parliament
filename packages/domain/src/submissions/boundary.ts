/**
 * The submission boundary (`C-072`).
 *
 * One internal RPC surface owns `Submission`, `SubmissionDraft`, the duplicate check and the submission
 * half of `Backing`. This module owns the submission operations outright and relays the three that
 * belong to another owner to that owner's handler, so the boundary never restates a rule it does not
 * hold:
 *
 * - `applyWardResolution` is the ward reference's move (`C-056`, `packages/domain/src/wards`);
 * - `recordBacking` and `withdrawBacking` are the backing rules (`C-017`, `C-018`);
 * - `countBackings` is the backing summary (`C-017`) rather than this module's raw row count.
 *
 * The caller is the authenticated component, supplied beside the request; `C-072` is internal-only and
 * a component named inside the payload could claim to be any component it liked.
 */
import {
  submissionFailure,
  type SubmissionCaller,
  type SubmissionFailure,
  type SubmissionFailureCode,
} from './entities.ts';
import type { SubmissionPorts } from './ports.ts';
import { findSimilarSubmissions } from './use-cases/find-similar-submissions.ts';
import { publishSubmission } from './use-cases/publish-submission.ts';
import { readSubmissionRecord } from './use-cases/read-submission-record.ts';
import { listWardSubmissions } from './use-cases/list-ward-submissions.ts';
import { withdrawSubmission } from './use-cases/withdraw-submission.ts';

/** The nine operations `C-072` declares. */
export const SUBMISSION_BOUNDARY_OPERATIONS = [
  'createSubmission',
  'getSubmission',
  'listByWard',
  'applyWardResolution',
  'recordBacking',
  'withdrawBacking',
  'withdrawSubmission',
  'countBackings',
  'findSimilar',
] as const;

/** One of the boundary's operations. */
export type SubmissionBoundaryOperation = (typeof SUBMISSION_BOUNDARY_OPERATIONS)[number];

/** An operation another module owns, bound by the composition root. */
export type DelegatedSubmissionOperation = (
  args: Readonly<Record<string, unknown>>,
) => Promise<unknown>;

/** The handlers `C-072` hosts but this module does not own. */
export interface DelegatedSubmissionOperations {
  readonly applyWardResolution: DelegatedSubmissionOperation;
  readonly recordBacking: DelegatedSubmissionOperation;
  readonly withdrawBacking: DelegatedSubmissionOperation;
  readonly countBackings: DelegatedSubmissionOperation;
}

/** What the boundary needs to do its work. */
export interface SubmissionBoundaryDeps {
  readonly ports: SubmissionPorts;
  readonly delegated: DelegatedSubmissionOperations;
}

/** The authenticated caller, from the service credential, not from the payload. */
export interface SubmissionBoundaryCaller {
  /** The member whose session or intake record the call acts for. */
  readonly memberId: string;
  readonly correlationId?: string;
}

/** The wire request: an operation and its arguments. */
export interface SubmissionBoundaryRequest {
  readonly operation: string;
  readonly args: Readonly<Record<string, unknown>>;
}

/** One answer from the boundary. */
export type SubmissionBoundaryResponse =
  | { readonly ok: true; readonly operation: SubmissionBoundaryOperation; readonly result: unknown }
  | {
      readonly ok: false;
      /** The requested operation, which may be outside the surface. */
      readonly operation: string;
      readonly status: 400 | 401 | 403 | 404 | 409 | 422 | 423 | 429 | 503;
      readonly error: SubmissionFailure;
    };

/** Which HTTP status a `C-001` code carries. */
function statusFor(
  code: SubmissionFailureCode,
): 400 | 401 | 403 | 404 | 409 | 422 | 423 | 429 | 503 {
  switch (code) {
    case 'VALIDATION_FAILED':
      return 400;
    case 'UNAUTHENTICATED':
      return 401;
    case 'FORBIDDEN_ROLE':
      return 403;
    case 'NOT_FOUND':
      return 404;
    case 'CONFLICT_ALREADY_DECIDED':
      return 409;
    case 'POLICY_VIOLATION':
      return 422;
    case 'LEGAL_HOLD':
      return 423;
    case 'RATE_LIMITED':
      return 429;
    case 'SERVICE_DEGRADED':
      return 503;
  }
}

function isOperation(value: string): value is SubmissionBoundaryOperation {
  return (SUBMISSION_BOUNDARY_OPERATIONS as readonly string[]).includes(value);
}

function refused(
  operation: SubmissionBoundaryOperation,
  failure: SubmissionFailure,
): SubmissionBoundaryResponse {
  return { ok: false, operation, status: statusFor(failure.code), error: failure };
}

/** Reads a required string argument, or refuses it with the `C-001` field token. */
function stringArg(
  args: Readonly<Record<string, unknown>>,
  key: string,
): { readonly ok: true; readonly value: string } | SubmissionFailure {
  const value = args[key];
  return typeof value === 'string' && value.length > 0
    ? { ok: true, value }
    : submissionFailure(
        'VALIDATION_FAILED',
        'BOUNDARY_ARGUMENT_MISSING',
        `The call has no ${key}.`,
        {
          [key]: 'REQUIRED',
        },
      );
}

/** Reads an optional string argument. */
function optionalString(args: Readonly<Record<string, unknown>>, key: string): string | undefined {
  const value = args[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * Handles one `C-072` call.
 *
 * @param deps - The submission ports and the handlers for the operations another module owns.
 * @param caller - The authenticated member the call acts for.
 * @param request - The operation and its arguments.
 */
export async function handleSubmissionBoundary(
  deps: SubmissionBoundaryDeps,
  caller: SubmissionBoundaryCaller,
  request: SubmissionBoundaryRequest,
): Promise<SubmissionBoundaryResponse> {
  if (typeof request.operation !== 'string' || !isOperation(request.operation)) {
    return {
      ok: false,
      operation: typeof request.operation === 'string' ? request.operation : '',
      status: 400,
      error: submissionFailure(
        'VALIDATION_FAILED',
        'OPERATION_UNKNOWN',
        'The submission boundary serves the nine operations C-072 declares.',
        { operation: 'ENUM_MISMATCH' },
      ),
    };
  }
  if (typeof request.args !== 'object' || request.args === null || Array.isArray(request.args)) {
    return refused(
      request.operation,
      submissionFailure(
        'VALIDATION_FAILED',
        'ARGS_MALFORMED',
        'The call carries no argument object.',
        {
          args: 'REQUIRED',
        },
      ),
    );
  }

  const session: SubmissionCaller = {
    kind: 'member',
    memberId: caller.memberId,
    ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
  };
  const args = request.args;

  switch (request.operation) {
    case 'createSubmission': {
      const clientSubmittedAt = optionalString(args, 'clientSubmittedAt');
      const clientRecordId = optionalString(args, 'clientRecordId');
      const result = await publishSubmission(session, deps.ports, {
        type: optionalString(args, 'type') ?? null,
        body: optionalString(args, 'body') ?? null,
        pillar: optionalString(args, 'pillar') ?? null,
        locationText: optionalString(args, 'locationText') ?? null,
        locationScope: optionalString(args, 'locationScope') ?? null,
        costBand: optionalString(args, 'costBand') ?? null,
        responsibleAuthority: optionalString(args, 'responsibleAuthority') ?? null,
        containsNamedEntity: args['containsNamedEntity'] === true,
        // The boundary is the internal creation path, used by assisted intake (`C-058`).
        source: 'assisted_intake',
        ...(clientSubmittedAt === undefined ? {} : { clientSubmittedAt }),
        // `C-072` names the intake record as the idempotency key of an assisted publication, and
        // `C-001` makes a `clientRecordId` permanent for that flow.
        ...(clientRecordId === undefined ? {} : { idempotencyKey: clientRecordId }),
      });
      return result.ok
        ? { ok: true, operation: request.operation, result }
        : refused(request.operation, result);
    }

    case 'getSubmission': {
      const reference = stringArg(args, 'reference');
      if (!reference.ok) return refused(request.operation, reference);
      const commentCursor = optionalString(args, 'commentCursor');
      const result = await readSubmissionRecord(session, deps.ports, {
        reference: reference.value,
        ...(commentCursor === undefined ? {} : { commentCursor }),
        ...(typeof args['commentLimit'] === 'number' ? { commentLimit: args['commentLimit'] } : {}),
      });
      return result.ok
        ? { ok: true, operation: request.operation, result }
        : refused(request.operation, result);
    }

    case 'listByWard': {
      const wardId = stringArg(args, 'wardId');
      if (!wardId.ok) return refused(request.operation, wardId);
      const cursor = optionalString(args, 'cursor');
      const result = await listWardSubmissions(session, deps.ports, {
        wardId: wardId.value,
        ...(typeof args['limit'] === 'number' ? { limit: args['limit'] } : {}),
        ...(cursor === undefined ? {} : { cursor }),
      });
      return result.ok
        ? { ok: true, operation: request.operation, result }
        : refused(request.operation, result);
    }

    case 'withdrawSubmission': {
      const reference = stringArg(args, 'reference');
      if (!reference.ok) return refused(request.operation, reference);
      const reason = optionalString(args, 'reason');
      const idempotencyKey = optionalString(args, 'idempotencyKey');
      const result = await withdrawSubmission(session, deps.ports, {
        reference: reference.value,
        ...(reason === undefined ? {} : { reason }),
        ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
      });
      return result.ok
        ? { ok: true, operation: request.operation, result }
        : refused(request.operation, result);
    }

    case 'findSimilar': {
      const body = stringArg(args, 'body');
      if (!body.ok) return refused(request.operation, body);
      const result = await findSimilarSubmissions(session, deps.ports, {
        body: body.value,
        ...(typeof args['candidateLimit'] === 'number'
          ? { candidateLimit: args['candidateLimit'] }
          : {}),
      });
      return result.ok
        ? { ok: true, operation: request.operation, result }
        : refused(request.operation, result);
    }

    case 'applyWardResolution':
      return {
        ok: true,
        operation: request.operation,
        result: await deps.delegated.applyWardResolution(args),
      };
    case 'recordBacking':
      return {
        ok: true,
        operation: request.operation,
        result: await deps.delegated.recordBacking(args),
      };
    case 'withdrawBacking':
      return {
        ok: true,
        operation: request.operation,
        result: await deps.delegated.withdrawBacking(args),
      };
    case 'countBackings':
      return {
        ok: true,
        operation: request.operation,
        result: await deps.delegated.countBackings(args),
      };
  }
}
