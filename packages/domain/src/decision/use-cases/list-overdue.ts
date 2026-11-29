/**
 * The overdue set (`C-074` `listOverdue`, `FEAT-007`, `FEAT-008`).
 *
 * A submission is overdue when it is still awaiting a decision past twenty-one days from publication.
 * Overdue is derived from `submittedAt`, `status` and the clock at the moment of the read; no flag is
 * stored. Out-of-area submissions are excluded, because no decision was promised for them.
 */
import {
  decisionFailure,
  type DecisionCaller,
  type DecisionFailure,
  type OverdueSubmission,
} from '../entities.ts';
import { toIsoSeconds } from '../policies.ts';
import type { DecisionPorts } from '../ports.ts';
import { storeUnavailable } from '../support.ts';

/** `C-074` fixes no page size; the boundary bounds the read the same way a page is bounded. */
export const OVERDUE_LIMIT_DEFAULT = 50;

/** The `C-074` `listOverdue` request. */
export interface ListOverdueInput {
  readonly limit?: unknown;
}

/** The `C-074` `listOverdue` answer. */
export interface OverdueRead {
  readonly ok: true;
  readonly asOf: string;
  readonly rows: readonly OverdueSubmission[];
}

/** The read result, or the refusal that stopped it. */
export type ListOverdueResult = OverdueRead | DecisionFailure;

/**
 * Lists the submissions past the twenty-one-day deadline.
 *
 * @param caller - The staff session reading.
 * @param deps - The queue and clock ports.
 * @param input - The optional page size.
 */
export async function listOverdue(
  caller: DecisionCaller,
  deps: DecisionPorts,
  input: ListOverdueInput = {},
): Promise<ListOverdueResult> {
  if (caller.role !== 'response_staff' && caller.role !== 'operator') {
    return decisionFailure(
      'FORBIDDEN_ROLE',
      'ROLE_NOT_PERMITTED',
      'This read needs a response staff or operator session.',
    );
  }

  const limit = readLimit(input.limit);
  if (limit === null) {
    return decisionFailure(
      'VALIDATION_FAILED',
      'DECISION_READ_INVALID',
      'The page size must be between 1 and 50.',
      { limit: 'OUT_OF_BAND' },
    );
  }

  const asOf = toIsoSeconds(deps.clock.now());
  try {
    const rows = await deps.queue.listOverdue({ at: asOf, limit });
    return { ok: true, asOf, rows };
  } catch {
    return storeUnavailable(
      'DECISION_QUEUE_UNAVAILABLE',
      'The overdue set could not be read. Try again in a moment.',
    );
  }
}

/** Reads the page size under the `C-001` convention. */
function readLimit(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return OVERDUE_LIMIT_DEFAULT;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= OVERDUE_LIMIT_DEFAULT ? parsed : null;
}
