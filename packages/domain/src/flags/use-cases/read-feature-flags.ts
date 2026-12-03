/**
 * Reading the operator's flag panel (`C-069`, `screens/26-admin-home.md` Flag panel).
 *
 * The read answers one row per flag `release.md` declares: its live state, the capability it gates, the
 * pinned version and the evaluation that authorised it while it is on, the fallback in force while it
 * is off, and who last changed it.
 *
 * Three rules shape the answer:
 *
 * - **The row is the authority.** The state comes from the stored row, never from the session or a
 *   cached value, so a change another operator made appears on the next read.
 * - **An enabled model flag always shows its authorising evaluation.** A row that reads as on without
 *   one is rendered as a gap - the panel says so rather than showing a flag on (`C-069`,
 *   `screens/26-admin-home.md` Edge Cases).
 * - **A flag with no row is absent, not invented.** The panel states that no release flag is defined
 *   rather than synthesising the eight.
 *
 * The read is operator-only and names no resident: `FeatureFlag` holds a staff actor and nothing about
 * a member.
 */
import type { IdentityCaller } from '../../identity/entities.ts';
import {
  FEATURE_FLAG_NAMES,
  type FeatureFlagCapability,
  type FeatureFlagEvaluationView,
  type FeatureFlagName,
  type FeatureFlagView,
} from '../entities.ts';
import type { ReadFeatureFlagsDeps, ReadFeatureFlagsResult } from './types.ts';
import {
  capabilityOf,
  declarationOf,
  flagCallerRefusal,
  flagStoreFailure,
  judgedBarFor,
} from '../policies.ts';

/** The panel's presentation of one evaluation run. */
function evaluationView(evaluation: {
  readonly id: string;
  readonly metric: string;
  readonly threshold: number;
  readonly result: number;
  readonly passed: boolean;
  readonly runAt: string;
}): FeatureFlagEvaluationView {
  return {
    id: evaluation.id,
    metric: evaluation.metric,
    threshold: evaluation.threshold,
    result: evaluation.result,
    passed: evaluation.passed,
    runAt: evaluation.runAt,
  };
}

/**
 * One row's evaluation.
 *
 * A flag that is on shows the run that authorised it; a model flag that is off shows the last passing
 * run for its capability, which is what the panel prints beside the judged bar it still has to clear.
 * A named run that is no longer in the record leaves the gap marker set.
 */
async function evaluationFor(
  deps: ReadFeatureFlagsDeps,
  input: {
    readonly capability: FeatureFlagCapability | null;
    readonly modelEvaluationId?: string;
  },
): Promise<{
  readonly evaluation?: FeatureFlagEvaluationView;
  readonly brokenAuthorisation?: boolean;
}> {
  if (input.modelEvaluationId !== undefined) {
    const authorising = await deps.evaluations.get(input.modelEvaluationId);
    if (authorising === null) return { brokenAuthorisation: true };
    return { evaluation: evaluationView(authorising) };
  }
  if (input.capability === null) return {};
  const passing = await deps.evaluations.latestPassingFor(input.capability);
  return passing === null ? {} : { evaluation: evaluationView(passing) };
}

/** The position of a flag in `release.md`'s table, so the panel reads in that order. */
function declarationOrder(name: FeatureFlagName): number {
  return (FEATURE_FLAG_NAMES as readonly string[]).indexOf(name);
}

/**
 * Reads every flag row for the operator's panel.
 *
 * @param caller - The operator's satisfied staff session.
 * @param deps - The flag store, the evaluation record and the staff names the last-change line needs.
 */
export async function readFeatureFlags(
  caller: IdentityCaller,
  deps: ReadFeatureFlagsDeps,
): Promise<ReadFeatureFlagsResult> {
  const refused = flagCallerRefusal(caller);
  if (refused !== null) return refused;

  let rows: Awaited<ReturnType<ReadFeatureFlagsDeps['flags']['list']>>;
  try {
    rows = await deps.flags.list();
  } catch {
    return flagStoreFailure();
  }

  const views: FeatureFlagView[] = [];
  for (const row of rows) {
    const capability = capabilityOf(row.name);
    const authorisation = await evaluationFor(deps, {
      capability,
      ...(row.modelEvaluationId === undefined ? {} : { modelEvaluationId: row.modelEvaluationId }),
    });
    const lastChangedBy =
      row.lastChangedById === undefined ? undefined : await deps.staff.get(row.lastChangedById);
    const carriesAuthorisation = row.modelEvaluationId !== undefined;

    views.push({
      id: row.id,
      name: row.name,
      enabled: row.enabled,
      ...(capability === null ? {} : { capability }),
      fallback: declarationOf(row.name).fallback,
      ...(row.modelVersion === undefined ? {} : { modelVersion: row.modelVersion }),
      ...(authorisation.evaluation === undefined
        ? {}
        : { modelEvaluation: authorisation.evaluation }),
      // The bar is stated on a model flag that carries no authorising evaluation: either it is off and
      // the run has yet to pass, or the row is broken and the gap is what the panel names.
      ...(capability !== null && !carriesAuthorisation
        ? { judgedBar: judgedBarFor(capability) }
        : {}),
      ...(lastChangedBy === null || lastChangedBy === undefined
        ? {}
        : { lastChangedBy: { staffId: lastChangedBy.id, fullName: lastChangedBy.fullName } }),
      ...(row.lastChangedAt === undefined ? {} : { lastChangedAt: row.lastChangedAt }),
      ...(authorisation.brokenAuthorisation === true ? { brokenAuthorisation: true } : {}),
    });
  }

  views.sort((left, right) => declarationOrder(left.name) - declarationOrder(right.name));
  return { ok: true, flags: views };
}
