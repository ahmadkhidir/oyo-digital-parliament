/**
 * FeatureFlag (`schema.md` FeatureFlag, `C-069`).
 *
 * One row per release flag, and the row - not a cache - is the authority on a flag's state, so a
 * restart cannot restore a flag and a disabled flag stays disabled until a staff change turns it on.
 * The row carries current state rather than history: every change is an `AuditEvent` with the verb
 * `flag.changed`, and no column here holds a copy of the log.
 *
 * A model flag carries the pinned version and the `ModelEvaluation` that authorised its current
 * enabling; both are absent while it is off, and a non-model flag never carries either. `schema.md`
 * calls a model flag enabled without an evaluation invalid, so the constraint below is the database's
 * half of that rule and the use case is the other half.
 *
 * No column here is personal data: `last_changed_by_id` references a staff account, never a resident.
 */
import { relations, sql } from 'drizzle-orm';
import { boolean, check, pgTable, text, uniqueIndex, varchar } from 'drizzle-orm/pg-core';
import { isIdentifier, utcTimestamp } from './columns.ts';
import { featureFlagName, modelCapability } from './enums.ts';
import { modelEvaluation } from './model-evaluation.ts';
import { staffUser } from './staff-user.ts';

export const featureFlag = pgTable(
  'feature_flag',
  {
    id: text('id').primaryKey(),
    /** The flag's stable name; one row exists per flag (`release.md`). */
    name: featureFlagName('name').notNull(),
    /** Whether the flag is on. A row is created disabled, so no flag is live until a staff change. */
    enabled: boolean('enabled').notNull().default(false),
    /** The model capability the flag gates; absent on a flag that gates no model. */
    capability: modelCapability('capability'),
    /** The pinned model version the enabled capability serves; present only while enabled. */
    modelVersion: varchar('model_version', { length: 120 }),
    /** The evaluation that cleared the bar for that version; present only while a model flag is on. */
    modelEvaluationId: text('model_evaluation_id').references(() => modelEvaluation.id),
    /** The staff member who last changed the flag; absent in the launch state. */
    lastChangedById: text('last_changed_by_id').references(() => staffUser.id),
    /** When the flag last changed; absent in the launch state. */
    lastChangedAt: utcTimestamp('last_changed_at'),
  },
  (t) => [
    check('feature_flag_id_format', isIdentifier(t.id)),
    // Read path: the suggestion flow resolves one flag by name on every draft, and the operator panel
    // reads the whole set (`C-069`). A name identifies exactly one row.
    uniqueIndex('feature_flag_name_idx').on(t.name),
    // `schema.md` FeatureFlag: the pinned version and the authorising evaluation exist only while a
    // model flag is enabled, and a model flag enabled without one is invalid.
    check(
      'feature_flag_model_authorisation',
      sql`(
        ${t.capability} is null
        and ${t.modelVersion} is null
        and ${t.modelEvaluationId} is null
      ) or (
        ${t.capability} is not null
        and (
          (${t.enabled} = false and ${t.modelVersion} is null and ${t.modelEvaluationId} is null)
          or (${t.enabled} = true and ${t.modelVersion} is not null and ${t.modelEvaluationId} is not null)
        )
      )`,
    ),
    // The launch state has neither the actor nor the instant; a change always records both.
    check(
      'feature_flag_last_change_pair',
      sql`(${t.lastChangedById} is null) = (${t.lastChangedAt} is null)`,
    ),
  ],
);

export const featureFlagRelations = relations(featureFlag, ({ one }) => ({
  authorisingEvaluation: one(modelEvaluation, {
    fields: [featureFlag.modelEvaluationId],
    references: [modelEvaluation.id],
  }),
  lastChangedBy: one(staffUser, {
    fields: [featureFlag.lastChangedById],
    references: [staffUser.id],
  }),
}));
