/**
 * Reporting persistence (`C-024`, `C-025`, `C-038`; `FEAT-007`, `FEAT-008`, `NFR-001`, `NFR-003`,
 * `NFR-009`).
 *
 * One read-only repository serves the three public reads. Nothing here writes: a figure is counted
 * from the rows that already exist, and the same predicates decide the rows and the totals, so a page
 * and its headline cannot disagree.
 *
 * The predicates that are rules rather than filters are kept in one place in this file:
 *
 * - **the ledger and the register exclude nothing the specification says is in scope** — a commitment
 *   is in the register whatever its status, and a declined, unanswered or withheld submission is in
 *   the ledger whatever later happened to it;
 * - **the ledger never admits an out-of-area submission** (`FEAT-008`): its scope is `in_state` by
 *   construction, so no decision and no clock can bring one into the count;
 * - **a withheld row publishes its legal note** (`FEAT-014`, `screens/09-public-ledger.md`): a
 *   submission withheld on declaration is held by its own status while the review that explains it is
 *   still `open`, so the note is published for the withheld state and not only for a reviewer's
 *   `withheld` or `takedown` outcome;
 * - **search reads only the derived projection** (`C-038`), which a publication fills and a
 *   withdrawal empties, so no draft, held text or withdrawn body can be returned.
 *
 * Indexes this read path relies on are declared beside their tables: `commitment_target_idx` and
 * `commitment_ward_idx` for the register, `submission_queue_idx` for the twenty-one-day set, and
 * `search_document_document_idx` for the full-text query.
 */
import { and, desc, eq, lt, or, sql, type SQL } from 'drizzle-orm';
import {
  DECISION_WINDOW_DAYS,
  REPORTING_CURSOR_PATTERN,
  type CommitmentRegisterPort,
  type CommitmentRegisterQuery,
  type CommitmentRegisterRead,
  type CommitmentRegisterRow,
  type LedgerRow,
  type PublicLedgerPort,
  type PublicLedgerQuery,
  type PublicLedgerRead,
  type ReportingSearchPort,
  type ReportingWardPort,
  type SearchQuery,
  type SearchRead,
  type SearchRow,
} from '@odp/domain';
import { executorOf, type Executor } from '../../client.ts';
import { commitment } from '../../schema/commitment.ts';
import { submission } from '../../schema/submission.ts';
import { ward } from '../../schema/ward.ts';
import { buildSearchTsQuery } from '../../search/query.ts';

/** One repository implements the three public read ports and the ward existence check. */
export type ReportingRepository = CommitmentRegisterPort &
  PublicLedgerPort &
  ReportingSearchPort &
  ReportingWardPort;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The most words a search snippet carries before it is cut at a word boundary (`C-038`). */
const SNIPPET_MAX_WORDS = 30;

/**
 * `ts_headline` settings for a readable snippet (`C-038`).
 *
 * The markers are set to empty *quoted* values on purpose: `StartSel=` with an unquoted empty value
 * takes the following comma as its value, so the match came back as `,borehole,` in the result list.
 * Fragment mode starts the window at a word before the match rather than on the match, so a snippet
 * reads as text instead of beginning where the query happened to land, and the fragment delimiter is
 * silenced because one fragment is asked for.
 */
const SNIPPET_OPTIONS = `StartSel="", StopSel="", MaxWords=${SNIPPET_MAX_WORDS}, MinWords=8, ShortWord=2, MaxFragments=1, FragmentDelimiter=""`;

/** The `C-001` instant form for a `Date`. */
function toIsoSeconds(at: Date): string {
  return at.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** The instant `days` before an instant, in `C-001` form. */
function minusDays(instant: string, days: number): string {
  return toIsoSeconds(new Date(Date.parse(instant) - days * DAY_MS));
}

/** The identifier a cursor addresses, or `null` when the cursor is not one of this read's own. */
function decodeCursor(cursor: string | undefined, prefix: 'sub' | 'com'): string | null {
  if (cursor === undefined || !REPORTING_CURSOR_PATTERN.test(cursor)) return null;
  const body = cursor.slice('cur_'.length);
  return body === '' ? null : `${prefix}_${body}`;
}

/** The cursor that addresses one row, using the identifier body only. */
function encodeCursor(id: string): string {
  return `cur_${id.slice(4)}`;
}

interface CommitmentRow {
  readonly id: string;
  readonly reference: string;
  readonly pillar: CommitmentRegisterRow['pillar'];
  readonly owner: string;
  readonly costBand: CommitmentRegisterRow['costBand'];
  readonly targetDate: string;
  readonly status: CommitmentRegisterRow['status'];
  readonly statusReason: string | null;
  readonly withdrawnByAuthor: boolean;
  readonly wardId: string;
  readonly wardName: string;
  readonly updatedAt: string;
}

type LedgerSqlRow = {
  readonly id: string;
  readonly reference: string;
  readonly ward_id: string | null;
  readonly ward_name: string | null;
  readonly submitted_at: string;
  readonly status: LedgerRow['status'];
  readonly has_decline: boolean;
  readonly live_type: 'commit' | 'decline' | 'refer' | null;
  readonly live_reason: string | null;
  readonly live_signatory_name: string | null;
  readonly live_published_at: string | null;
  readonly legal_note: string | null;
};

type SearchSqlRow = {
  readonly reference: string;
  readonly submission_id: string;
  readonly body: string;
  readonly ward_id: string | null;
  readonly pillar: SearchRow['pillar'];
  readonly status: SearchRow['status'];
  readonly rank: string | number;
  readonly snippet: string;
};

/**
 * Builds the reporting repository bound to an executor.
 *
 * @param executor - The shared client, or an open transaction a caller is already holding.
 */
export function createReportingRepository(executor: Executor): ReportingRepository {
  const db = executorOf(executor);

  return {
    async exists(wardId) {
      const rows = await db.select({ id: ward.id }).from(ward).where(eq(ward.id, wardId)).limit(1);
      return rows.length === 1;
    },

    async readCommitmentRegister(query: CommitmentRegisterQuery): Promise<CommitmentRegisterRead> {
      const filters: SQL[] = [];
      if (query.wardId !== undefined) filters.push(eq(commitment.wardId, query.wardId));
      if (query.localGovernmentArea !== undefined) {
        filters.push(eq(ward.localGovernmentArea, query.localGovernmentArea));
      }
      if (query.pillar !== undefined) filters.push(eq(commitment.pillar, query.pillar));
      if (query.status !== undefined) filters.push(eq(commitment.status, query.status));
      const scope = and(...filters);

      const cursorId = decodeCursor(query.cursor, 'com');
      let after: SQL | undefined;
      if (cursorId !== null) {
        const anchorRows = await db
          .select({ updatedAt: commitment.updatedAt, id: commitment.id })
          .from(commitment)
          .where(eq(commitment.id, cursorId))
          .limit(1);
        const anchor = anchorRows[0];
        if (anchor !== undefined) {
          after = or(
            lt(commitment.updatedAt, anchor.updatedAt),
            and(eq(commitment.updatedAt, anchor.updatedAt), lt(commitment.id, anchor.id)),
          );
        }
      }

      const rows = await db
        .select({
          id: commitment.id,
          reference: submission.reference,
          pillar: commitment.pillar,
          owner: commitment.owner,
          costBand: commitment.costBand,
          targetDate: commitment.targetDate,
          status: commitment.status,
          statusReason: commitment.statusReason,
          withdrawnByAuthor: commitment.withdrawnByAuthor,
          wardId: ward.id,
          wardName: ward.name,
          updatedAt: commitment.updatedAt,
        })
        .from(commitment)
        .innerJoin(submission, eq(submission.id, commitment.submissionId))
        .innerJoin(ward, eq(ward.id, commitment.wardId))
        .where(and(scope, after))
        .orderBy(desc(commitment.updatedAt), desc(commitment.id))
        .limit(query.limit + 1);

      const page = rows.slice(0, query.limit);
      const last = page[page.length - 1];
      const hasMore = rows.length > query.limit;

      const countRows = await db
        .select({ count: sql<number>`count(*)` })
        .from(commitment)
        .innerJoin(submission, eq(submission.id, commitment.submissionId))
        .innerJoin(ward, eq(ward.id, commitment.wardId))
        .where(scope);

      // The register totals are the register's own figures: a row filter narrows the rows and the
      // result count, never the headline totals (`screens/08-commitment-register.md`).
      const totalRows = await db
        .select({ status: commitment.status, count: sql<number>`count(*)` })
        .from(commitment)
        .groupBy(commitment.status);

      const totals = { committed: 0, delivered: 0, slipped: 0, dropped: 0 };
      for (const row of totalRows) totals[row.status] = Number(row.count);

      const commitments: CommitmentRegisterRow[] = page.map((row: CommitmentRow) => ({
        id: row.id,
        reference: row.reference,
        pillar: row.pillar,
        owner: row.owner,
        costBand: row.costBand,
        targetDate: row.targetDate,
        status: row.status,
        statusReason: row.statusReason,
        withdrawnByAuthor: row.withdrawnByAuthor,
        ward: { id: row.wardId, name: row.wardName },
        updatedAt: row.updatedAt,
      }));

      return {
        totals,
        resultCount: Number(countRows[0]?.count ?? 0),
        commitments,
        nextCursor: hasMore && last !== undefined ? encodeCursor(last.id) : null,
        hasMore,
      };
    },

    async readPublicLedger(query: PublicLedgerQuery): Promise<PublicLedgerRead> {
      const boundary = minusDays(query.at, DECISION_WINDOW_DAYS);

      // `FEAT-008` / `C-025`: an in-state submission is in the ledger because a decline answered it,
      // because it is withheld, or because its twenty-one-day clock has run out. Out-of-area is
      // absent by construction; a withdrawal never removes a row that already qualified.
      const membership = sql`(
        exists (
          select 1 from decision as d_decline
          where d_decline.submission_id = s.id and d_decline.type = 'decline'
        )
        or s.status = 'withheld'
        or (
          s.status in ('awaiting_decision', 'withdrawn')
          and s.submitted_at < ${boundary}::timestamptz
        )
      )`;
      const scope: SQL[] = [sql`s.location_scope = 'in_state'`, membership];
      if (query.wardId !== undefined) scope.push(sql`s.ward_id = ${query.wardId}`);

      const conditions = [...scope];
      const cursorId = decodeCursor(query.cursor, 'sub');
      if (cursorId !== null) {
        const anchorRows = await db.execute<{ id: string; submitted_at: string }>(sql`
          select id, to_char(submitted_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
            as submitted_at
          from submission
          where id = ${cursorId}
          limit 1
        `);
        const anchor = anchorRows.rows[0];
        if (anchor !== undefined) {
          conditions.push(
            sql`(s.submitted_at, s.id) < (${anchor.submitted_at}::timestamptz, ${anchor.id})`,
          );
        }
      }

      const rows = await db.execute<LedgerSqlRow>(sql`
        select
          s.id,
          s.reference,
          s.ward_id,
          w.name as ward_name,
          to_char(s.submitted_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as submitted_at,
          s.status,
          exists (
            select 1 from decision as d_decline
            where d_decline.submission_id = s.id and d_decline.type = 'decline'
          ) as has_decline,
          live.type as live_type,
          live.reason as live_reason,
          live.signatory_name as live_signatory_name,
          case
            when live.published_at is null then null
            else to_char(live.published_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
          end as live_published_at,
          case
            when legal.status in ('withheld', 'takedown') then legal.public_note
            when legal.status = 'open' and s.status = 'withheld' then legal.public_note
            else null
          end as legal_note
        from submission s
        left join ward w on w.id = s.ward_id
        left join lateral (
          select d.type, d.reason, d.published_at, st.full_name as signatory_name
          from decision d
          inner join staff_user st on st.id = d.signatory_id
          where d.submission_id = s.id
            and not exists (
              select 1 from decision as successor
              where successor.supersedes_decision_id = d.id
            )
          limit 1
        ) live on true
        left join lateral (
          select lr.status, lr.public_note
          from legal_review lr
          where lr.submission_id = s.id and lr.comment_id is null
          order by coalesce(lr.decided_at, lr.requested_at) desc, lr.id desc
          limit 1
        ) legal on true
        where ${sql.join(conditions, sql` and `)}
        order by s.submitted_at desc, s.id desc
        limit ${query.limit + 1}
      `);

      const page = rows.rows.slice(0, query.limit);
      const lastRow = page[page.length - 1];
      const hasMore = rows.rows.length > query.limit;

      // The totals use the same scope as the rows, without the cursor: a page never changes a figure.
      // The buckets follow the label priority, so every row is counted exactly once and a withheld
      // entry is always in the withheld figure, never hidden inside a decline it once received.
      const totalRows = await db.execute<{
        declined: string;
        unanswered: string;
        withheld: string;
      }>(sql`
        select
          count(*) filter (where s.status <> 'withheld' and s.has_decline) as declined,
          count(*) filter (
            where s.status <> 'withheld'
              and not s.has_decline
              and s.status in ('awaiting_decision', 'withdrawn')
              and s.submitted_at < ${boundary}::timestamptz
          ) as unanswered,
          count(*) filter (where s.status = 'withheld') as withheld
        from (
          select s.*, exists (
            select 1 from decision as d_decline
            where d_decline.submission_id = s.id and d_decline.type = 'decline'
          ) as has_decline
          from submission s
          where ${sql.join(scope, sql` and `)}
        ) s
      `);
      const totalsRow = totalRows.rows[0];

      const entries: LedgerRow[] = page.map((row) => ({
        reference: row.reference,
        ward:
          row.ward_id === null || row.ward_name === null
            ? null
            : { id: row.ward_id, name: row.ward_name },
        submittedAt: row.submitted_at,
        status: row.status,
        hasDeclineDecision: row.has_decline,
        liveDecision:
          row.live_type === null ||
          row.live_reason === null ||
          row.live_signatory_name === null ||
          row.live_published_at === null
            ? null
            : {
                type: row.live_type,
                reason: row.live_reason,
                signatoryDisplayName: row.live_signatory_name,
                publishedAt: row.live_published_at,
              },
        legalNote: row.legal_note,
      }));

      return {
        totals: {
          declined: Number(totalsRow?.declined ?? 0),
          unanswered: Number(totalsRow?.unanswered ?? 0),
          withheld: Number(totalsRow?.withheld ?? 0),
        },
        entries,
        nextCursor: hasMore && lastRow !== undefined ? encodeCursor(lastRow.id) : null,
        hasMore,
      };
    },

    async search(query: SearchQuery): Promise<SearchRead> {
      const tsQuery = buildSearchTsQuery(query.q);
      const scope: SQL[] = [sql`sd.document @@ q.tsq`];
      if (query.wardId !== undefined) scope.push(sql`sd.ward_id = ${query.wardId}`);
      if (query.pillar !== undefined) scope.push(sql`sd.pillar = ${query.pillar}`);

      const conditions = [...scope];
      const cursorId = decodeCursor(query.cursor, 'sub');
      if (cursorId !== null) {
        const anchorRows = await db.execute<{ rank: string | number }>(sql`
          select ts_rank(document, ${tsQuery}) as rank
          from search_document
          where submission_id = ${cursorId}
        `);
        const anchor = anchorRows.rows[0];
        if (anchor !== undefined) {
          const rank = Number(anchor.rank);
          conditions.push(
            sql`(
              ts_rank(sd.document, q.tsq) < ${rank}
              or (ts_rank(sd.document, q.tsq) = ${rank} and sd.submission_id > ${cursorId})
            )`,
          );
        }
      }

      // A body short enough to show whole is its own snippet: it keeps the author's final punctuation,
      // which fragment mode drops along with the closing token.
      const rows = await db.execute<SearchSqlRow>(sql`
        select
          sd.reference,
          sd.submission_id,
          sd.body,
          sd.ward_id,
          sd.pillar,
          sd.status,
          ts_rank(sd.document, q.tsq) as rank,
          case
            when cardinality(regexp_split_to_array(btrim(sd.body), '\\s+')) <= ${SNIPPET_MAX_WORDS}
              then btrim(sd.body)
            else regexp_replace(
              btrim(ts_headline('simple', sd.body, q.tsq, ${SNIPPET_OPTIONS})),
              '^[[:space:],.;:!?]+',
              ''
            )
          end as snippet
        from search_document sd
        cross join ${tsQuery} as q (tsq)
        where ${sql.join(conditions, sql` and `)}
        order by rank desc, sd.submission_id asc
        limit ${query.limit + 1}
      `);

      const page = rows.rows.slice(0, query.limit);
      const lastRow = page[page.length - 1];
      const hasMore = rows.rows.length > query.limit;

      const countRows = await db.execute<{ count: string }>(sql`
        select count(*) as count
        from search_document sd
        cross join ${tsQuery} as q (tsq)
        where ${sql.join(scope, sql` and `)}
      `);

      const results: SearchRow[] = page.map((row) => ({
        reference: row.reference,
        body: row.body,
        snippet: row.snippet,
        pillar: row.pillar,
        ...(row.ward_id === null ? {} : { wardId: row.ward_id }),
        status: row.status,
        rank: Number(row.rank),
      }));

      return {
        results,
        resultCount: Number(countRows.rows[0]?.count ?? 0),
        nextCursor: hasMore && lastRow !== undefined ? encodeCursor(lastRow.submission_id) : null,
        hasMore,
      };
    },
  };
}
