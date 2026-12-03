/**
 * The assisted-intake launch switch (`release.md` Rollout Phases & Feature Flags, `C-069`,
 * `FEAT-004`).
 *
 * `release.md` keeps `assisted_intake` off until the ward-organiser pilot and names its kill switch as
 * "Intake stops; residents register themselves". The page, its action and the offline replay route all
 * read the stored row here - never an environment default or a cache - and a store that cannot answer
 * reads as off, so an unreadable flag stops intake rather than opening it unauthorised.
 *
 * @module intake/flags
 */
import { createFeatureFlagRepository, type DatabaseHandle } from '@odp/db';
import { isFeatureFlagEnabled } from '@odp/domain';

/** Whether assisted intake is open. */
export async function assistedIntakeEnabled(database: DatabaseHandle): Promise<boolean> {
  return isFeatureFlagEnabled(
    { flags: createFeatureFlagRepository(database.db) },
    'assisted_intake',
  );
}
