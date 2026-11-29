/**
 * The reporting read bundle (`C-024`, `C-025`, `C-038`; `C-075`).
 *
 * The worker reaches the reporting boundary in process, exactly as the web deployable does: the
 * repository implements the boundary's three read ports and the platform clock supplies the instant
 * every figure is true at. The bundle is built once per job run, never per target.
 *
 * @module runtime/reporting
 */
import { createReportingRepository, type Database } from '@odp/db';
import type { ClockPort, ReportingPorts } from '@odp/domain';

/**
 * Build the reporting ports over one client.
 *
 * @param db - The shared client.
 * @param clock - The platform clock.
 */
export function createReportingPorts(db: Database, clock: ClockPort): ReportingPorts {
  const repository = createReportingRepository(db);
  return {
    registers: repository,
    ledger: repository,
    search: repository,
    wards: repository,
    clock,
  };
}
