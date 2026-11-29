/**
 * Release flags (`schema.md` FeatureFlag, `C-069`).
 *
 * The row is the authority on a flag's state: this repository is the only reader and writer of
 * `feature_flag`, and nothing here is cached, so a restart cannot restore a flag and another operator's
 * change is what the next read sees.
 *
 * Two writes are possible and both are `setState`: an enabling of a model flag records the pinned
 * version and the authorising evaluation beside the state, and every disabling clears them, because
 * `schema.md` keeps those two columns only while the flag is on. The actor and the instant are taken
 * from the caller's clock, so the row and the audit event that accompanies it name the same moment.
 */
import { asc, eq } from 'drizzle-orm';
import type {
  FeatureFlagName,
  FeatureFlagRecord,
  FeatureFlagSetStateInput,
  FeatureFlagStorePort,
} from '@odp/domain';
import { executorOf, type Executor } from '../../client.ts';
import { featureFlag } from '../../schema/feature-flag.ts';

/** One repository implements the flag store port; nothing else writes this table. */
export type FeatureFlagRepository = FeatureFlagStorePort;

/** Maps a stored row to the domain type, leaving absent columns absent. */
function toFeatureFlag(row: typeof featureFlag.$inferSelect): FeatureFlagRecord {
  return {
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    ...(row.capability === null ? {} : { capability: row.capability }),
    ...(row.modelVersion === null ? {} : { modelVersion: row.modelVersion }),
    ...(row.modelEvaluationId === null ? {} : { modelEvaluationId: row.modelEvaluationId }),
    ...(row.lastChangedById === null ? {} : { lastChangedById: row.lastChangedById }),
    ...(row.lastChangedAt === null ? {} : { lastChangedAt: row.lastChangedAt }),
  };
}

/**
 * Builds the flag repository bound to an executor.
 *
 * @param executor - The shared client, or a transaction the caller already holds.
 */
export function createFeatureFlagRepository(executor: Executor): FeatureFlagRepository {
  const db = executorOf(executor);

  return {
    async list() {
      // Read path: the operator panel renders the whole set, in the order the reference was seeded.
      const rows = await db.select().from(featureFlag).orderBy(asc(featureFlag.name));
      return rows.map(toFeatureFlag);
    },

    async find(name: FeatureFlagName) {
      const rows = await db.select().from(featureFlag).where(eq(featureFlag.name, name)).limit(1);
      const row = rows[0];
      return row === undefined ? null : toFeatureFlag(row);
    },

    async setState(input: FeatureFlagSetStateInput) {
      const updated = await db
        .update(featureFlag)
        .set({
          enabled: input.enabled,
          // `schema.md` FeatureFlag: the pinned version and the authorising run exist only while a
          // model flag is enabled, so a disabling clears both.
          modelVersion: input.enabled ? (input.modelVersion ?? null) : null,
          modelEvaluationId: input.enabled ? (input.modelEvaluationId ?? null) : null,
          lastChangedById: input.changedById,
          lastChangedAt: input.changedAt,
        })
        .where(eq(featureFlag.name, input.name))
        .returning();
      const row = updated[0];
      if (row === undefined) {
        // The use case reads the row before it writes, so a missing row here is a concurrent removal,
        // not a caller mistake. It is reported as an error rather than answered with a fabricated row.
        throw new Error('the feature flag row is missing');
      }
      return toFeatureFlag(row);
    },
  };
}
