/**
 * The `system` actor's audit append (`C-090`, `NFR-028`).
 *
 * A scheduled run changes state without a person, and `C-090` still requires the change to be
 * attributable: actor `system`, a stated reason, and counts rather than content. The append is awaited
 * before the run records itself complete, because a change nobody can account for is not a change the
 * campaign may keep.
 *
 * The identifier factory is the platform's own, so an audit identifier is minted once and never
 * derived from a counter, a person or a run key.
 *
 * @module runtime/audit
 */
import { createAuditEventRepository, type Database } from '@odp/db';
import type { AppendAuditEventDeps, IdentifierPort } from '@odp/domain';

/**
 * Create the append bundle a job hands to `appendAuditEvent`.
 *
 * @param db - The shared client.
 * @param identifiers - The platform identifier factory, providing `next('aud')`.
 */
export function createAuditAppendDeps(
  db: Database,
  identifiers: IdentifierPort,
): AppendAuditEventDeps {
  return {
    store: createAuditEventRepository(db),
    identifiers: { next: (prefix: string) => identifiers.next(prefix) },
  };
}
