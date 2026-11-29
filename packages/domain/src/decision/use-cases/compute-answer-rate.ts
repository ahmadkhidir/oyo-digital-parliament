/**
 * The answer rate (`C-074` `computeAnswerRate`, `FEAT-008`, `analytics.md`).
 *
 * Computed from the record, never from an editable figure: the share of in-state submissions published
 * in a period that received a published decision within twenty-one days, excluding submissions
 * withdrawn before a decision and excluding out-of-area submissions, with withheld submissions kept in
 * the denominator until they are cleared.
 */
import {
  decisionFailure,
  type AnswerRateView,
  type DecisionCaller,
  type DecisionFailure,
} from '../entities.ts';
import { answerRateView, readInstant, toIsoSeconds } from '../policies.ts';
import type { DecisionPorts } from '../ports.ts';
import { storeUnavailable } from '../support.ts';

/** The `C-074` `computeAnswerRate` request. */
export interface ComputeAnswerRateInput {
  readonly periodStart: unknown;
  readonly periodEnd: unknown;
}

/** The `C-074` `computeAnswerRate` answer, with the counts the figure is made of. */
export interface AnswerRateComputation extends AnswerRateView {
  readonly ok: true;
  readonly excludedOutOfArea: number;
  readonly excludedWithdrawnBeforeDecision: number;
  readonly withheldInDenominator: number;
  readonly computedAt: string;
}

/** The read result, or the refusal that stopped it. */
export type ComputeAnswerRateResult = AnswerRateComputation | DecisionFailure;

/**
 * Computes the published answer rate for one period.
 *
 * @param caller - The staff session reading.
 * @param deps - The queue and clock ports.
 * @param input - The inclusive period.
 */
export async function computeAnswerRate(
  caller: DecisionCaller,
  deps: DecisionPorts,
  input: ComputeAnswerRateInput,
): Promise<ComputeAnswerRateResult> {
  if (caller.role !== 'response_staff' && caller.role !== 'operator') {
    return decisionFailure(
      'FORBIDDEN_ROLE',
      'ROLE_NOT_PERMITTED',
      'This read needs a response staff or operator session.',
    );
  }

  const periodStart = readInstant(input.periodStart);
  const periodEnd = readInstant(input.periodEnd);
  if (periodStart === null || periodEnd === null) {
    return decisionFailure(
      'VALIDATION_FAILED',
      'ANSWER_RATE_WINDOW_INVALID',
      'The answer rate needs a start and an end for the period it covers.',
      {
        ...(periodStart === null ? { periodStart: 'PATTERN_MISMATCH' as const } : {}),
        ...(periodEnd === null ? { periodEnd: 'PATTERN_MISMATCH' as const } : {}),
      },
    );
  }
  if (Date.parse(periodEnd) < Date.parse(periodStart)) {
    return decisionFailure(
      'VALIDATION_FAILED',
      'ANSWER_RATE_WINDOW_INVALID',
      'The period ends before it starts.',
      { periodEnd: 'OUT_OF_BAND' },
    );
  }

  const computedAt = toIsoSeconds(deps.clock.now());
  let counts: Awaited<ReturnType<DecisionPorts['queue']['readAnswerRate']>>;
  try {
    counts = await deps.queue.readAnswerRate({ periodStart, periodEnd, at: computedAt });
  } catch {
    return storeUnavailable(
      'DECISION_QUEUE_UNAVAILABLE',
      'The answer rate could not be computed. Try again in a moment.',
    );
  }

  return {
    ok: true,
    ...answerRateView({
      answeredWithin21Days: counts.answeredWithin21Days,
      eligible: counts.eligible,
      periodStart,
      periodEnd,
    }),
    excludedOutOfArea: counts.excludedOutOfArea,
    excludedWithdrawnBeforeDecision: counts.excludedWithdrawnBeforeDecision,
    withheldInDenominator: counts.withheldInDenominator,
    computedAt,
  };
}
