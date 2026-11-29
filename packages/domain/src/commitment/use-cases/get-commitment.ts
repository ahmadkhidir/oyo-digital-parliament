/**
 * Reading one commitment (`C-074` `getCommitment`).
 *
 * The read carries the withdrawal marker: a commitment whose submission its author withdrew stays in
 * the register with `withdrawnByAuthor: true` and the instant, because a promise is not undone by the
 * author walking away (`FEAT-007`, `FEAT-008`).
 */
import {
  commitmentFailure,
  type Commitment,
  type CommitmentCaller,
  type CommitmentFailure,
} from '../entities.ts';
import type { CommitmentPorts } from '../ports.ts';
import { storeUnavailable } from '../support.ts';

/** The `C-074` `getCommitment` request. */
export interface GetCommitmentInput {
  readonly commitmentId: string;
}

/** The `C-074` `getCommitment` answer. */
export interface CommitmentRead {
  readonly ok: true;
  readonly commitment: Commitment;
}

/** The read result, or the refusal that stopped it. */
export type GetCommitmentResult = CommitmentRead | CommitmentFailure;

/**
 * Reads one commitment from the register.
 *
 * @param caller - The staff session reading.
 * @param deps - The commitment port.
 * @param input - The commitment identifier.
 */
export async function getCommitment(
  caller: CommitmentCaller,
  deps: CommitmentPorts,
  input: GetCommitmentInput,
): Promise<GetCommitmentResult> {
  if (caller.role !== 'response_staff' && caller.role !== 'operator') {
    return commitmentFailure(
      'FORBIDDEN_ROLE',
      'ROLE_NOT_PERMITTED',
      'This read needs a response staff or operator session.',
    );
  }
  if (typeof input.commitmentId !== 'string' || input.commitmentId.trim() === '') {
    return commitmentFailure(
      'VALIDATION_FAILED',
      'COMMITMENT_READ_INVALID',
      'Name the commitment you are reading.',
      { commitmentId: 'REQUIRED' },
    );
  }

  let commitment: Commitment | null;
  try {
    commitment = await deps.commitments.findById(input.commitmentId);
  } catch {
    return storeUnavailable(
      'COMMITMENT_STORE_UNAVAILABLE',
      'That commitment could not be read. Try again in a moment.',
    );
  }
  if (commitment === null) {
    return commitmentFailure(
      'NOT_FOUND',
      'COMMITMENT_NOT_FOUND',
      'That commitment does not exist.',
    );
  }
  return { ok: true, commitment };
}
