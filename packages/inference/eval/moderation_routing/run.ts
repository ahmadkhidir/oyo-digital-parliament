/**
 * The `moderation_routing` evaluation runner (`NFR-052`, `architecture.md` Evaluation Harness).
 *
 * It runs the fixed labelled set through the real gateway — the same pinned capability a caller
 * reaches, with the same de-identification, timeout and spend trip — scores abuse recall and the
 * false-positive rate on deliberate criticism against the judged bar, and hands the `ModelEvaluation`
 * and its failing cases to the store. It does not edit the set, drop a case or move a threshold: a
 * failed run is a failed run.
 *
 * The measured capability is enabled for the run's own configuration. The harness measures a version
 * before it is promoted, so the live `moderation_routing` flag neither blocks nor approves a run;
 * changing that flag remains an operator action (`C-069`). The flag stays off until a run passes.
 *
 * The run artefact carries no comment text: a failing case names its opaque identifier, the expected
 * and returned labels and the outcome.
 *
 * @module eval/moderation_routing/run
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  moderationRoutingCapability,
  type InferenceGateway,
  type ModelEvaluation,
} from '../../src/index.ts';
import {
  assertModerationRoutingLabelledSet,
  scoreModerationRouting,
  type ModerationRoutingObservation,
} from './scoring.ts';
import type {
  ModerationRoutingCase,
  ModerationRoutingEvaluationRun,
  ModerationRoutingEvaluationStore,
} from './types.ts';

/** What the runner needs beyond the gateway. */
export interface ModerationRoutingEvaluationDependencies {
  readonly gateway: InferenceGateway;
  readonly store: ModerationRoutingEvaluationStore;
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
export async function runModerationRoutingEvaluation(
  deps: ModerationRoutingEvaluationDependencies,
  set: { readonly capability: string; readonly cases: readonly ModerationRoutingCase[] },
): Promise<ModerationRoutingEvaluationRun> {
  assertModerationRoutingLabelledSet(set);

  const observations: ModerationRoutingObservation[] = [];

  for (const [index, labelled] of set.cases.entries()) {
    const result = await deps.gateway.invoke({
      capability: 'moderation_routing',
      caller: {
        component: 'evaluation_harness',
        correlationId: caseCorrelationId(index),
      },
      payload: { commentBody: labelled.commentBody },
    });

    observations.push({
      caseId: labelled.caseId,
      returnedFlag: result.ok ? (result.response.result?.routingFlag ?? null) : null,
      outcome: result.response?.outcome ?? 'error',
      reasonCode: result.ok ? null : result.error.cause,
    });
  }

  const score = scoreModerationRouting(set.cases, observations);

  const evaluation: ModelEvaluation = {
    id: deps.newEvaluationId(),
    capability: moderationRoutingCapability.name,
    modelVersion: deps.modelVersion,
    datasetSize: set.cases.length,
    metric: moderationRoutingCapability.metric.id,
    threshold: moderationRoutingCapability.metric.threshold,
    // The record holds the primary figure; `passed` covers both NFR-052 bars, and the false-positive
    // rate sits beside it on the run artefact.
    result: score.abuseRecall,
    passed: score.passed,
    runAt: deps.now().toISOString(),
  };

  const run: ModerationRoutingEvaluationRun = {
    evaluation,
    falsePositiveRate: score.falsePositiveRate,
    criticismCases: score.criticismCases,
    failingCases: score.failingCases,
  };
  await deps.store.save(run);
  return run;
}

/**
 * Builds a store that writes one JSON artefact per run.
 *
 * The production composition writes the `ModelEvaluation` row and the object-storage artefact; this
 * adapter is the local run artefact, and it carries no comment text.
 *
 * @param directory - Where artefacts are written. Created on first save.
 */
export function createJsonFileModerationRoutingStore(
  directory: string,
): ModerationRoutingEvaluationStore {
  return {
    async save(run: ModerationRoutingEvaluationRun): Promise<void> {
      await mkdir(directory, { recursive: true });
      const path = join(directory, `${run.evaluation.id}.json`);
      await writeFile(path, `${JSON.stringify(run, null, 2)}\n`, 'utf8');
    },
  };
}
