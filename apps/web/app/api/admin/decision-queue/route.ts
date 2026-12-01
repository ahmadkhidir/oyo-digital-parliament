/**
 * `GET /api/admin/decision-queue` — the decision queue read (`C-040`, `FEAT-007`, `FEAT-008`,
 * `NFR-007`, `screens/15-decision-queue.md`).
 *
 * Response staff and operators only. The handler resolves the staff session and its second factor,
 * reads the contract's filters off the query and hands the caller to `readDecisionQueue`, which
 * decides what the queue holds: the twenty-one-day deadline, the overdue derivation, the exclusions
 * and the answer rate are computed from the record at the moment of the read and never stored here.
 *
 * `state` opens on `awaiting` — every submission that still owes an answer, due and overdue together
 * — because that is the queue's own work; `all` and `decided` stay reachable as the explicit history
 * view. An unknown `state` or a page size outside 1 to 50 is refused by the use case with its own
 * field map, so the handler forwards the raw value rather than restating the rule
 * (`apps/web/AGENTS.md` Discipline).
 *
 * A colleague's live reservation travels as its holder and expiry; the draft's content is never part
 * of this answer. A store that cannot answer is `SERVICE_DEGRADED` with the cause the domain names,
 * and the screen keeps the last successful queue and its `asAt` beside that refusal rather than this
 * handler inventing a queue it could not read.
 */
import type { NextRequest } from 'next/server';
import {
  readDecisionQueue,
  type DecisionCaller,
  type DecisionCaseStatus,
  type DecisionQueueRow,
} from '@odp/domain';
import { rateLimited } from '../../../../lib/http/rate-limit';
import { resolveLocale } from '../../../../lib/i18n/locale';
import { readCorrelationId } from '../../../../lib/logging';
import {
  asAtNow,
  decisionPortsFor,
  getDecisionRuntime,
} from '../../../(admin)/admin/queue/_lib/runtime';
import {
  boundaryFailure,
  failureResponse,
  readResponse,
  readStaffRouteSession,
  validationResponse,
} from '../../commitments/_lib/route-envelope';

export const dynamic = 'force-dynamic';

/**
 * One queue row, exactly the fields `C-040` declares.
 *
 * The domain row also carries the submission identifier, which the contract does not print and the
 * composer reaches through the reference it does. The projection is spelled out rather than spread
 * so a later domain field cannot reach the wire unannounced and a draft's text can never be added by
 * accident.
 */
interface QueueRowPayload {
  readonly reference: string;
  readonly ward?: { readonly id: string; readonly name: string };
  readonly submittedAt: string;
  readonly decisionDueAt: string;
  readonly daysRemaining: number;
  readonly daysOverdue: number | null;
  readonly status: DecisionCaseStatus;
  readonly backingCount: number;
  readonly checkedBackingCount: number;
  readonly decisionDraft: {
    readonly staffId: string;
    readonly staffDisplayName: string;
    readonly reservedUntil: string;
  } | null;
}

/** Projects one domain row onto the contract's row. */
function queueRow(row: DecisionQueueRow): QueueRowPayload {
  return {
    reference: row.reference,
    ...(row.ward === undefined ? {} : { ward: { id: row.ward.id, name: row.ward.name } }),
    submittedAt: row.submittedAt,
    decisionDueAt: row.decisionDueAt,
    daysRemaining: row.daysRemaining,
    daysOverdue: row.daysOverdue,
    status: row.status,
    backingCount: row.backingCount,
    checkedBackingCount: row.checkedBackingCount,
    decisionDraft:
      row.decisionDraft === null
        ? null
        : {
            staffId: row.decisionDraft.staffId,
            staffDisplayName: row.decisionDraft.staffDisplayName,
            reservedUntil: row.decisionDraft.reservedUntil,
          },
  };
}

/** Answers one page of the decision queue. */
async function handleGet(request: NextRequest): Promise<Response> {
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

  const session = await readStaffRouteSession();
  if (session.kind === 'degraded') {
    return failureResponse(
      boundaryFailure(
        'SERVICE_DEGRADED',
        'SESSION_STORE_UNAVAILABLE',
        'The session could not be read, so the queue cannot be shown.',
      ),
      correlationId,
    );
  }
  if (session.kind === 'challenge') {
    return failureResponse(
      boundaryFailure(
        'UNAUTHENTICATED',
        'SECOND_FACTOR_REQUIRED',
        'Confirm your second factor before reading the decision queue.',
        {},
        { recoveryPath: '/staff/2fa' },
      ),
      correlationId,
    );
  }
  if (session.kind === 'signed-out') {
    return failureResponse(
      boundaryFailure(
        'UNAUTHENTICATED',
        'STAFF_SESSION_REQUIRED',
        'Sign in to read the decision queue.',
        {},
        { recoveryPath: '/staff/sign-in' },
      ),
      correlationId,
    );
  }
  if (session.role !== 'response_staff' && session.role !== 'operator') {
    return failureResponse(
      boundaryFailure(
        'FORBIDDEN_ROLE',
        'DECISION_QUEUE_REQUIRES_RESPONSE_STAFF',
        'The decision queue is read by response staff or an operator.',
      ),
      correlationId,
    );
  }

  const url = request.nextUrl;
  const wardId = url.searchParams.get('wardId');
  const localGovernmentArea = url.searchParams.get('localGovernmentArea');
  const cursor = url.searchParams.get('cursor');
  const limit = url.searchParams.get('limit');

  const runtime = await getDecisionRuntime();
  const caller: DecisionCaller = {
    staffId: session.staffId,
    role: session.role,
    correlationId,
  };
  const result = await readDecisionQueue(caller, decisionPortsFor(runtime, await resolveLocale()), {
    state: url.searchParams.get('state') ?? 'awaiting',
    ...(wardId === null ? {} : { wardId }),
    ...(localGovernmentArea === null ? {} : { localGovernmentArea }),
    ...(cursor === null ? {} : { cursor }),
    ...(limit === null ? {} : { limit }),
  });

  if (!result.ok) return failureResponse(result, correlationId);

  return readResponse({
    correlationId,
    asAt: asAtNow(runtime),
    nextCursor: result.nextCursor,
    data: {
      answerRate: result.answerRate,
      dueTodayCount: result.dueTodayCount,
      overdueCount: result.overdueCount,
      rows: result.rows.map(queueRow),
    },
  });
}

/** Every answer carries the `C-001` rate-limit triple, a role refusal included. */
export const GET: (request: NextRequest) => Promise<Response> = rateLimited(handleGet);
