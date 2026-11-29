/**
 * The `similar_submission` evaluation runner (`NFR-050`, `architecture.md` Evaluation Harness).
 *
 * It runs the fixed labelled set through the real gateway — the same pinned capability a caller
 * reaches, with the same de-identification, timeout and spend trip — scores precision and recall
 * against the judged bar and hands the `ModelEvaluation` and its failing cases to the store. It does
 * not edit the set, drop a case or move a threshold: a failed run is a failed run.
 *
 * The measured capability is enabled for the run's own configuration. The harness measures a version
 * before it is promoted, so the live `similar_submission_suggestions` flag neither blocks nor
 * approves a run; changing that flag remains an operator action (`C-069`).
 *
 * @module eval/similar_submission/run
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  SIMILAR_CANDIDATE_LIMIT_MAX,
  similarSubmissionCapability,
  type InferenceGateway,
  type ModelEvaluation,
} from '../../src/index.ts';
import {
  assertSimilarSubmissionLabelledSet,
  scoreSimilarSubmissions,
  type SimilarSubmissionObservation,
} from './scoring.ts';
import type {
  SimilarSubmissionCase,
  SimilarSubmissionEvaluationRun,
  SimilarSubmissionEvaluationStore,
} from './types.ts';

/** What the runner needs beyond the gateway. */
export interface SimilarSubmissionEvaluationDependencies {
  readonly gateway: InferenceGateway;
  readonly store: SimilarSubmissionEvaluationStore;
  /** The pinned version under measurement; also the version each call sends. */
  readonly modelVersion: string;
  /** Mints the `mev_` identifier. Injected so a run is reproducible in a test. */
  readonly newEvaluationId: () => string;
  /** The run instant; injected rather than read from the wall clock. */
  readonly now: () => Date;
}

/** The correlation identifier form `C-001` requires on `EVT-038` and `EVT-041`. */
function caseCorrelationId(index: number): string {
  return `req_EVAL${String(index + 1).padStart(6, '0')}`;
}

/**
 * Runs one labelled set and stores the evaluation.
 *
 * @param deps - Gateway, store, pinned version, identifier and clock.
 * @param set - The fixed labelled set. Never mutated.
 * @returns The stored run, with the failing cases for the operator to read.
 */
export async function runSimilarSubmissionEvaluation(
  deps: SimilarSubmissionEvaluationDependencies,
  set: { readonly capability: string; readonly cases: readonly SimilarSubmissionCase[] },
): Promise<SimilarSubmissionEvaluationRun> {
  assertSimilarSubmissionLabelledSet(set);

  const observations: SimilarSubmissionObservation[] = [];

  for (const [index, labelled] of set.cases.entries()) {
    const result = await deps.gateway.invoke({
      capability: 'similar_submission',
      caller: {
        component: 'evaluation_harness',
        correlationId: caseCorrelationId(index),
      },
      payload: {
        draftBody: labelled.draftBody,
        wardId: labelled.wardId,
        type: labelled.type,
        pillar: labelled.pillar,
        candidateLimit: SIMILAR_CANDIDATE_LIMIT_MAX,
      },
    });

    observations.push({
      caseId: labelled.caseId,
      returnedSubmissionIds: result.ok
        ? (result.response.result?.candidates.map((candidate) => candidate.submissionId) ?? [])
        : [],
      outcome: result.response?.outcome ?? 'error',
      reasonCode: result.ok ? null : result.error.cause,
    });
  }

  const score = scoreSimilarSubmissions(set.cases, observations);

  const evaluation: ModelEvaluation = {
    id: deps.newEvaluationId(),
    capability: similarSubmissionCapability.name,
    modelVersion: deps.modelVersion,
    datasetSize: set.cases.length,
    metric: similarSubmissionCapability.metric.id,
    threshold: similarSubmissionCapability.metric.threshold,
    // The record holds the primary figure; `passed` covers both NFR-050 bars, and recall sits
    // beside it on the run artefact.
    result: score.precision,
    passed: score.passed,
    runAt: deps.now().toISOString(),
  };

  const run: SimilarSubmissionEvaluationRun = {
    evaluation,
    recall: score.recall,
    yorubaShare: score.yorubaShare,
    failingCases: score.failingCases,
  };
  await deps.store.save(run);
  return run;
}

/**
 * Builds a store that writes one JSON artefact per run.
 *
 * The production composition writes the `ModelEvaluation` row and the object-storage artefact; this
 * adapter is the local run artefact, and it carries no draft text.
 *
 * @param directory - Where artefacts are written. Created on first save.
 */
export function createJsonFileSimilarSubmissionStore(
  directory: string,
): SimilarSubmissionEvaluationStore {
  return {
    async save(run: SimilarSubmissionEvaluationRun): Promise<void> {
      await mkdir(directory, { recursive: true });
      const path = join(directory, `${run.evaluation.id}.json`);
      await writeFile(path, `${JSON.stringify(run, null, 2)}\n`, 'utf8');
    },
  };
}
