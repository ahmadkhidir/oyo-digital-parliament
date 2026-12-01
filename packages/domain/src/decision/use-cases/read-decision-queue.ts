/**
 * The decision queue read (`C-040`, `screens/15-decision-queue.md`).
 *
 * Reads the queue ordered by the twenty-one-day deadline, overdue first, excluding out-of-area,
 * withdrawn and legally withheld submissions. The read defaults to `awaiting`, every submission that
 * still owes an answer with due and overdue work together; `all` is the explicit history view a
 * reader chooses to see decided submissions beside them. The overdue state and the days on either
 * side of the deadline are derived from `submittedAt` and the clock at the moment of the read, never
 * stored. A colleague's reservation is reported by holder and expiry without exposing the draft's
 * content. The answer rate is computed from the same record.
 */
import {
  decisionFailure,
  type AnswerRateView,
  type DecisionCaller,
  type DecisionFailure,
  type DecisionQueueRow,
} from '../entities.ts';
import {
  answerRateView,
  fieldsOf,
  quarterStartOf,
  readInstant,
  readQueueCursor,
  readQueueLimit,
  readQueueState,
  toIsoSeconds,
} from '../policies.ts';
import type { DecisionPorts } from '../ports.ts';
import { storeUnavailable } from '../support.ts';

/** The `C-040` query, as the route handler receives it. */
export interface ReadDecisionQueueInput {
  readonly wardId?: unknown;
  readonly localGovernmentArea?: unknown;
  readonly state?: unknown;
  readonly cursor?: unknown;
  readonly limit?: unknown;
  /** The answer-rate window; defaults to the quarter the read falls in. */
  readonly periodStart?: unknown;
  readonly periodEnd?: unknown;
}

/** The `C-040` answer. */
export interface DecisionQueueRead {
  readonly ok: true;
  readonly answerRate: AnswerRateView;
  readonly dueTodayCount: number;
  readonly overdueCount: number;
  readonly rows: readonly DecisionQueueRow[];
  readonly nextCursor: string | null;
}

/** The `C-040` result, or the refusal that stopped it. */
export type ReadDecisionQueueResult = DecisionQueueRead | DecisionFailure;

/**
 * Reads one page of the queue.
 *
 * @param caller - The staff session reading.
 * @param deps - The queue, clock and identifier ports.
 * @param input - The filters, page and answer-rate window.
 */
export async function readDecisionQueue(
  caller: DecisionCaller,
  deps: DecisionPorts,
  input: ReadDecisionQueueInput,
): Promise<ReadDecisionQueueResult> {
  if (caller.role !== 'response_staff' && caller.role !== 'operator') {
    return decisionFailure(
      'FORBIDDEN_ROLE',
      'ROLE_NOT_PERMITTED',
      'This queue needs a response staff or operator session.',
    );
  }

  const state = readQueueState(input.state);
  const limit = readQueueLimit(input.limit);
  const fields = fieldsOf([state, limit]);

  const asOf = toIsoSeconds(deps.clock.now());
  const periodStart = readOptionalPeriod(input.periodStart, 'periodStart');
  const periodEnd = readOptionalPeriod(input.periodEnd, 'periodEnd');
  if (!periodStart.ok) fields[periodStart.field] = periodStart.reason;
  if (!periodEnd.ok) fields[periodEnd.field] = periodEnd.reason;
  if (Object.keys(fields).length > 0) {
    return decisionFailure(
      'VALIDATION_FAILED',
      'DECISION_QUEUE_QUERY_INVALID',
      'Check the queue filters and try again.',
      fields,
    );
  }
  if (!state.ok || !limit.ok || !periodStart.ok || !periodEnd.ok) {
    return decisionFailure(
      'VALIDATION_FAILED',
      'DECISION_QUEUE_QUERY_INVALID',
      'Check the queue filters and try again.',
    );
  }

  const window = {
    periodStart: periodStart.value ?? quarterStartOf(asOf),
    periodEnd: periodEnd.value ?? asOf,
  };

  const wardId = readFilter(input.wardId);
  const localGovernmentArea = readFilter(input.localGovernmentArea);
  if (typeof input.wardId === 'string' && wardId === null) {
    return decisionFailure(
      'VALIDATION_FAILED',
      'DECISION_QUEUE_QUERY_INVALID',
      'The ward filter is empty.',
      { wardId: 'PATTERN_MISMATCH' },
    );
  }
  if (typeof input.localGovernmentArea === 'string' && localGovernmentArea === null) {
    return decisionFailure(
      'VALIDATION_FAILED',
      'DECISION_QUEUE_QUERY_INVALID',
      'The local government area filter is empty.',
      { localGovernmentArea: 'PATTERN_MISMATCH' },
    );
  }

  let page: Awaited<ReturnType<DecisionPorts['queue']['readQueue']>>;
  let counts: Awaited<ReturnType<DecisionPorts['queue']['readAnswerRate']>>;
  const cursor = readQueueCursor(input.cursor);
  try {
    page = await deps.queue.readQueue({
      state: state.value,
      ...(wardId === null ? {} : { wardId }),
      ...(localGovernmentArea === null ? {} : { localGovernmentArea }),
      ...(cursor === null ? {} : { cursor }),
      limit: limit.value,
      at: asOf,
    });
    counts = await deps.queue.readAnswerRate({
      periodStart: window.periodStart,
      periodEnd: window.periodEnd,
      at: asOf,
    });
  } catch {
    return storeUnavailable(
      'DECISION_QUEUE_UNAVAILABLE',
      'The queue could not be read. The last successful read and its time are shown instead.',
    );
  }

  return {
    ok: true,
    answerRate: answerRateView({
      answeredWithin21Days: counts.answeredWithin21Days,
      eligible: counts.eligible,
      periodStart: window.periodStart,
      periodEnd: window.periodEnd,
    }),
    dueTodayCount: page.dueTodayCount,
    overdueCount: page.overdueCount,
    rows: page.rows,
    nextCursor: page.nextCursor,
  };
}

/** Reads a filter value; an empty or non-string value is no filter at all. */
function readFilter(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/** Reads an optional `C-001` instant. */
function readOptionalPeriod(
  value: unknown,
  field: string,
):
  | { readonly ok: true; readonly value: string | null }
  | { readonly ok: false; readonly field: string; readonly reason: 'PATTERN_MISMATCH' } {
  if (value === undefined || value === null || value === '') return { ok: true, value: null };
  const instant = readInstant(value);
  return instant === null
    ? { ok: false, field, reason: 'PATTERN_MISMATCH' }
    : { ok: true, value: instant };
}
