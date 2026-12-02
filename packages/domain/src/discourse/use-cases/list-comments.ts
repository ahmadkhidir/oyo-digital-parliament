/**
 * The internal comment read (`C-073` `listComments`).
 *
 * The boundary's caller is the staff surface or another internal component, so every status is returned:
 * a held comment still appears to the reviewer who must decide it, and a removed one appears to the
 * moderation log with its text because the record depends on it. The projection carries the pseudonymous
 * author identifier and never a member name or telephone number.
 */
import {
  discourseFailure,
  type Comment,
  type DiscourseCaller,
  type DiscourseFailure,
} from '../entities.ts';
import { SUBMISSION_ID_PATTERN, readCommentPageLimit } from '../policies.ts';
import type { DiscoursePorts } from '../ports.ts';
import { requireInternalCaller } from './support.ts';

/** The `listComments` request. */
export interface ListCommentsInput {
  readonly submissionId: string;
  readonly cursor?: string;
  readonly limit?: number;
}

/** The `listComments` answer, or the refusal that stopped it. */
export type ListCommentsResult =
  | { readonly ok: true; readonly comments: readonly Comment[]; readonly nextCursor: string | null }
  | DiscourseFailure;

/**
 * Reads one page of a submission's comments as the internal boundary sees them.
 *
 * @param caller - The internal caller; an unauthenticated one is refused.
 * @param deps - The comment port.
 * @param input - The submission, the cursor and the page size.
 */
export async function listComments(
  caller: DiscourseCaller,
  deps: DiscoursePorts,
  input: ListCommentsInput,
): Promise<ListCommentsResult> {
  const refused = requireInternalCaller(caller);
  if (refused !== null) return refused;

  if (!SUBMISSION_ID_PATTERN.test(input.submissionId)) {
    return discourseFailure(
      'VALIDATION_FAILED',
      'SUBMISSION_IDENTIFIER_INVALID',
      'That is not a submission the record holds.',
      { submissionId: 'PATTERN_MISMATCH' },
    );
  }
  const limit = readCommentPageLimit(input.limit);
  if (!limit.ok) {
    return discourseFailure(
      'VALIDATION_FAILED',
      'PAGE_LIMIT_INVALID',
      'The page size must be between 1 and 50.',
      { limit: limit.reason },
    );
  }

  try {
    const page = await deps.comments.listForSubmission({
      submissionId: input.submissionId,
      limit: limit.value,
      ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
    });
    return { ok: true, comments: page.comments, nextCursor: page.nextCursor };
  } catch {
    return discourseFailure(
      'SERVICE_DEGRADED',
      'COMMENT_STORE_UNAVAILABLE',
      'That discussion could not be read right now.',
    );
  }
}
