/**
 * The `similar_submission` scoring definition (`NFR-050`).
 *
 * Judged bar: "Precision of the top-ranked suggestion, with recall against the same set — precision
 * 0.85 or better; recall 0.60 or better", over 300 labelled pairs drawn from real submissions, at
 * least a third in Yoruba, labelled by two staff and one reviewer from outside the campaign.
 *
 * The definition is fixed once the set is labelled. No one edits a case, drops a failing case or
 * relaxes a threshold to make a run pass (`packages/inference/AGENTS.md` Discipline).
 *
 * Precision is measured over the suggestions actually made — a case where the capability offered
 * nothing has no top-ranked suggestion to judge and is counted against recall, not precision. Recall
 * is measured over every pair the labellers marked as the same ask, so a missing suggestion is a
 * miss rather than an absence from the denominator.
 *
 * @module eval/similar_submission/scoring
 */
import type { SimilarSubmissionCase, SimilarSubmissionFailingCase } from './types.ts';
import type { InferenceOutcome } from '../../src/gateway/contract.ts';

/** What one case's call produced, after the gateway answered. */
export interface SimilarSubmissionObservation {
  readonly caseId: string;
  /** The candidates the capability returned, in rank order; empty when it returned no result. */
  readonly returnedSubmissionIds: readonly string[];
  readonly outcome: InferenceOutcome;
  /** The `C-001` cause for a non-`ok` outcome; `null` when the call succeeded. */
  readonly reasonCode: string | null;
}

/** One case a run did not get right, named without the draft text. */
export type { SimilarSubmissionFailingCase } from './types.ts';

/** The measured precision and recall and the cases behind them. */
export interface SimilarSubmissionScore {
  /** Share of made suggestions whose top-ranked submission the labellers marked as similar. */
  readonly precision: number;
  /** Share of labelled pairs that appeared anywhere among the returned candidates. */
  readonly recall: number;
  readonly datasetSize: number;
  /** Share of the labelled set written in Yoruba, which `NFR-050` fixes at one third or more. */
  readonly yorubaShare: number;
  readonly passed: boolean;
  readonly failingCases: readonly SimilarSubmissionFailingCase[];
}

/** The judged bar for `similar_submission`. */
export const SIMILAR_SUBMISSION_SCORING = {
  capability: 'similar_submission',
  metric: 'top_suggestion_precision',
  threshold: 0.85,
  recallThreshold: 0.6,
  minimumDatasetSize: 300,
  minimumYorubaShare: 1 / 3,
  anchor: 'NFR-050',
  /** How a case is judged: the top suggestion is a pair the labellers marked, and every marked pair is found. */
  rule: 'A case counts a precise top suggestion only when the first candidate is a submission two staff and the external reviewer marked as the same ask; a case with no suggestion counts against recall, never as a precise suggestion.',
} as const;

/** The labelled pair's own words are validated at the length `schema.md` fixes for a submission body. */
const DRAFT_BODY_MAX_LENGTH = 2000;

/** The `C-001` identifier form for a submission. */
const SUBMISSION_ID_PATTERN = /^sub_[0-9A-Z]{4,26}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Checks a labelled set before any call runs.
 *
 * @throws Error when the set is for another capability, is empty, repeats a case, carries a draft
 *   its contract refuses, or is short of the Yoruba share `NFR-050` names. A malformed set is a
 *   harness defect, not a capability failure, and a set that is not the judged bar never runs.
 */
export function assertSimilarSubmissionLabelledSet(set: {
  readonly capability: string;
  readonly cases: readonly SimilarSubmissionCase[];
}): void {
  if (set.capability !== 'similar_submission') {
    throw new Error('this harness scores the similar_submission capability only');
  }
  if (set.cases.length === 0) {
    throw new Error('a run with no labelled cases is not a run');
  }

  const seen = new Set<string>();
  let yorubaCases = 0;
  for (const labelled of set.cases) {
    if (labelled.caseId === '') throw new Error('every labelled case needs an identifier');
    if (seen.has(labelled.caseId)) {
      throw new Error(`labelled case ${labelled.caseId} appears twice`);
    }
    seen.add(labelled.caseId);

    if (labelled.draftBody === '' || labelled.draftBody.length > DRAFT_BODY_MAX_LENGTH) {
      throw new Error(`labelled case ${labelled.caseId} has a draft its contract refuses`);
    }
    if (labelled.expectedSubmissionIds.length === 0) {
      throw new Error(`labelled case ${labelled.caseId} marks no submission as similar`);
    }
    const expected = new Set<string>();
    for (const submissionId of labelled.expectedSubmissionIds) {
      if (!SUBMISSION_ID_PATTERN.test(submissionId)) {
        throw new Error(`labelled case ${labelled.caseId} marks an identifier C-001 does not form`);
      }
      if (expected.has(submissionId)) {
        throw new Error(`labelled case ${labelled.caseId} marks a submission twice`);
      }
      expected.add(submissionId);
    }
    if (labelled.locale === 'yo-NG') yorubaCases += 1;
  }

  const yorubaShare = yorubaCases / set.cases.length;
  if (yorubaShare < SIMILAR_SUBMISSION_SCORING.minimumYorubaShare) {
    throw new Error(
      `the labelled set is ${(yorubaShare * 100).toFixed(1)}% Yoruba; NFR-050 requires at least one third`,
    );
  }
}

/**
 * Scores a run against `NFR-050`.
 *
 * @param cases - The fixed labelled set.
 * @param observations - One observation per case.
 * @returns The two measured figures, whether both bars were cleared, and every case that missed.
 */
export function scoreSimilarSubmissions(
  cases: readonly SimilarSubmissionCase[],
  observations: readonly SimilarSubmissionObservation[],
): SimilarSubmissionScore {
  if (cases.length !== observations.length) {
    throw new Error('every labelled case must be observed exactly once');
  }

  const observationsById = new Map(
    observations.map((observation) => [observation.caseId, observation]),
  );
  const failingCases: SimilarSubmissionFailingCase[] = [];
  let suggestionsMade = 0;
  let preciseTops = 0;
  let expectedPairs = 0;
  let retrievedPairs = 0;
  let yorubaCases = 0;

  for (const labelled of cases) {
    const observation = observationsById.get(labelled.caseId);
    if (observation === undefined) throw new Error(`case ${labelled.caseId} was not observed`);
    if (labelled.locale === 'yo-NG') yorubaCases += 1;

    const expected = new Set(labelled.expectedSubmissionIds);
    const returned = [...new Set(observation.returnedSubmissionIds)];
    const top = returned[0] ?? null;

    if (top !== null) {
      suggestionsMade += 1;
      if (expected.has(top)) preciseTops += 1;
    }

    expectedPairs += expected.size;
    let retrieved = 0;
    for (const submissionId of expected) {
      if (returned.includes(submissionId)) retrieved += 1;
    }
    retrievedPairs += retrieved;

    if (top === null || !expected.has(top) || retrieved < expected.size) {
      failingCases.push({
        caseId: labelled.caseId,
        expectedSubmissionIds: [...expected],
        returnedSubmissionIds: returned,
        outcome: observation.outcome,
        reasonCode: observation.reasonCode,
        topRankedCorrect: top !== null && expected.has(top),
      });
    }
  }

  const precision = suggestionsMade === 0 ? 0 : preciseTops / suggestionsMade;
  const recall = expectedPairs === 0 ? 0 : retrievedPairs / expectedPairs;
  const yorubaShare = yorubaCases / cases.length;

  return {
    precision,
    recall,
    datasetSize: cases.length,
    yorubaShare,
    passed:
      cases.length >= SIMILAR_SUBMISSION_SCORING.minimumDatasetSize &&
      yorubaShare >= SIMILAR_SUBMISSION_SCORING.minimumYorubaShare &&
      precision >= SIMILAR_SUBMISSION_SCORING.threshold &&
      recall >= SIMILAR_SUBMISSION_SCORING.recallThreshold,
    failingCases,
  };
}

/** The record shape the set file carries; exported for the runner's reader. */
export interface SimilarSubmissionLabelledSetFile {
  readonly capability: string;
  readonly cases: readonly SimilarSubmissionCase[];
}

/**
 * Reads a labelled set file body.
 *
 * @throws Error when the JSON is not a set at all.
 */
export function readSimilarSubmissionLabelledSet(
  parsed: unknown,
): SimilarSubmissionLabelledSetFile {
  if (!isRecord(parsed) || !Array.isArray(parsed.cases)) {
    throw new Error('the file is not a labelled set');
  }
  return { capability: String(parsed.capability), cases: parsed.cases as SimilarSubmissionCase[] };
}
