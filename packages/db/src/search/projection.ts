/**
 * The full-text projection (`C-038`, `NFR-009`).
 *
 * The projection is derived state: `search_document` is rebuilt from `submission` and never written
 * by a request path as the source of truth. A rebuild is atomic and idempotent - clearing and
 * refilling in one transaction - so a reader never sees a half-built index and running it twice
 * produces the same rows.
 *
 * A publication also indexes its own row and a withdrawal removes it, in the same transaction as the
 * change (`indexPublishedSubmission`, `removeSubmissionFromSearchProjection`); those two writes are
 * what keep a live record searchable without waiting for a rebuild.
 *
 * Only published submissions enter the projection: `awaiting_decision` and `decided`. A withdrawn,
 * withheld or out-of-area submission is absent, so its text cannot be surfaced by a search that
 * `C-038` promises returns no held or withdrawn body.
 */
import { sql } from 'drizzle-orm';
import { isTransactionScope, withTransaction, type Executor, executorOf } from '../client.ts';
import { searchDocument } from '../schema/search-document.ts';
import { submission } from '../schema/submission.ts';

/** Statuses whose submission text is public and searchable. */
const SEARCHABLE_SUBMISSION_STATUSES = ['awaiting_decision', 'decided'] as const;

/**
 * Rebuilds the whole projection from the authoritative tables.
 *
 * @param executor - The client or an open transaction.
 * @param refreshedAt - The instant stamped on every rebuilt row, supplied by the caller's clock.
 * @returns How many published submissions were indexed.
 */
export async function rebuildSearchProjection(
  executor: Executor,
  refreshedAt: string,
): Promise<number> {
  if (isTransactionScope(executor)) return rebuild(executor, refreshedAt);
  return withTransaction((scope) => rebuild(scope, refreshedAt), executor);
}

async function rebuild(executor: Executor, refreshedAt: string): Promise<number> {
  const db = executorOf(executor);
  await db.execute(sql`delete from ${searchDocument}`);

  const statuses = sql.join(
    SEARCHABLE_SUBMISSION_STATUSES.map((status) => sql`${status}`),
    sql`, `,
  );
  const result = await db.execute(sql`
    insert into ${searchDocument}
      (submission_id, reference, ward_id, pillar, status, body, location_text, refreshed_at)
    select id, reference, ward_id, pillar, status, body, location_text, ${refreshedAt}::timestamptz
    from ${submission}
    where status in (${statuses})
    returning submission_id
  `);

  return result.rows.length;
}

/** The columns a publication indexes; the projection copies them, it never writes the record. */
export interface SearchableSubmission {
  readonly id: string;
  readonly reference: string;
  readonly wardId?: string;
  readonly pillar: string;
  readonly status: string;
  readonly body: string;
  readonly locationText: string;
}

/**
 * Adds or refreshes one submission's projection row at publication (`C-014`).
 *
 * The row is written in the publication's own transaction, so a reader never finds a published
 * submission that search cannot see, and a failed index fails the publication rather than leaving it
 * silently unsearchable. A submission in a non-searchable status is removed instead: `C-038` promises
 * a search that returns no held, withdrawn or out-of-area body.
 *
 * @param executor - The client or the open publication transaction.
 * @param row - The submission's public columns.
 * @param refreshedAt - The instant stamped on the row, supplied by the caller's clock.
 */
export async function indexPublishedSubmission(
  executor: Executor,
  row: SearchableSubmission,
  refreshedAt: string,
): Promise<void> {
  const db = executorOf(executor);
  if (!(SEARCHABLE_SUBMISSION_STATUSES as readonly string[]).includes(row.status)) {
    await removeSubmissionFromSearchProjection(executor, row.id);
    return;
  }

  await db.execute(sql`
    insert into ${searchDocument}
      (submission_id, reference, ward_id, pillar, status, body, location_text, refreshed_at)
    values (
      ${row.id},
      ${row.reference},
      ${row.wardId ?? null},
      ${row.pillar},
      ${row.status},
      ${row.body},
      ${row.locationText},
      ${refreshedAt}::timestamptz
    )
    on conflict (submission_id) do update set
      reference = excluded.reference,
      ward_id = excluded.ward_id,
      pillar = excluded.pillar,
      status = excluded.status,
      body = excluded.body,
      location_text = excluded.location_text,
      refreshed_at = excluded.refreshed_at
  `);
}

/**
 * Removes one submission from the projection (`C-015`).
 *
 * The projection is derived: removing its row changes no published record, and the next rebuild
 * recreates it from the authoritative table if the submission is searchable again.
 */
export async function removeSubmissionFromSearchProjection(
  executor: Executor,
  submissionId: string,
): Promise<void> {
  const db = executorOf(executor);
  await db.execute(
    sql`delete from ${searchDocument} where ${searchDocument.submissionId} = ${submissionId}`,
  );
}
