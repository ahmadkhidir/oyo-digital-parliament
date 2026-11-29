/**
 * The release flag panel's composition (`C-069`, `screens/26-admin-home.md` Flag panel).
 *
 * The staff console already holds one pool and one identity bundle, so the flag store and the
 * evaluation read are built from that handle rather than opening a second connection. No query is
 * written in this area: the SQL lives in `packages/db` (`apps/web/AGENTS.md` Discipline).
 */
import { createFeatureFlagRepository, createModelEvaluationRepository } from '@odp/db';
import type { FeatureFlagPorts } from '@odp/domain';
import {
  getStaffAdminDependencies,
  type StaffAdminDependencies,
} from '../../../../lib/staff-session/deps';

/** The flag surface plus the bundle every other console screen uses. */
export interface FlagDependencies {
  readonly dependencies: StaffAdminDependencies;
  readonly ports: FeatureFlagPorts;
}

/** Builds the flag ports once per call from the process-wide bundle. */
export async function getFlagDependencies(): Promise<FlagDependencies> {
  const dependencies = await getStaffAdminDependencies();
  return {
    dependencies,
    ports: {
      flags: createFeatureFlagRepository(dependencies.database.db),
      evaluations: createModelEvaluationRepository(dependencies.database.db),
      staff: dependencies.identity.staffUsers,
      audit: dependencies.identity.audit,
      clock: dependencies.identity.clock,
      identifiers: dependencies.identity.identifiers,
    },
  };
}
