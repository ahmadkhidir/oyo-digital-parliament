/**
 * The discourse boundary (`C-073`).
 *
 * One internal RPC surface owns `Comment`, `Rule`, `ModerationAction` and `Appeal`. This module owns the
 * comment operations, the rule read and the advisory label; the moderation action and the appeal
 * decision belong to the moderation module (`C-049` to `C-052`), so this boundary binds them as
 * delegated handlers rather than restating their rules. The caller is the authenticated component,
 * supplied beside the request: `C-073` is internal-only, and a component named inside the payload could
 * claim to be any component it liked.
 *
 * `listOpenRemovals` is a read over the moderation log, so it is hosted here: the boundary is the one
 * place a staff surface reads the comment, rule and action shapes together without a member name or
 * number.
 */
import {
  discourseFailure,
  type DiscourseCaller,
  type DiscourseFailure,
  type DiscourseFailureCode,
  type DiscourseStaffRole,
} from './entities.ts';
import type { DiscoursePorts } from './ports.ts';
import {
  attachRoutingFlag,
  listComments,
  listOpenRemovals,
  listRules,
  postComment,
} from './use-cases/index.ts';

/** The eight operations `C-073` declares. */
export const DISCOURSE_BOUNDARY_OPERATIONS = [
  'createComment',
  'listComments',
  'applyModerationAction',
  'createAppeal',
  'decideAppeal',
  'listOpenRemovals',
  'listRules',
  'attachRoutingFlag',
] as const;

/** One of the boundary's operations. */
export type DiscourseBoundaryOperation = (typeof DISCOURSE_BOUNDARY_OPERATIONS)[number];

/** An operation the moderation module owns, bound by the composition root. */
export type DelegatedDiscourseOperation = (
  args: Readonly<Record<string, unknown>>,
) => Promise<unknown>;

/** The handlers `C-073` hosts but this module does not own. */
export interface DelegatedDiscourseOperations {
  readonly applyModerationAction: DelegatedDiscourseOperation;
  readonly createAppeal: DelegatedDiscourseOperation;
  readonly decideAppeal: DelegatedDiscourseOperation;
}

/** What the boundary needs to do its work. */
export interface DiscourseBoundaryDeps {
  readonly ports: DiscoursePorts;
  readonly delegated: DelegatedDiscourseOperations;
}

/** The authenticated caller, from the service credential, not from the payload. */
export type DiscourseBoundaryCaller =
  | { readonly kind: 'member'; readonly memberId: string; readonly correlationId?: string }
  | {
      readonly kind: 'staff';
      readonly staffId: string;
      readonly role: DiscourseStaffRole;
      readonly correlationId?: string;
    }
  | { readonly kind: 'system'; readonly actorId: string; readonly correlationId?: string };

/** The wire request: an operation and its arguments. */
export interface DiscourseBoundaryRequest {
  readonly operation: string;
  readonly args: Readonly<Record<string, unknown>>;
}

/** One answer from the boundary. */
export type DiscourseBoundaryResponse =
  | { readonly ok: true; readonly operation: DiscourseBoundaryOperation; readonly result: unknown }
  | {
      readonly ok: false;
      /** The requested operation, which may be outside the surface. */
      readonly operation: string;
      readonly status: 400 | 401 | 403 | 404 | 409 | 422 | 423 | 429 | 503;
      readonly error: DiscourseFailure;
    };

/** Which HTTP status a `C-001` code carries. */
function statusFor(
  code: DiscourseFailureCode,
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

function isOperation(value: string): value is DiscourseBoundaryOperation {
  return (DISCOURSE_BOUNDARY_OPERATIONS as readonly string[]).includes(value);
}

/** Whether a delegated result is a `C-001` refusal the boundary should map to a status. */
function isDiscourseFailure(value: unknown): value is DiscourseFailure {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    record['ok'] === false &&
    typeof record['code'] === 'string' &&
    typeof record['cause'] === 'string' &&
    typeof record['message'] === 'string' &&
    typeof record['fields'] === 'object'
  );
}

function isFailureCode(value: string): value is DiscourseFailureCode {
  return (
    value === 'VALIDATION_FAILED' ||
    value === 'UNAUTHENTICATED' ||
    value === 'FORBIDDEN_ROLE' ||
    value === 'NOT_FOUND' ||
    value === 'CONFLICT_ALREADY_DECIDED' ||
    value === 'POLICY_VIOLATION' ||
    value === 'RATE_LIMITED' ||
    value === 'LEGAL_HOLD' ||
    value === 'SERVICE_DEGRADED'
  );
}

function refused(
  operation: DiscourseBoundaryOperation,
  failure: DiscourseFailure,
): DiscourseBoundaryResponse {
  return { ok: false, operation, status: statusFor(failure.code), error: failure };
}

/** Reads a required string argument, or refuses it with the `C-001` field token. */
function stringArg(
  args: Readonly<Record<string, unknown>>,
  key: string,
): { readonly ok: true; readonly value: string } | DiscourseFailure {
  const value = args[key];
  return typeof value === 'string' && value.length > 0
    ? { ok: true, value }
    : discourseFailure(
        'VALIDATION_FAILED',
        'BOUNDARY_ARGUMENT_MISSING',
        `The call has no ${key}.`,
        {
          [key]: 'REQUIRED',
        },
      );
}

/** Reads an optional string argument without inventing a value for it. */
function optionalString(args: Readonly<Record<string, unknown>>, key: string): string | undefined {
  const value = args[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** Wraps a delegated result, mapping a typed `C-001` refusal instead of burying it in an `ok` answer. */
function delegatedResult(
  operation: DiscourseBoundaryOperation,
  result: unknown,
): DiscourseBoundaryResponse {
  if (isDiscourseFailure(result) && isFailureCode(result.code)) {
    return refused(operation, result);
  }
  return { ok: true, operation, result };
}

/**
 * Handles one `C-073` call.
 *
 * @param deps - The discourse ports and the handlers for the operations the moderation module owns.
 * @param caller - The authenticated component the call acts for.
 * @param request - The operation and its arguments.
 */
export async function handleDiscourseBoundary(
  deps: DiscourseBoundaryDeps,
  caller: DiscourseBoundaryCaller,
  request: DiscourseBoundaryRequest,
): Promise<DiscourseBoundaryResponse> {
  if (typeof request.operation !== 'string' || !isOperation(request.operation)) {
    return {
      ok: false,
      operation: typeof request.operation === 'string' ? request.operation : '',
      status: 400,
      error: discourseFailure(
        'VALIDATION_FAILED',
        'OPERATION_UNKNOWN',
        'The discourse boundary serves the eight operations C-073 declares.',
        { operation: 'ENUM_MISMATCH' },
      ),
    };
  }
  if (typeof request.args !== 'object' || request.args === null || Array.isArray(request.args)) {
    return refused(
      request.operation,
      discourseFailure(
        'VALIDATION_FAILED',
        'ARGS_MALFORMED',
        'The call carries no argument object.',
        { args: 'REQUIRED' },
      ),
    );
  }

  const session: DiscourseCaller = caller;
  const args = request.args;

  switch (request.operation) {
    case 'createComment': {
      const reference = stringArg(args, 'reference');
      if (!reference.ok) return refused(request.operation, reference);
      const body = stringArg(args, 'body');
      if (!body.ok) return refused(request.operation, body);
      const idempotencyKey = optionalString(args, 'idempotencyKey');
      const containsNamedEntity = args['containsNamedEntity'];
      if (
        containsNamedEntity !== undefined &&
        containsNamedEntity !== null &&
        typeof containsNamedEntity !== 'boolean'
      ) {
        return refused(
          request.operation,
          discourseFailure(
            'VALIDATION_FAILED',
            'BOUNDARY_ARGUMENT_INVALID',
            'The declaration must be true or false.',
            { containsNamedEntity: 'PATTERN_MISMATCH' },
          ),
        );
      }
      const result = await postComment(session, deps.ports, {
        reference: reference.value,
        body: body.value,
        ...(typeof containsNamedEntity === 'boolean' ? { containsNamedEntity } : {}),
        routingFlag: optionalString(args, 'routingFlag') ?? null,
        ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
      });
      return result.ok
        ? { ok: true, operation: request.operation, result }
        : refused(request.operation, result);
    }

    case 'listComments': {
      const submissionId = stringArg(args, 'submissionId');
      if (!submissionId.ok) return refused(request.operation, submissionId);
      const cursor = optionalString(args, 'cursor');
      const result = await listComments(session, deps.ports, {
        submissionId: submissionId.value,
        ...(cursor === undefined ? {} : { cursor }),
        ...(typeof args['limit'] === 'number' ? { limit: args['limit'] } : {}),
      });
      return result.ok
        ? { ok: true, operation: request.operation, result }
        : refused(request.operation, result);
    }

    case 'listRules': {
      const result = await listRules(session, deps.ports);
      return result.ok
        ? { ok: true, operation: request.operation, result }
        : refused(request.operation, result);
    }

    case 'listOpenRemovals': {
      const result = await listOpenRemovals(session, deps.ports);
      return result.ok
        ? { ok: true, operation: request.operation, result }
        : refused(request.operation, result);
    }

    case 'attachRoutingFlag': {
      const commentId = stringArg(args, 'commentId');
      if (!commentId.ok) return refused(request.operation, commentId);
      const routingFlag = stringArg(args, 'routingFlag');
      if (!routingFlag.ok) return refused(request.operation, routingFlag);
      const result = await attachRoutingFlag(session, deps.ports, {
        commentId: commentId.value,
        routingFlag: routingFlag.value,
      });
      return result.ok
        ? { ok: true, operation: request.operation, result }
        : refused(request.operation, result);
    }

    case 'applyModerationAction':
      return delegatedResult(request.operation, await deps.delegated.applyModerationAction(args));
    case 'createAppeal':
      return delegatedResult(request.operation, await deps.delegated.createAppeal(args));
    case 'decideAppeal':
      return delegatedResult(request.operation, await deps.delegated.decideAppeal(args));
  }
}
