/**
 * The live state of one flag, for the flow that gates on it (`C-069`, `release.md`, `FEAT-003`).
 *
 * This is the read the suggestion flow makes before it offers a model capability: the stored row, not
 * the environment default and not a cache, decides whether `similar_submission_suggestions` is on. That
 * is what makes "turning the flag off in production" take effect without a redeploy, and what keeps it
 * off across a restart.
 *
 * A store that cannot answer yields `false` rather than throwing. Every capability starts off and a
 * disabled capability runs its deterministic fallback, so the safe answer when the flag cannot be read
 * is the fallback, never a capability nobody authorised. The operator panel does not use this read: it
 * reports the failure, because a person is looking at it.
 */
import type { FeatureFlagName } from '../entities.ts';
import type { FeatureFlagStateDeps } from './types.ts';

/**
 * Whether one flag is on.
 *
 * @param deps - The flag store.
 * @param name - One of the eight flags `release.md` declares.
 */
export async function isFeatureFlagEnabled(
  deps: FeatureFlagStateDeps,
  name: FeatureFlagName,
): Promise<boolean> {
  try {
    const row = await deps.flags.find(name);
    return row?.enabled === true;
  } catch {
    return false;
  }
}

/**
 * The flags that are on, keyed as `release.md` names them.
 *
 * The inference configuration takes its flag map from resolved configuration today; this read is the
 * durable one a caller composes in front of it so a capability that a staff change switched off is off
 * in the same request (`C-069`).
 */
export async function readEnabledFeatureFlags(
  deps: FeatureFlagStateDeps,
): Promise<Readonly<Record<string, boolean>>> {
  try {
    const rows = await deps.flags.list();
    const flags: Record<string, boolean> = {};
    for (const row of rows) flags[row.name] = row.enabled;
    return flags;
  } catch {
    // Every flag reads as off, so every capability falls back rather than running unauthorised.
    return {};
  }
}
