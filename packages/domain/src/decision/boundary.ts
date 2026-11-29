/**
 * The decision and commitment boundary (`C-074`).
 *
 * One internal RPC surface owns `Decision`, `Commitment` and `CommitmentStatusChange`, and computes
 * the overdue set and the answer rate from the record. The surface is internal-only: the caller is the
 * authenticated component, supplied beside the request, and each operation's rule runs inside the
 * use case that owns it. Nothing here restates a rule; the boundary routes and maps status only.
 *
 * `getLiveDecision`, `publishDecision`, `reviseDecision`, `listOverdue` and `computeAnswerRate` are
 * the decision module's; `createCommitment`, `changeCommitmentStatus` and `getCommitment` are the
 * commitment module's. The two modules stay independent: this boundary is the only place one is
 * called from the other's side of the surface.
 */
import { decisionFailure, type DecisionCaller, type DecisionFailure } from './entities.ts';
import type { DecisionPorts } from './ports.ts';
import {
  computeAnswerRate,
  getLiveDecision,
  listOverdue,
  publishDecision,
  readDecisionQueue,
  reviseDecision,
} from './use-cases/index.ts';
import type { CommitmentCaller, CommitmentPorts } from '../commitment/index.ts';
import { changeCommitmentStatus, createCommitment, getCommitment } from '../commitment/index.ts';

/** The eight operations `C-074` declares. */
export const DECISION_BOUNDARY_OPERATIONS = [
  'getLiveDecision',
  'publishDecision',
  'reviseDecision',
  'createCommitment',
  'changeCommitmentStatus',
  'listOverdue',
  'computeAnswerRate',
  'getCommitment',
] as const;

/** One of the boundary's operations. */
export type DecisionBoundaryOperation = (typeof DECISION_BOUNDARY_OPERATIONS)[number];

/** What the boundary needs to do its work. */
export interface DecisionBoundaryDeps {
  readonly decision: DecisionPorts;
  readonly commitment: CommitmentPorts;
}

/** The authenticated caller, from the service credential, not from the payload. */
export interface DecisionBoundaryCaller {
  readonly staffId: string;
  readonly role: DecisionCaller['role'];
  readonly correlationId?: string;
}

/** The wire request: an operation and its arguments. */
export interface DecisionBoundaryRequest {
  readonly operation: string;
  readonly args: Readonly<Record<string, unknown>>;
}

/** One answer from the boundary. */
export type DecisionBoundaryResponse =
  | { readonly ok: true; readonly operation: DecisionBoundaryOperation; readonly result: unknown }
  | {
      readonly ok: false;
      readonly operation: string;
      readonly status: 400 | 403 | 404 | 409 | 422 | 423 | 503;
      readonly error: DecisionFailure;
    };

/** Which HTTP status a `C-001` code carries. */
function statusFor(code: DecisionFailure['code']): 400 | 403 | 404 | 409 | 422 | 423 | 503 {
  switch (code) {
    case 'VALIDATION_FAILED':
      return 400;
    case 'FORBIDDEN_ROLE':
      return 403;
    case 'NOT_FOUND':
      return 404;
    case 'CONFLICT_ALREADY_DECIDED':
    case 'CONFLICT_RESERVED':
      return 409;
    case 'POLICY_VIOLATION':
      return 422;
    case 'LEGAL_HOLD':
      return 423;
    case 'SERVICE_DEGRADED':
      return 503;
  }
}

function isOperation(value: string): value is DecisionBoundaryOperation {
  return (DECISION_BOUNDARY_OPERATIONS as readonly string[]).includes(value);
}

function refused(
  operation: DecisionBoundaryOperation,
  failure: DecisionFailure,
): DecisionBoundaryResponse {
  return { ok: false, operation, status: statusFor(failure.code), error: failure };
}

/** Reads a required string argument, or refuses it with the `C-001` field token. */
function stringArg(
  args: Readonly<Record<string, unknown>>,
  key: string,
): { readonly ok: true; readonly value: string } | DecisionFailure {
  const value = args[key];
  return typeof value === 'string' && value.length > 0
    ? { ok: true, value }
    : decisionFailure('VALIDATION_FAILED', 'BOUNDARY_ARGUMENT_MISSING', `The call has no ${key}.`, {
        [key]: 'REQUIRED',
      });
}

/** Reads the operation's optional fields without inventing a value for them. */
function optional(args: Readonly<Record<string, unknown>>, key: string): unknown {
  return args[key];
}

/** The actor as both modules spell a caller. */
function callers(caller: DecisionBoundaryCaller): {
  readonly decision: DecisionCaller;
  readonly commitment: CommitmentCaller;
} {
  const base = {
    staffId: caller.staffId,
    role: caller.role,
    ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
  };
  return { decision: base, commitment: base };
}

/**
 * Handles one `C-074` call.
 *
 * @param deps - The decision and commitment port bundles.
 * @param caller - The authenticated component's acting staff member.
 * @param request - The operation and its arguments.
 */
export async function handleDecisionBoundary(
  deps: DecisionBoundaryDeps,
  caller: DecisionBoundaryCaller,
  request: DecisionBoundaryRequest,
): Promise<DecisionBoundaryResponse> {
  if (typeof request.operation !== 'string' || !isOperation(request.operation)) {
    return {
      ok: false,
      operation: typeof request.operation === 'string' ? request.operation : '',
      status: 400,
      error: decisionFailure(
        'VALIDATION_FAILED',
        'OPERATION_UNKNOWN',
        'The decision boundary serves the eight operations C-074 declares.',
        { operation: 'ENUM_MISMATCH' },
      ),
    };
  }
  if (typeof request.args !== 'object' || request.args === null || Array.isArray(request.args)) {
    return refused(
      request.operation,
      decisionFailure(
        'VALIDATION_FAILED',
        'ARGS_MALFORMED',
        'The call carries no argument object.',
        { args: 'REQUIRED' },
      ),
    );
  }

  const actors = callers(caller);
  const args = request.args;

  switch (request.operation) {
    case 'getLiveDecision': {
      const submissionId = stringArg(args, 'submissionId');
      if (!submissionId.ok) return refused(request.operation, submissionId);
      const result = await getLiveDecision(actors.decision, deps.decision, {
        submissionId: submissionId.value,
      });
      return result.ok
        ? { ok: true, operation: request.operation, result }
        : refused(request.operation, result);
    }

    case 'publishDecision': {
      const reference = stringArg(args, 'reference');
      if (!reference.ok) return refused(request.operation, reference);
      const draftId = optional(args, 'decisionDraftId');
      const idempotencyKey = optional(args, 'idempotencyKey');
      const result = await publishDecision(actors.decision, deps.decision, {
        reference: reference.value,
        ...(typeof draftId === 'string' ? { decisionDraftId: draftId } : {}),
        type: optional(args, 'type'),
        reason: optional(args, 'reason'),
        authority: optional(args, 'authority'),
        owner: optional(args, 'owner'),
        costBand: optional(args, 'costBand'),
        targetDate: optional(args, 'targetDate'),
        pillar: optional(args, 'pillar'),
        ...(typeof idempotencyKey === 'string' ? { idempotencyKey } : {}),
      });
      return result.ok
        ? { ok: true, operation: request.operation, result }
        : refused(request.operation, result);
    }

    case 'reviseDecision': {
      const supersedes = stringArg(args, 'supersedesDecisionId');
      if (!supersedes.ok) return refused(request.operation, supersedes);
      const idempotencyKey = optional(args, 'idempotencyKey');
      const result = await reviseDecision(actors.decision, deps.decision, {
        supersedesDecisionId: supersedes.value,
        type: optional(args, 'type'),
        reason: optional(args, 'reason'),
        authority: optional(args, 'authority'),
        owner: optional(args, 'owner'),
        costBand: optional(args, 'costBand'),
        targetDate: optional(args, 'targetDate'),
        pillar: optional(args, 'pillar'),
        ...(typeof idempotencyKey === 'string' ? { idempotencyKey } : {}),
      });
      return result.ok
        ? { ok: true, operation: request.operation, result }
        : refused(request.operation, result);
    }

    case 'createCommitment': {
      const submissionId = stringArg(args, 'submissionId');
      if (!submissionId.ok) return refused(request.operation, submissionId);
      const idempotencyKey = optional(args, 'idempotencyKey');
      const result = await createCommitment(actors.commitment, deps.commitment, {
        submissionId: submissionId.value,
        owner: optional(args, 'owner'),
        costBand: optional(args, 'costBand'),
        targetDate: optional(args, 'targetDate'),
        pillar: optional(args, 'pillar'),
        ...(typeof idempotencyKey === 'string' ? { idempotencyKey } : {}),
      });
      return result.ok
        ? { ok: true, operation: request.operation, result }
        : refused(request.operation, result);
    }

    case 'changeCommitmentStatus': {
      const commitmentId = stringArg(args, 'commitmentId');
      if (!commitmentId.ok) return refused(request.operation, commitmentId);
      const idempotencyKey = optional(args, 'idempotencyKey');
      const result = await changeCommitmentStatus(actors.commitment, deps.commitment, {
        commitmentId: commitmentId.value,
        toStatus: optional(args, 'toStatus'),
        reason: optional(args, 'reason'),
        changedAt: optional(args, 'changedAt'),
        ...(typeof idempotencyKey === 'string' ? { idempotencyKey } : {}),
      });
      return result.ok
        ? { ok: true, operation: request.operation, result }
        : refused(request.operation, result);
    }

    case 'listOverdue': {
      const result = await listOverdue(actors.decision, deps.decision, {
        limit: optional(args, 'limit'),
      });
      return result.ok
        ? { ok: true, operation: request.operation, result }
        : refused(request.operation, result);
    }

    case 'computeAnswerRate': {
      const result = await computeAnswerRate(actors.decision, deps.decision, {
        periodStart: optional(args, 'periodStart'),
        periodEnd: optional(args, 'periodEnd'),
      });
      return result.ok
        ? { ok: true, operation: request.operation, result }
        : refused(request.operation, result);
    }

    case 'getCommitment': {
      const commitmentId = stringArg(args, 'commitmentId');
      if (!commitmentId.ok) return refused(request.operation, commitmentId);
      const result = await getCommitment(actors.commitment, deps.commitment, {
        commitmentId: commitmentId.value,
      });
      return result.ok
        ? { ok: true, operation: request.operation, result }
        : refused(request.operation, result);
    }
  }
}

/**
 * The queue read as an internal operation.
 *
 * `C-040` is an HTTP route handler rather than a `C-074` operation, so the boundary does not host it;
 * the route handler calls {@link readDecisionQueue} through this re-export instead.
 */
export { readDecisionQueue };
