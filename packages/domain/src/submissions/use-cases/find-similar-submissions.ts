/**
 * Finding similar submissions in the member's ward (`C-072` `findSimilar`, `C-079`, `FEAT-003`).
 *
 * This is the deterministic half of the Similar Submission rule: exact and near-string matching over
 * the ward's published submissions. The model capability (`C-079`) ranks the same corpus when it is
 * enabled; neither path merges, hides, blocks or edits anything. The author chooses to back an existing
 * submission or to continue, and the publication records the choice.
 */
import {
  submissionFailure,
  type SimilarSubmissionCandidate,
  type SubmissionCaller,
  type SubmissionFailure,
} from '../entities.ts';
import {
  readBody,
  similarityScore,
  SIMILARITY_THRESHOLD,
  SIMILAR_CANDIDATE_LIMIT,
} from '../policies.ts';
import type { SubmissionPorts } from '../ports.ts';
import { requireMemberCaller } from './save-submission-draft.ts';

/** The `C-072` `findSimilar` arguments, as a member call supplies them. */
export interface FindSimilarSubmissionsInput {
  readonly body: string;
  /** `C-079` fixes the ceiling at three; a larger request is refused rather than trimmed. */
  readonly candidateLimit?: number;
}

/** The `findSimilar` answer. */
export type FindSimilarSubmissionsResult =
  | { readonly ok: true; readonly candidates: readonly SimilarSubmissionCandidate[] }
  | SubmissionFailure;

/**
 * Ranks the ward's published submissions against the draft's words.
 *
 * @param caller - The member drafting; their own submissions are not offered to them.
 * @param deps - The member, submission and clock ports.
 * @param input - The draft text and the candidate ceiling.
 */
export async function findSimilarSubmissions(
  caller: SubmissionCaller,
  deps: SubmissionPorts,
  input: FindSimilarSubmissionsInput,
): Promise<FindSimilarSubmissionsResult> {
  const refused = requireMemberCaller(caller);
  if (refused !== null) return refused;
  if (caller.kind !== 'member') return unexpectedCaller();

  const body = readBody(input.body, { enforceMinimum: false });
  if (!body.ok) {
    return submissionFailure(
      'VALIDATION_FAILED',
      'SIMILARITY_BODY_INVALID',
      'The draft text is needed before a similar submission can be looked for.',
      { [body.field]: body.reason },
    );
  }

  const limit = input.candidateLimit ?? SIMILAR_CANDIDATE_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > SIMILAR_CANDIDATE_LIMIT) {
    return submissionFailure(
      'VALIDATION_FAILED',
      'SIMILARITY_LIMIT_INVALID',
      'At most three similar submissions can be offered.',
      { candidateLimit: 'OUT_OF_BAND' },
    );
  }

  let member: Awaited<ReturnType<SubmissionPorts['members']['get']>>;
  try {
    member = await deps.members.get(caller.memberId);
  } catch {
    return submissionFailure(
      'SERVICE_DEGRADED',
      'MEMBER_RECORD_UNAVAILABLE',
      'Your account could not be read, so no suggestion was made.',
    );
  }
  if (member === null) {
    return submissionFailure(
      'NOT_FOUND',
      'MEMBER_NOT_FOUND',
      'That account is no longer available.',
    );
  }

  // An unresolved ward has no corpus to search, and `FEAT-003` lets the member publish anyway.
  if (member.wardId === undefined || member.wardStatus !== 'resolved') {
    return { ok: true, candidates: [] };
  }

  let rows: Awaited<ReturnType<SubmissionPorts['submissions']['listForSimilarity']>>;
  try {
    rows = await deps.submissions.listForSimilarity({
      wardId: member.wardId,
      excludeAuthorId: member.id,
      // The state's ward corpus is small and the fallback scores in memory, the same way the ward
      // matcher reads its whole reference (`C-010`).
      limit: 200,
    });
  } catch {
    return submissionFailure(
      'SERVICE_DEGRADED',
      'SUBMISSION_STORE_UNAVAILABLE',
      'Existing submissions could not be read, so no suggestion was made.',
    );
  }

  const scored = rows
    .map((row) => ({
      row,
      score: similarityScore(body.value, row.body),
    }))
    .filter((entry) => entry.score >= SIMILARITY_THRESHOLD)
    .sort((left, right) => {
      if (right.score !== left.score) return right.score - left.score;
      return left.row.reference.localeCompare(right.row.reference);
    })
    .slice(0, limit);

  const candidates: SimilarSubmissionCandidate[] = [];
  for (const entry of scored) {
    let backingCount = 0;
    try {
      backingCount = await deps.submissions.countBackings(entry.row.id);
    } catch {
      // A count that cannot be read is shown as zero rather than failing the suggestion; the sheet is
      // advisory and never blocks publication (`FEAT-003` Model Behavior).
    }
    candidates.push({
      submissionId: entry.row.id,
      reference: entry.row.reference,
      body: entry.row.body,
      backingCount,
      similarityScore: entry.score,
      rank: candidates.length + 1,
    });
  }

  return { ok: true, candidates };
}

/** Defensive branch for the impossible caller state; never reached after the guard. */
function unexpectedCaller(): SubmissionFailure {
  return submissionFailure(
    'FORBIDDEN_ROLE',
    'CALLER_UNRESOLVED',
    'This action needs a member session.',
  );
}
