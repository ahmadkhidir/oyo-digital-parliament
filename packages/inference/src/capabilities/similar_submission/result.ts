/**
 * The `similar_submission` result (`C-079`, `FEAT-003`).
 *
 * At most three candidates, each naming an existing submission, a similarity score and its rank.
 * The shape has no field that could merge, hide, block or edit anything: the model proposes an
 * existing record, the author chooses to back it or to continue, and the choice is the author's.
 *
 * A malformed provider answer — more candidates than asked for, a repeated submission, a rank gap,
 * a score outside zero to one — is rejected whole rather than repaired. `C-078` forbids a partial
 * result, and a partly trusted list is a partial result.
 *
 * The answer names identifiers, and this package reads no record: the caller resolves each one and
 * shows it only when it is a published submission in the draft's ward. A suggestion the caller
 * cannot resolve is dropped there, never repaired here.
 *
 * @module capabilities/similar_submission/result
 */
import type { SimilarSubmissionPayload } from './payload.ts';

/** The `C-001` identifier form for a submission. */
const SUBMISSION_ID_PATTERN = /^sub_[0-9A-Z]{4,26}$/;

/** One ranked existing submission. */
export interface SimilarSubmissionCandidate {
  readonly submissionId: string;
  /** How closely the provider judges the drafts mean the same thing, between 0 and 1 inclusive. */
  readonly similarityScore: number;
  /** One-based position; rank 1 is the submission offered first. */
  readonly rank: number;
}

/** The `C-079` result. */
export interface SimilarSubmissionResult {
  /** Ordered by rank ascending; empty when the provider found nothing similar. */
  readonly candidates: readonly SimilarSubmissionCandidate[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Reads and orders a provider answer.
 *
 * @param raw - The provider's parsed output.
 * @param payload - The validated request, whose `candidateLimit` bounds the list.
 * @returns The ordered result, or `null` when the answer is not exactly valid.
 */
export function readSimilarSubmissionResult(
  raw: unknown,
  payload: SimilarSubmissionPayload,
): SimilarSubmissionResult | null {
  if (!isRecord(raw)) return null;
  const list = raw.candidates;
  if (!Array.isArray(list)) return null;
  if (list.length > payload.candidateLimit) return null;

  const candidates: SimilarSubmissionCandidate[] = [];
  const submissionIds = new Set<string>();
  const ranks = new Set<number>();

  for (const item of list) {
    if (!isRecord(item)) return null;
    const { submissionId, similarityScore, rank } = item;

    if (typeof submissionId !== 'string' || !SUBMISSION_ID_PATTERN.test(submissionId)) return null;
    if (submissionIds.has(submissionId)) return null;

    if (typeof similarityScore !== 'number' || !Number.isFinite(similarityScore)) return null;
    if (similarityScore < 0 || similarityScore > 1) return null;

    if (typeof rank !== 'number' || !Number.isInteger(rank) || rank < 1) return null;
    if (rank > list.length || ranks.has(rank)) return null;

    submissionIds.add(submissionId);
    ranks.add(rank);
    candidates.push({ submissionId, similarityScore, rank });
  }

  candidates.sort((left, right) => left.rank - right.rank);
  return { candidates };
}
