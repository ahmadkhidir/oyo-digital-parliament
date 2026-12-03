/**
 * The eight release flags (`release.md` Rollout Phases & Feature Flags, `schema.md` FeatureFlag).
 *
 * A flag is reference data: the name and the capability it gates are fixed by the specification, and
 * the launch state is off for all eight, so a fresh deployment has no capability live and no resident
 * sees a suggestion until a staff change turns one on (`C-069`).
 *
 * The seed writes the name, the capability and `enabled:false` and nothing else. It never rewrites a
 * row that already exists: an operator's change is the live state, and a re-run must not switch a
 * capability back on or off behind them.
 *
 * @module seeds/flags
 */
import { featureFlag } from '../schema/feature-flag.ts';
import { executorOf, type Executor } from '../client.ts';

/** One row the flag reference holds: the name, its identifier and the capability it gates. */
export interface FeatureFlagSeedRow {
  readonly id: string;
  readonly name:
    | 'ward_candidate_suggestions'
    | 'similar_submission_suggestions'
    | 'moderation_routing'
    | 'assisted_intake'
    | 'evidence_attachments'
    | 'budget_line_extraction'
    | 'report_card_workbench'
    | 'session_reservations';
  readonly capability:
    | 'ward_candidate'
    | 'similar_submission'
    | 'moderation_routing'
    | 'budget_line_extraction'
    | null;
  readonly enabled: false;
}

/**
 * The flag reference, in the order `release.md` lists it.
 *
 * The four model flags each name the capability they gate; `assisted_intake`,
 * `evidence_attachments`, `report_card_workbench` and `session_reservations` gate no model, so they
 * carry no capability and are never subject to the judged bar (`C-069`).
 *
 * Identifiers are stable natural keys rather than generated ones, so two deployments seed the same
 * rows and a re-run collides into a no-op instead of creating a second flag record.
 */
export function featureFlagSeedRows(): readonly FeatureFlagSeedRow[] {
  return [
    {
      id: 'flg_WARD',
      name: 'ward_candidate_suggestions',
      capability: 'ward_candidate',
      enabled: false,
    },
    {
      id: 'flg_SIMI',
      name: 'similar_submission_suggestions',
      capability: 'similar_submission',
      enabled: false,
    },
    {
      id: 'flg_MODR',
      name: 'moderation_routing',
      capability: 'moderation_routing',
      enabled: false,
    },
    { id: 'flg_ASSI', name: 'assisted_intake', capability: null, enabled: false },
    { id: 'flg_EVID', name: 'evidence_attachments', capability: null, enabled: false },
    {
      id: 'flg_BUDG',
      name: 'budget_line_extraction',
      capability: 'budget_line_extraction',
      enabled: false,
    },
    { id: 'flg_REPC', name: 'report_card_workbench', capability: null, enabled: false },
    { id: 'flg_SESS', name: 'session_reservations', capability: null, enabled: false },
  ];
}

/**
 * Writes every flag the reference holds, leaving an existing row untouched.
 *
 * @param executor - The shared client, or an open transaction handed in by the caller.
 * @returns How many rows this run inserted, and how many were already present.
 */
export async function seedFeatureFlags(
  executor: Executor,
): Promise<{ readonly inserted: number; readonly existing: number }> {
  const rows = featureFlagSeedRows();
  const inserted = await executorOf(executor)
    .insert(featureFlag)
    .values(rows.map((row) => ({ ...row })))
    .onConflictDoNothing()
    .returning({ id: featureFlag.id });
  return { inserted: inserted.length, existing: rows.length - inserted.length };
}
