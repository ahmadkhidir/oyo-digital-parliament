/**
 * The backing summary for one submission (`C-017` `counts`, `C-072` `countBackings`, `FEAT-005`).
 *
 * The number is distinct members, not a weighted score: the Checked share and the ward spread are
 * published beside it so a reader judges the trust behind the count themselves. The summary is public
 * record data, so any caller the boundary admits may read it, and the caller context is accepted only
 * to keep the use-case signature uniform.
 *
 * `countState` is `under_review` while the concentration rule holds the count (`C-085`); the rule is
 * evaluated at read time, so a count cannot stay held by accident after the window clears.
 */
import type { SubmissionCaller } from '../../entities.ts';
import { isSubmissionReference } from '../../policies.ts';
import { backingFailure, type BackingCounts, type BackingFailure } from '../entities.ts';
import type { BackingPorts } from '../ports.ts';
import { nowIso, readBackingCounts } from './support.ts';

/** The `C-072` `countBackings` request. */
export interface CountBackingsInput {
  /** The submission's public reference. */
  readonly reference: string;
}

/** The summary answer. */
export interface CountBackingsResultOk {
  readonly ok: true;
  readonly submissionId: string;
  readonly counts: BackingCounts;
}

/** The summary, or the refusal that stopped it. */
export type CountBackingsResult = CountBackingsResultOk | BackingFailure;

/**
 * Reads one submission's backing summary.
 *
 * @param caller - The authenticated component the boundary acts for; the summary itself is public.
 * @param deps - The submission, backing and clock ports.
 * @param input - The submission reference.
 */
export async function countBackings(
  caller: SubmissionCaller,
  deps: BackingPorts,
  input: CountBackingsInput,
): Promise<CountBackingsResult> {
  void caller;

  if (!isSubmissionReference(input.reference)) {
    return backingFailure(
      'VALIDATION_FAILED',
      'SUBMISSION_REFERENCE_INVALID',
      'That reference is not one the record uses.',
      { reference: 'PATTERN_MISMATCH' },
    );
  }

  let submission: Awaited<ReturnType<BackingPorts['submissions']['findByReference']>>;
  try {
    submission = await deps.submissions.findByReference(input.reference);
  } catch {
    return backingFailure(
      'SERVICE_DEGRADED',
      'SUBMISSION_STORE_UNAVAILABLE',
      'The backing count could not be read. Try again in a moment.',
    );
  }
  if (submission === null) {
    return backingFailure('NOT_FOUND', 'SUBMISSION_NOT_FOUND', 'That submission does not exist.');
  }

  let counts: BackingCounts;
  try {
    counts = await readBackingCounts(deps, submission.id, nowIso(deps));
  } catch {
    return backingFailure(
      'SERVICE_DEGRADED',
      'BACKING_STORE_UNAVAILABLE',
      'The backing count could not be read. Try again in a moment.',
    );
  }

  return { ok: true, submissionId: submission.id, counts };
}
