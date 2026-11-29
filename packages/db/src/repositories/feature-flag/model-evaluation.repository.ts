/**
 * The `ModelEvaluation` reads the flag surface needs (`schema.md` ModelEvaluation, `C-069`).
 *
 * The flag rule is the only caller: enabling a model flag checks the run the operator names against the
 * judged bar for that capability (`NFR-050` to `NFR-053`), and the panel prints the run that authorised
 * a flag, or the last passing run a disabled capability still has to match.
 *
 * The table has no writer here. A run is written by the evaluation harness (`packages/inference`), and
 * a second writer would let a flag be authorised by a run nobody measured.
 */
import { and, desc, eq } from 'drizzle-orm';
import type { FeatureFlagModelEvaluation, ModelEvaluationStorePort } from '@odp/domain';
import { executorOf, type Executor } from '../../client.ts';
import { modelEvaluation } from '../../schema/model-evaluation.ts';

/** One repository implements the evaluation read; nothing here writes a run. */
export type ModelEvaluationRepository = ModelEvaluationStorePort;

/** Maps a stored run to the domain type. */
function toModelEvaluation(row: typeof modelEvaluation.$inferSelect): FeatureFlagModelEvaluation {
  return {
    id: row.id,
    capability: row.capability,
    modelVersion: row.modelVersion,
    metric: row.metric,
    threshold: row.threshold,
    result: row.result,
    passed: row.passed,
    runAt: row.runAt,
  };
}

/**
 * Builds the evaluation read bound to an executor.
 *
 * @param executor - The shared client, or a transaction the caller already holds.
 */
export function createModelEvaluationRepository(executor: Executor): ModelEvaluationRepository {
  const db = executorOf(executor);

  return {
    async get(id) {
      const rows = await db
        .select()
        .from(modelEvaluation)
        .where(eq(modelEvaluation.id, id))
        .limit(1);
      const row = rows[0];
      return row === undefined ? null : toModelEvaluation(row);
    },

    async latestPassing(input) {
      // Read path: the run that authorises enabling a model flag (`C-069`).
      const rows = await db
        .select()
        .from(modelEvaluation)
        .where(
          and(
            eq(modelEvaluation.capability, input.capability),
            eq(modelEvaluation.modelVersion, input.modelVersion),
            eq(modelEvaluation.passed, true),
          ),
        )
        .orderBy(desc(modelEvaluation.runAt))
        .limit(1);
      const row = rows[0];
      return row === undefined ? null : toModelEvaluation(row);
    },

    async latestPassingFor(capability) {
      // Read path: the last passing run a disabled model flag is still measured against.
      const rows = await db
        .select()
        .from(modelEvaluation)
        .where(and(eq(modelEvaluation.capability, capability), eq(modelEvaluation.passed, true)))
        .orderBy(desc(modelEvaluation.runAt))
        .limit(1);
      const row = rows[0];
      return row === undefined ? null : toModelEvaluation(row);
    },
  };
}
