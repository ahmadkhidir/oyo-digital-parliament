/**
 * Submission persistence and the public record (`schema.md` Submission, Decision, Commitment,
 * Backing, Comment and LegalReview; `C-014`, `C-015`, `C-023`, `C-072`).
 *
 * The write half owns the submission row, its public reference, the withdrawal state and the legal case
 * a declared allegation opens. The read half assembles the record `C-023` returns: the submission with
 * its ward and author display name, the live decision and the decisions it superseded, the commitment,
 * the active backing summary and the state of its count, and the published comment page.
 *
 * A count the concentration rule holds is published as `under_review`, never as a settled number
 * (`FEAT-005`, `C-017`, `C-085`). The rule is the domain's, evaluated over the trailing day at the
 * instant of the read rather than stored on the row, so the record read and the backing read cannot
 * disagree about a count.
 *
 * The read is the public projection, so it carries no personal field: the author is named by the
 * display name the platform already publishes, never by a member identifier, a real name or a number
 * (`C-001`, `C-023`).
 *
 * A reference is allocated under a transaction-scoped advisory lock, because `ODP-######` is a
 * sequential public number and two simultaneous publications must not take one number. The lock is
 * released with the transaction, so a failed publication leaves no gap to clean up.
 */
import { and, asc, desc, eq, gt, inArray, lt, or, sql } from 'drizzle-orm';
import { anomalyWindow, backingCountState } from '@odp/domain';
import type {
  Submission,
  SubmissionCommitmentPort,
  SubmissionLegalHold,
  SubmissionLegalHoldPort,
  SubmissionPort,
  SubmissionRecordData,
  SubmissionRecordPort,
  SubmissionRecordQuery,
} from '@odp/domain';
import { executorOf, isTransactionScope, withTransaction, type Executor } from '../../client.ts';
import { backing } from '../../schema/backing.ts';
import { comment } from '../../schema/comment.ts';
import { toContractInstant } from '../../schema/columns.ts';
import { commitment } from '../../schema/commitment.ts';
import { decision } from '../../schema/decision.ts';
import { legalReview } from '../../schema/legal-review.ts';
import { member } from '../../schema/member.ts';
import { staffUser } from '../../schema/staff-user.ts';
import { submission } from '../../schema/submission.ts';
import { ward } from '../../schema/ward.ts';
import { createBackingRepository } from '../backing/backing.repository.ts';

/** The identifier kind `C-001` assigns to a pagination cursor. */
const CURSOR_PREFIX = 'cur_';
const CURSOR_PATTERN = /^cur_[0-9A-Z]{4,26}$/;
/** The record prefixes stripped from a cursor body. */
const SUBMISSION_PREFIX = 'sub_';
const COMMENT_PREFIX = 'cmt_';

/** The publication statuses a ward list and the similarity corpus present (`C-023`, `C-038`). */
const PUBLISHED_STATUSES = ['awaiting_decision', 'decided'] as const;

/** The reference lock: one key for the whole sequence. */
const REFERENCE_LOCK_KEY = 'odp.submission.reference';

/** One repository implements the submission write and read ports; nothing else writes this table. */
export type SubmissionRepository = SubmissionPort &
  SubmissionRecordPort &
  SubmissionLegalHoldPort &
  SubmissionCommitmentPort;

/** Maps a stored row to the domain type. */
function toSubmission(row: typeof submission.$inferSelect): Submission {
  return {
    id: row.id,
    reference: row.reference,
    authorId: row.authorId,
    ...(row.recorderId === null ? {} : { recorderId: row.recorderId }),
    ...(row.wardId === null ? {} : { wardId: row.wardId }),
    wardStatus: row.wardStatus,
    type: row.type,
    body: row.body,
    pillar: row.pillar,
    locationText: row.locationText,
    locationScope: row.locationScope,
    ...(row.costBand === null ? {} : { costBand: row.costBand }),
    ...(row.responsibleAuthority === null
      ? {}
      : { responsibleAuthority: row.responsibleAuthority }),
    status: row.status,
    containsNamedEntity: row.containsNamedEntity,
    source: row.source,
    submittedAt: row.submittedAt,
    ...(row.withdrawnAt === null ? {} : { withdrawnAt: row.withdrawnAt }),
  };
}

function encodeCursor(prefix: string, id: string): string {
  const body = id.startsWith(prefix) ? id.slice(prefix.length) : id;
  return `${CURSOR_PREFIX}${body}`;
}

function decodeCursor(cursor: string | undefined): string | null {
  if (cursor === undefined || !CURSOR_PATTERN.test(cursor)) return null;
  return cursor.slice(CURSOR_PREFIX.length);
}

/**
 * Builds the submission repository bound to an executor.
 *
 * @param executor - The client, or the transaction the calling use case already holds.
 */
export function createSubmissionRepository(executor: Executor): SubmissionRepository {
  return {
    async create(input) {
      const run = async (scope: Executor): Promise<Submission> => {
        const db = executorOf(scope);
        await db.execute(sql`select pg_advisory_xact_lock(hashtext(${REFERENCE_LOCK_KEY}))`);
        const next = await db.execute<{ next: number }>(sql`
          select coalesce(max(right(${submission.reference}, 6)::int), 0) + 1 as next
          from ${submission}
        `);
        const value = Number(next.rows[0]?.next ?? 1);
        const reference = `ODP-${String(value).padStart(6, '0')}`;

        const inserted = await db
          .insert(submission)
          .values({
            id: input.id,
            reference,
            authorId: input.authorId,
            recorderId: input.recorderId ?? null,
            wardId: input.wardId ?? null,
            wardStatus: input.wardStatus,
            type: input.type,
            body: input.body,
            pillar: input.pillar,
            locationText: input.locationText,
            locationScope: input.locationScope,
            costBand: input.costBand ?? null,
            responsibleAuthority: input.responsibleAuthority ?? null,
            status: input.status,
            containsNamedEntity: input.containsNamedEntity,
            source: input.source,
            submittedAt: input.submittedAt,
            withdrawnAt: input.withdrawnAt ?? null,
          })
          .returning();

        const row = inserted[0];
        if (row === undefined) throw new Error('the submission insert returned no row');
        return toSubmission(row);
      };

      return isTransactionScope(executor) ? run(executor) : withTransaction(run, executor);
    },

    async findByReference(reference) {
      const rows = await executorOf(executor)
        .select()
        .from(submission)
        .where(eq(submission.reference, reference))
        .limit(1);
      const row = rows[0];
      return row === undefined ? null : toSubmission(row);
    },

    async markWithdrawn(input) {
      const updated = await executorOf(executor)
        .update(submission)
        .set({ status: 'withdrawn', withdrawnAt: input.withdrawnAt })
        .where(and(eq(submission.id, input.submissionId), sql`${submission.status} <> 'withdrawn'`))
        .returning({ id: submission.id });
      return updated.length === 1;
    },

    async countBackings(submissionId) {
      const rows = await executorOf(executor)
        .select({ total: sql<number>`count(*)` })
        .from(backing)
        .where(eq(backing.submissionId, submissionId));
      return Number(rows[0]?.total ?? 0);
    },

    async listForSimilarity(input) {
      const rows = await executorOf(executor)
        .select()
        .from(submission)
        .where(
          and(
            eq(submission.wardId, input.wardId),
            sql`${submission.authorId} <> ${input.excludeAuthorId}`,
            inArray(submission.status, [...PUBLISHED_STATUSES]),
          ),
        )
        .orderBy(desc(submission.submittedAt))
        .limit(input.limit);
      return rows.map(toSubmission);
    },

    async listByWard(input) {
      const db = executorOf(executor);
      const cursorId = decodeCursor(input.cursor);
      let anchor: { readonly submittedAt: string; readonly id: string } | null = null;
      if (cursorId !== null) {
        const anchors = await db
          .select({ submittedAt: submission.submittedAt, id: submission.id })
          .from(submission)
          .where(
            and(
              eq(submission.id, `${SUBMISSION_PREFIX}${cursorId}`),
              eq(submission.wardId, input.wardId),
            ),
          )
          .limit(1);
        anchor = anchors[0] ?? null;
      }

      const afterCursor =
        anchor === null
          ? undefined
          : or(
              lt(submission.submittedAt, anchor.submittedAt),
              and(eq(submission.submittedAt, anchor.submittedAt), lt(submission.id, anchor.id)),
            );

      const rows = await db
        .select()
        .from(submission)
        .where(
          and(
            eq(submission.wardId, input.wardId),
            inArray(submission.status, [...PUBLISHED_STATUSES]),
            afterCursor,
          ),
        )
        .orderBy(desc(submission.submittedAt), desc(submission.id))
        .limit(input.limit + 1);

      const page = rows.slice(0, input.limit);
      const last = page[page.length - 1];
      return {
        submissions: page.map(toSubmission),
        nextCursor:
          rows.length > input.limit && last !== undefined
            ? encodeCursor(SUBMISSION_PREFIX, last.id)
            : null,
      };
    },

    async read(query: SubmissionRecordQuery): Promise<SubmissionRecordData | null> {
      const db = executorOf(executor);

      const rows = await db
        .select({
          row: submission,
          authorDisplayName: member.displayName,
          recorderDisplayName: staffUser.fullName,
          wardName: ward.name,
          wardLocalGovernmentArea: ward.localGovernmentArea,
        })
        .from(submission)
        .innerJoin(member, eq(member.id, submission.authorId))
        .leftJoin(ward, eq(ward.id, submission.wardId))
        .leftJoin(staffUser, eq(staffUser.id, submission.recorderId))
        .where(eq(submission.reference, query.reference))
        .limit(1);

      const found = rows[0];
      if (found === undefined) return null;
      const row = found.row;

      const decisions = await db
        .select({ row: decision, signatoryDisplayName: staffUser.fullName })
        .from(decision)
        .innerJoin(staffUser, eq(staffUser.id, decision.signatoryId))
        .where(eq(decision.submissionId, row.id))
        .orderBy(desc(decision.version));
      const live = decisions.find(
        (candidate) =>
          !decisions.some((other) => other.row.supersedesDecisionId === candidate.row.id),
      );

      const commitments = await db
        .select()
        .from(commitment)
        .where(eq(commitment.submissionId, row.id))
        .limit(1);

      const counts = await db
        .select({
          total: sql<number>`count(*) filter (where ${backing.state} = 'active')`,
          checked: sql<number>`count(*) filter (where ${backing.state} = 'active' and ${backing.identityStateAtBacking} = 'checked')`,
        })
        .from(backing)
        .where(eq(backing.submissionId, row.id));

      const spread = await db
        .select({ wardId: backing.wardIdAtBacking, count: sql<number>`count(*)` })
        .from(backing)
        .where(and(eq(backing.submissionId, row.id), eq(backing.state, 'active')))
        .groupBy(backing.wardIdAtBacking)
        .orderBy(desc(sql`count(*)`), asc(backing.wardIdAtBacking));

      // `FEAT-005` / `C-085`: the concentration rule holds the count over the trailing day at the
      // instant of the read. `C-023`'s query carries no clock, so the store that holds the rows
      // supplies the instant, and the domain's own policy decides the state from the day's activity.
      const at = await readStoreInstant(db);
      const activity = await createBackingRepository(executor).readDayActivity({
        submissionId: row.id,
        ...anomalyWindow(at),
      });

      const legalNote = row.status === 'withheld' ? await readLegalNote(db, row.id) : null;

      const comments = await readCommentPage(db, row.id, query);

      return {
        submission: {
          id: row.id,
          reference: row.reference,
          authorDisplayName: found.authorDisplayName,
          ...(found.recorderDisplayName === null
            ? {}
            : { recorderDisplayName: found.recorderDisplayName }),
          ...(found.wardName === null || row.wardId === null
            ? {}
            : {
                ward: {
                  id: row.wardId,
                  name: found.wardName,
                  localGovernmentArea: found.wardLocalGovernmentArea ?? '',
                },
              }),
          type: row.type,
          body: row.body,
          pillar: row.pillar,
          locationText: row.locationText,
          locationScope: row.locationScope,
          ...(row.costBand === null ? {} : { costBand: row.costBand }),
          ...(row.responsibleAuthority === null
            ? {}
            : { responsibleAuthority: row.responsibleAuthority }),
          status: row.status,
          source: row.source,
          submittedAt: row.submittedAt,
          ...(row.withdrawnAt === null ? {} : { withdrawnAt: row.withdrawnAt }),
          backing: {
            backingCount: Number(counts[0]?.total ?? 0),
            checkedBackingCount: Number(counts[0]?.checked ?? 0),
            // `FEAT-005` / `C-085`: a count the concentration rule holds is under review, so the
            // record never presents it as settled. The members are not rejected and no backing moves.
            countState: backingCountState(activity),
            wardSpread: spread.map((entry) => ({
              wardId: entry.wardId,
              count: Number(entry.count),
            })),
          },
        },
        decision:
          live === undefined
            ? null
            : {
                id: live.row.id,
                version: live.row.version,
                type: live.row.type,
                reason: live.row.reason,
                ...(live.row.authority === null ? {} : { authority: live.row.authority }),
                signatoryDisplayName: live.signatoryDisplayName,
                ...(live.row.supersedesDecisionId === null
                  ? {}
                  : { supersedesDecisionId: live.row.supersedesDecisionId }),
                publishedAt: live.row.publishedAt,
              },
        supersededDecisions: decisions
          .filter((candidate) => candidate.row.id !== live?.row.id)
          .map((candidate) => ({
            id: candidate.row.id,
            version: candidate.row.version,
            type: candidate.row.type,
            reason: candidate.row.reason,
            ...(candidate.row.authority === null ? {} : { authority: candidate.row.authority }),
            signatoryDisplayName: candidate.signatoryDisplayName,
            ...(candidate.row.supersedesDecisionId === null
              ? {}
              : { supersedesDecisionId: candidate.row.supersedesDecisionId }),
            publishedAt: candidate.row.publishedAt,
          })),
        commitment:
          commitments[0] === undefined
            ? null
            : {
                id: commitments[0].id,
                owner: commitments[0].owner,
                costBand: commitments[0].costBand,
                targetDate: commitments[0].targetDate,
                status: commitments[0].status,
                ...(commitments[0].statusReason === null
                  ? {}
                  : { statusReason: commitments[0].statusReason }),
                withdrawnByAuthor: commitments[0].withdrawnByAuthor,
                pillar: commitments[0].pillar,
                ...(commitments[0].budgetLineReference === null
                  ? {}
                  : { budgetLineReference: commitments[0].budgetLineReference }),
                ...(commitments[0].budgetLineAmount === null
                  ? {}
                  : { budgetLineAmount: commitments[0].budgetLineAmount }),
                ...(commitments[0].budgetLineConfirmedById === null
                  ? {}
                  : { budgetLineConfirmedById: commitments[0].budgetLineConfirmedById }),
                updatedAt: commitments[0].updatedAt,
              },
        legalNote,
        discussion: {
          // `schema.md` carries no thread-lock state; the screen's locked state therefore reads as
          // open until the specification gives it a column (reported as a doc gap).
          locked: false,
          comments: comments.comments,
          nextCursor: comments.nextCursor,
        },
      };
    },

    async findOpenForSubmission(submissionId) {
      const rows = await executorOf(executor)
        .select({
          id: legalReview.id,
          requestedAt: legalReview.requestedAt,
          reviewAt: legalReview.reviewAt,
        })
        .from(legalReview)
        .where(and(eq(legalReview.submissionId, submissionId), eq(legalReview.status, 'open')))
        .orderBy(desc(legalReview.requestedAt))
        .limit(1);
      const row = rows[0];
      if (row === undefined) return null;
      // The date the reviewer recorded, or `schema.md`'s thirty days after the case was raised while
      // the column is null (`#226`).
      return {
        reviewId: row.id,
        reviewAt: row.reviewAt ?? addDays(row.requestedAt, 30),
      } satisfies SubmissionLegalHold;
    },

    async openForDeclaration(input) {
      await executorOf(executor).insert(legalReview).values({
        id: input.reviewId,
        submissionId: input.submissionId,
        commentId: null,
        requestedById: input.requestedById,
        reason: input.reason,
        status: 'open',
        reviewerId: null,
        outcomeReason: null,
        publicNote: input.publicNote,
        requestedAt: input.requestedAt,
        decidedAt: null,
      });
      return input.reviewId;
    },

    async markWithdrawnByAuthor(input) {
      const updated = await executorOf(executor)
        .update(commitment)
        .set({
          withdrawnByAuthor: true,
          authorWithdrawnAt: input.withdrawnAt,
          updatedAt: input.withdrawnAt,
        })
        .where(eq(commitment.submissionId, input.submissionId))
        .returning({ id: commitment.id });
      const row = updated[0];
      return row === undefined
        ? null
        : {
            id: row.id,
            withdrawnByAuthor: true as const,
            authorWithdrawnAt: input.withdrawnAt,
          };
    },
  } satisfies SubmissionRepository;
}

/**
 * The instant a time-dependent rule is evaluated at during a read.
 *
 * `C-023`'s query carries no clock, and `FEAT-005`'s concentration rule is evaluated over the trailing
 * day at the moment of the read (`C-085`) rather than from a stored flag. The store that holds the
 * rows supplies that instant, so the window and the rows it counts share one clock.
 */
async function readStoreInstant(db: ReturnType<typeof executorOf>): Promise<string> {
  const rows = await db.execute<{ at: string }>(sql`select now() as at`);
  const at = rows.rows[0]?.at;
  return toContractInstant(at ?? new Date().toISOString());
}

/** The published legal note for a held submission, or `null` while no note exists. */
async function readLegalNote(
  db: ReturnType<typeof executorOf>,
  submissionId: string,
): Promise<string | null> {
  const rows = await db
    .select({ publicNote: legalReview.publicNote })
    .from(legalReview)
    .where(
      and(eq(legalReview.submissionId, submissionId), sql`${legalReview.publicNote} is not null`),
    )
    .orderBy(desc(legalReview.requestedAt))
    .limit(1);
  return rows[0]?.publicNote ?? null;
}

/** One page of published comments, newest last, keyset by `(createdAt, id)`. */
async function readCommentPage(
  db: ReturnType<typeof executorOf>,
  submissionId: string,
  query: SubmissionRecordQuery,
): Promise<{
  comments: SubmissionRecordData['discussion']['comments'];
  nextCursor: string | null;
}> {
  const cursorBody = decodeCursor(query.commentCursor);
  let anchor: { readonly createdAt: string; readonly id: string } | null = null;
  if (cursorBody !== null) {
    const anchors = await db
      .select({ createdAt: comment.createdAt, id: comment.id })
      .from(comment)
      .where(
        and(
          eq(comment.id, `${COMMENT_PREFIX}${cursorBody}`),
          eq(comment.submissionId, submissionId),
        ),
      )
      .limit(1);
    anchor = anchors[0] ?? null;
  }

  const afterCursor =
    anchor === null
      ? undefined
      : or(
          gt(comment.createdAt, anchor.createdAt),
          and(eq(comment.createdAt, anchor.createdAt), gt(comment.id, anchor.id)),
        );

  const rows = await db
    .select({
      id: comment.id,
      body: comment.body,
      status: comment.status,
      createdAt: comment.createdAt,
      authorDisplayName: member.displayName,
    })
    .from(comment)
    .innerJoin(member, eq(member.id, comment.authorId))
    .where(
      and(
        eq(comment.submissionId, submissionId),
        inArray(comment.status, ['published', 'restored']),
        afterCursor,
      ),
    )
    .orderBy(asc(comment.createdAt), asc(comment.id))
    .limit(query.commentLimit + 1);

  const page = rows.slice(0, query.commentLimit);
  const last = page[page.length - 1];
  return {
    comments: page.map((row) => ({
      id: row.id,
      body: row.body,
      authorDisplayName: row.authorDisplayName,
      status: row.status,
      createdAt: row.createdAt,
    })),
    nextCursor:
      rows.length > query.commentLimit && last !== undefined
        ? encodeCursor(COMMENT_PREFIX, last.id)
        : null,
  };
}

/** Adds whole days to a `C-001` instant. */
function addDays(instant: string, days: number): string {
  return new Date(Date.parse(instant) + days * 24 * 60 * 60 * 1000)
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z');
}
