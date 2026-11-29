/**
 * Reading the live decision and its history (`C-074` `getLiveDecision`).
 *
 * The live decision is the version no other version supersedes. The superseded versions stay readable
 * and are returned newest first, because `FEAT-007` requires that a revision never erases the answer
 * it replaced.
 */
import {
  decisionFailure,
  type Decision,
  type DecisionCaller,
  type DecisionFailure,
} from '../entities.ts';
import type { DecisionPorts } from '../ports.ts';
import { storeUnavailable } from '../support.ts';

/** The `C-074` `getLiveDecision` request. */
export interface GetLiveDecisionInput {
  readonly submissionId: string;
}

/** The `C-074` `getLiveDecision` answer. */
export interface LiveDecisionRead {
  readonly ok: true;
  readonly decision: Decision | null;
  /** Every superseded version, newest first; never empty when the live decision is a revision. */
  readonly superseded: readonly Decision[];
}

/** The read result, or the refusal that stopped it. */
export type GetLiveDecisionResult = LiveDecisionRead | DecisionFailure;

/**
 * Reads one submission's live decision.
 *
 * @param caller - The staff session reading.
 * @param deps - The decision and case ports.
 * @param input - The submission identifier.
 */
export async function getLiveDecision(
  caller: DecisionCaller,
  deps: DecisionPorts,
  input: GetLiveDecisionInput,
): Promise<GetLiveDecisionResult> {
  if (caller.role !== 'response_staff' && caller.role !== 'operator') {
    return decisionFailure(
      'FORBIDDEN_ROLE',
      'ROLE_NOT_PERMITTED',
      'This read needs a response staff or operator session.',
    );
  }
  if (typeof input.submissionId !== 'string' || input.submissionId.trim() === '') {
    return decisionFailure(
      'VALIDATION_FAILED',
      'DECISION_READ_INVALID',
      'Name the submission whose decision you are reading.',
      { submissionId: 'REQUIRED' },
    );
  }

  let live: Decision | null;
  let versions: readonly Decision[];
  try {
    live = await deps.decisions.findLive(input.submissionId);
    versions = await deps.decisions.listVersions(input.submissionId);
  } catch {
    return storeUnavailable(
      'DECISION_STORE_UNAVAILABLE',
      'The decision could not be read. Try again in a moment.',
    );
  }

  return {
    ok: true,
    decision: live,
    superseded: versions.filter((version) => version.id !== live?.id),
  };
}
