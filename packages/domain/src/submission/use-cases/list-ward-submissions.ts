/**
 * One ward's published submissions (`C-072` `listByWard`).
 *
 * The list is the record the public already sees: a draft is private, and a withdrawn, withheld or
 * out-of-area submission is not what a ward list presents. Nothing here is a member register: the rows
 * carry the pseudonymous author reference the record already holds and never a name or a number
 * (`packages/domain/AGENTS.md` Discipline).
 */
import {
  submissionFailure,
  type Submission,
  type SubmissionCaller,
  type SubmissionFailure,
} from '../entities.ts';
import { COMMENT_PAGE_DEFAULT_LIMIT, COMMENT_PAGE_MAX_LIMIT } from '../policies.ts';
import type { SubmissionPorts } from '../ports.ts';

/** The `listByWard` request. */
export interface ListWardSubmissionsInput {
  readonly wardId: string;
  readonly cursor?: string;
  readonly limit?: number;
}

/** The `listByWard` answer. */
export type ListWardSubmissionsResult =
  | {
      readonly ok: true;
      readonly submissions: readonly Submission[];
      readonly nextCursor: string | null;
    }
  | SubmissionFailure;

const WARD_IDENTIFIER_PATTERN = /^wrd_[0-9A-Z]{4,26}$/;

/**
 * Reads one page of a ward's published submissions.
 *
 * @param caller - Public, member or staff; the list is public either way.
 * @param deps - The submission port.
 * @param input - The ward, the cursor and the page size.
 */
export async function listWardSubmissions(
  caller: SubmissionCaller,
  deps: SubmissionPorts,
  input: ListWardSubmissionsInput,
): Promise<ListWardSubmissionsResult> {
  void caller.correlationId;
  if (typeof input.wardId !== 'string' || !WARD_IDENTIFIER_PATTERN.test(input.wardId)) {
    return submissionFailure(
      'VALIDATION_FAILED',
      'WARD_IDENTIFIER_INVALID',
      'That is not a ward.',
      {
        wardId: 'PATTERN_MISMATCH',
      },
    );
  }

  const limit = input.limit ?? COMMENT_PAGE_DEFAULT_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > COMMENT_PAGE_MAX_LIMIT) {
    return submissionFailure(
      'VALIDATION_FAILED',
      'PAGE_LIMIT_INVALID',
      'The page size must be between 1 and 50.',
      { limit: 'OUT_OF_BAND' },
    );
  }

  try {
    const page = await deps.submissions.listByWard({
      wardId: input.wardId,
      limit,
      ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
    });
    return { ok: true, submissions: page.submissions, nextCursor: page.nextCursor };
  } catch {
    return submissionFailure(
      'SERVICE_DEGRADED',
      'SUBMISSION_STORE_UNAVAILABLE',
      'That ward could not be read right now.',
    );
  }
}
