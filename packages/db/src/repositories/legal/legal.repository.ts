/**
 * Legal review persistence (`schema.md` LegalReview, Submission, Comment; `C-022`, `C-053`, `C-054`,
 * `C-073`).
 *
 * The queue read joins the held item so a reviewer opens a case with the text it concerns, the reason
 * it was raised and the name the requester is shown by, oldest first. `decide` writes the review row
 * and the item status it produces in one transaction, because a takedown that moved the item without
 * recording the decision - or the reverse - is exactly the state `FEAT-014` exists to prevent.
 *
 * The ports are returned as a bundle because the review, the submission and the comment each name their
 * lookup `findById`; one object could not answer all three without guessing which caller asked.
 *
 * A decision is a state change and never a delete: a withheld submission stays in the ledger with its
 * public note, and a taken-down comment stays in the moderation log and its author's view (`C-054`).
 * Restoring a withheld or taken-down item is a `cleared` decision written over the adverse outcome, so
 * the earlier row stays readable in the audit trail rather than being replaced by a second insert.
 *
 * `LegalReview.reviewAt` is stored in `review_at` (`#226`). `schema.md` still sets it thirty days after
 * the case is raised unless a reviewer brings it forward, so a read derives that date only while the
 * column is null: a date the reviewer recorded is a promise the queue and the legal-hold reads must
 * report, not overwrite with the default.
 *
 * The read path this file serves is `legal_review_queue_idx`; `legal_review_submission_idx` and
 * `legal_review_comment_idx` serve the open-case lookup.
 */
import { and, asc, desc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { legalReviewDateOf } from '@odp/domain';
import type {
  LegalCaseRecord,
  LegalCommentItem,
  LegalCommentPort,
  LegalDecisionWrite,
  LegalDecisionWriteInput,
  LegalQueuePage,
  LegalQueueQuery,
  LegalReview,
  LegalReviewPort,
  LegalSubmissionItem,
  LegalSubmissionPort,
  NewLegalReview,
} from '@odp/domain';
import { isTransactionScope, withTransaction, executorOf, type Executor } from '../../client.ts';
import { comment } from '../../schema/comment.ts';
import { legalReview } from '../../schema/legal-review.ts';
import { member } from '../../schema/member.ts';
import { staffUser } from '../../schema/staff-user.ts';
import { submission } from '../../schema/submission.ts';

/** The identifier kind `C-001` assigns to a pagination cursor. */
const CURSOR_PREFIX = 'cur_';
const CURSOR_PATTERN = /^cur_[0-9A-Z]{4,26}$/;

/**
 * The legal review bundle.
 *
 * `legalReviews` is the full port, `setReviewAt` included: `review_at` now has a column, so recording
 * a brought-forward date is a write rather than a success that drops the reviewer's change (`#226`).
 */
export interface LegalReviewRepository {
  readonly legalReviews: LegalReviewPort;
  readonly submissions: LegalSubmissionPort;
  readonly comments: LegalCommentPort;
}

/**
 * Maps a stored review row to the domain type, deriving the review date only while no column holds
 * one.
 */
function toLegalReview(row: typeof legalReview.$inferSelect): LegalReview {
  return {
    id: row.id,
    ...(row.submissionId === null ? {} : { submissionId: row.submissionId }),
    ...(row.commentId === null ? {} : { commentId: row.commentId }),
    requestedById: row.requestedById,
    reason: row.reason,
    status: row.status,
    ...(row.reviewerId === null ? {} : { reviewerId: row.reviewerId }),
    ...(row.outcomeReason === null ? {} : { outcomeReason: row.outcomeReason }),
    ...(row.publicNote === null ? {} : { publicNote: row.publicNote }),
    requestedAt: row.requestedAt,
    reviewAt: row.reviewAt ?? legalReviewDateOf(row.requestedAt),
    ...(row.decidedAt === null ? {} : { decidedAt: row.decidedAt }),
  };
}

/** The identifier a cursor addresses, or `null` when the value is not one of this read's own. */
function decodeCursor(cursor: string | undefined): string | null {
  if (cursor === undefined || !CURSOR_PATTERN.test(cursor)) return null;
  const body = cursor.slice(CURSOR_PREFIX.length);
  return body === '' ? null : body;
}

/** The cursor that addresses one row, carrying only the identifier body. */
function encodeCursor(id: string): string {
  return `${CURSOR_PREFIX}${id.slice(4)}`;
}

/**
 * The name a requester is shown by.
 *
 * A member is named by the display name the public record already publishes, never by a real name or a
 * member identifier. A staff requester is named by their staff name, the same fact `C-049` publishes for
 * a moderator. A requester that resolves to neither is described by its kind rather than by the raw
 * identifier.
 */
function displayNameOf(
  requestedById: string,
  row: {
    readonly memberDisplayName: string | null;
    readonly staffName: string | null;
  },
): string {
  if (row.memberDisplayName !== null) return row.memberDisplayName;
  if (row.staffName !== null) return row.staffName;
  return requestedById.startsWith('stf_') ? 'A staff member' : 'A resident';
}

/**
 * Builds the legal review repository bundle bound to an executor.
 *
 * @param executor - The shared client, or the transaction a caller already holds.
 */
export function createLegalReviewRepository(executor: Executor): LegalReviewRepository {
  return {
    legalReviews: {
      async findById(reviewId) {
        const rows = await executorOf(executor)
          .select()
          .from(legalReview)
          .where(eq(legalReview.id, reviewId))
          .limit(1);
        const row = rows[0];
        return row === undefined ? null : toLegalReview(row);
      },

      async findOpenForItem(input) {
        // A case is about exactly one item, so the lookup names the item the caller holds and never
        // widens to the other (`legal_review_single_target`).
        const scope: SQL[] = [];
        if (input.submissionId !== undefined) {
          scope.push(eq(legalReview.submissionId, input.submissionId));
        }
        if (input.commentId !== undefined) {
          scope.push(eq(legalReview.commentId, input.commentId));
        }
        if (scope.length === 0) return null;

        const rows = await executorOf(executor)
          .select()
          .from(legalReview)
          .where(and(eq(legalReview.status, 'open'), or(...scope)))
          .orderBy(desc(legalReview.requestedAt), desc(legalReview.id))
          .limit(1);
        const row = rows[0];
        return row === undefined ? null : toLegalReview(row);
      },

      async create(input: NewLegalReview) {
        const inserted = await executorOf(executor)
          .insert(legalReview)
          .values({
            id: input.id,
            submissionId: input.submissionId ?? null,
            commentId: input.commentId ?? null,
            requestedById: input.requestedById,
            reason: input.reason,
            status: input.status,
            reviewerId: null,
            outcomeReason: null,
            publicNote: input.publicNote ?? null,
            requestedAt: input.requestedAt,
            reviewAt: input.reviewAt,
            decidedAt: null,
          })
          .returning();
        const row = inserted[0];
        if (row === undefined) throw new Error('the legal review insert returned no row');
        return toLegalReview(row);
      },

      async readQueue(query: LegalQueueQuery): Promise<LegalQueuePage> {
        const db = executorOf(executor);
        const statusFilter = query.status ?? 'open';

        const conditions: SQL[] = [eq(legalReview.status, statusFilter)];
        const cursorId = decodeCursor(query.cursor);
        if (cursorId !== null) {
          const anchors = await db
            .select({ requestedAt: legalReview.requestedAt, id: legalReview.id })
            .from(legalReview)
            .where(eq(legalReview.id, `lrv_${cursorId}`))
            .limit(1);
          const anchor = anchors[0];
          if (anchor !== undefined) {
            conditions.push(
              sql`(${legalReview.requestedAt}, ${legalReview.id}) > (${anchor.requestedAt}::timestamptz, ${anchor.id})`,
            );
          }
        }

        const rows = await db
          .select({
            review: legalReview,
            submissionBody: submission.body,
            commentBody: comment.body,
            memberDisplayName: member.displayName,
            staffName: staffUser.fullName,
          })
          .from(legalReview)
          .leftJoin(submission, eq(submission.id, legalReview.submissionId))
          .leftJoin(comment, eq(comment.id, legalReview.commentId))
          .leftJoin(member, eq(member.id, legalReview.requestedById))
          .leftJoin(staffUser, eq(staffUser.id, legalReview.requestedById))
          .where(and(...conditions))
          .orderBy(asc(legalReview.requestedAt), asc(legalReview.id))
          .limit(query.limit + 1);

        const page = rows.slice(0, query.limit);
        const last = page[page.length - 1];

        // The header prints every case still awaiting a decision, whatever status the page filters on.
        const open = await db
          .select({ count: sql<number>`count(*)` })
          .from(legalReview)
          .where(eq(legalReview.status, 'open'));

        const cases: LegalCaseRecord[] = page.map((row) => ({
          review: toLegalReview(row.review),
          // The item exactly as written: the comment when the case concerns one, else the submission.
          heldText: row.commentBody ?? row.submissionBody ?? '',
          requestedByDisplayName: displayNameOf(row.review.requestedById, row),
        }));

        return {
          cases,
          openCount: Number(open[0]?.count ?? 0),
          nextCursor:
            rows.length > query.limit && last !== undefined ? encodeCursor(last.review.id) : null,
        };
      },

      async decide(input: LegalDecisionWriteInput): Promise<LegalDecisionWrite> {
        const run = async (scope: Executor): Promise<LegalDecisionWrite> => {
          const db = executorOf(scope);
          // Restoring a withheld or taken-down item is the one decision a decided case accepts.
          const acceptable =
            input.status === 'cleared'
              ? or(
                  eq(legalReview.status, 'open'),
                  inArray(legalReview.status, ['withheld', 'takedown']),
                )
              : eq(legalReview.status, 'open');
          const updated = await db
            .update(legalReview)
            .set({
              status: input.status,
              reviewerId: input.reviewerId,
              outcomeReason: input.outcomeReason,
              publicNote: input.publicNote,
              decidedAt: input.decidedAt,
            })
            .where(and(eq(legalReview.id, input.reviewId), acceptable))
            .returning();
          const reviewRow = updated[0];
          if (reviewRow === undefined) throw new Error('the legal review is not open');

          const review = toLegalReview(reviewRow);

          let decidedSubmission: LegalSubmissionItem | null = null;
          if (input.submissionStatus !== undefined && review.submissionId !== undefined) {
            const rows = await db
              .update(submission)
              .set({ status: input.submissionStatus })
              .where(eq(submission.id, review.submissionId))
              .returning({
                id: submission.id,
                reference: submission.reference,
                authorId: submission.authorId,
                body: submission.body,
                status: submission.status,
              });
            decidedSubmission = rows[0] ?? null;
          }

          let decidedComment: LegalCommentItem | null = null;
          if (input.commentStatus !== undefined && review.commentId !== undefined) {
            const rows = await db
              .update(comment)
              .set({ status: input.commentStatus })
              .where(eq(comment.id, review.commentId))
              .returning({
                id: comment.id,
                submissionId: comment.submissionId,
                authorId: comment.authorId,
                body: comment.body,
                status: comment.status,
              });
            decidedComment = rows[0] ?? null;
          }

          return { review, submission: decidedSubmission, comment: decidedComment };
        };

        return isTransactionScope(executor) ? run(executor) : withTransaction(run, executor);
      },

      async setReviewAt(input) {
        // Only an open case has a next review date. The domain refuses a decided case before it gets
        // here; the conditional write keeps a racing decision from gaining one behind its back.
        const updated = await executorOf(executor)
          .update(legalReview)
          .set({ reviewAt: input.reviewAt })
          .where(and(eq(legalReview.id, input.reviewId), eq(legalReview.status, 'open')))
          .returning();
        const row = updated[0];
        if (row === undefined) throw new Error('the legal review is not open');
        return toLegalReview(row);
      },
    },

    submissions: {
      async findById(submissionId) {
        const rows = await executorOf(executor)
          .select({
            id: submission.id,
            reference: submission.reference,
            authorId: submission.authorId,
            body: submission.body,
            status: submission.status,
          })
          .from(submission)
          .where(eq(submission.id, submissionId))
          .limit(1);
        const row = rows[0];
        return row === undefined ? null : row;
      },
    },

    comments: {
      async findById(commentId) {
        const rows = await executorOf(executor)
          .select({
            id: comment.id,
            submissionId: comment.submissionId,
            authorId: comment.authorId,
            body: comment.body,
            status: comment.status,
          })
          .from(comment)
          .where(eq(comment.id, commentId))
          .limit(1);
        const row = rows[0];
        return row === undefined ? null : row;
      },
    },
  };
}
