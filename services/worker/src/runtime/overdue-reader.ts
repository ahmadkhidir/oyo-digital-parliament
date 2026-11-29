/**
 * The in-state overdue read the overdue check walks (`C-083`; `C-074` `listOverdue`; `FEAT-007`,
 * `FEAT-008`).
 *
 * The eligibility rule is not restated here: `createDecisionRepository(...).listOverdue` is the read
 * that excludes out-of-area submissions and still-awaiting ones inside the window, because that
 * exclusion belongs where the SQL is. This adapter only turns the read's single ordered answer into
 * the pages the job walks, and never widens the scope.
 *
 * `C-074` fixes no cursor for the set, and the repository returns one bounded, deterministically
 * ordered page. The adapter therefore reads the set once per run instant, up to the run's own ceiling,
 * and pages through it: the order is `submittedAt` then identifier, so an offset is a stable cursor
 * within one run, and the job never sees a row twice or misses one between pages. The ceiling is the
 * job's own bound (`C-083` walks at most two hundred pages of fifty), so a set larger than it is beyond
 * the campaign's scale and would be truncated anyway by the job's page cap.
 *
 * @module runtime/overdue-reader
 */
import { createDecisionRepository, type Database } from '@odp/db';
import type { OverdueSubmission } from '@odp/domain';

import type { InStateOverdueReader, OverduePage } from '../jobs/overdue-check/run.ts';
import { OVERDUE_PAGE_CAP, OVERDUE_PAGE_LIMIT } from '../jobs/overdue-check/run.ts';

/** The largest set one run reads, matching the job's own page bound. */
export const OVERDUE_SET_CEILING = OVERDUE_PAGE_CAP * OVERDUE_PAGE_LIMIT;

/** A cursor names an offset into the run's ordered set. */
const CURSOR_PATTERN = /^offset:(\d{1,6})$/;

/**
 * Read a page cursor.
 *
 * @param cursor - `null` for the first page, or a token this adapter issued.
 * @returns The offset, or `null` when the token is not this adapter's.
 */
export function readOverdueCursor(cursor: string | null): number | null {
  if (cursor === null) return 0;
  const match = CURSOR_PATTERN.exec(cursor);
  if (match === null) return null;
  const offset = Number(match[1]);
  return Number.isSafeInteger(offset) && offset >= 0 ? offset : null;
}

/**
 * One page of the run's ordered set, with the cursor that reaches the next one.
 *
 * @param rows - The set the decision read returned for one run instant.
 * @param cursor - `null` for the first page, or a token this adapter issued.
 * @param limit - The page size the job asked for.
 * @throws when the cursor is not this adapter's.
 */
export function paginateOverdue(
  rows: readonly OverdueSubmission[],
  cursor: string | null,
  limit: number,
): OverduePage {
  const offset = readOverdueCursor(cursor);
  if (offset === null) {
    throw new Error('the overdue read was given a cursor it did not issue');
  }
  const page = rows.slice(offset, offset + limit);
  const next = offset + limit < rows.length ? offset + limit : null;
  return { rows: page, nextCursor: next === null ? null : `offset:${String(next)}` };
}

/**
 * Create the overdue reader bound to the primary database.
 *
 * @param db - The shared client. The adapter never opens a transaction of its own.
 */
export function createInStateOverdueReader(db: Database): InStateOverdueReader {
  const decisions = createDecisionRepository(db);
  // One run instant's set is all an instance ever holds: a job walks its pages back to back, and a
  // later run is a later day. Keeping one entry stops a long-lived process accumulating a daily copy
  // of the set.
  let cached: { readonly at: string; readonly rows: readonly OverdueSubmission[] } | null = null;

  return {
    async listInStateOverdue({ at, cursor, limit }): Promise<OverduePage> {
      if (cached === null || cached.at !== at) {
        cached = { at, rows: await decisions.listOverdue({ at, limit: OVERDUE_SET_CEILING }) };
      }
      return paginateOverdue(cached.rows, cursor, limit);
    },
  };
}
