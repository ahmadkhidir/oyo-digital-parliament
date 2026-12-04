/**
 * Suite-wide teardown for `packages/db` (`packages/db/AGENTS.md` Checks).
 *
 * The disposable-database harness migrates one template per worker process and clones it per suite.
 * This teardown removes those templates and any database a crashed worker left behind, so a local
 * development server does not accumulate dozens of `odp_test_*` databases.
 */
import { disposeTestTemplates } from '../src/testing/database.ts';

export async function setup(): Promise<void> {
  // Nothing to prepare: the harness creates its template lazily on first use.
}

export async function teardown(): Promise<void> {
  await disposeTestTemplates();
}
