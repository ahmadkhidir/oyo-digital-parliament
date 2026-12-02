/**
 * Discourse persistence (`schema.md` Comment, Rule, ModerationAction, LegalReview; `C-019`, `C-020`,
 * `C-023`, `C-073`).
 *
 * The write half owns the comment row and the two things that may happen to it after publication: the
 * author's withdrawal and the advisory queue label. The read half assembles the internal `C-073`
 * boundary: the submission a comment hangs under, the comment rows themselves, the published rules and
 * the open removals the moderation log prints.
 *
 * The ports are returned as a bundle rather than one merged object because three of them name their
 * lookup `findById` over different aggregates; a single object could not answer the submission, the
 * comment and the rule reads without guessing which caller asked.
 *
 * Removal is a state change and never a delete (`C-020`, `C-073`). `markWithdrawn` is a conditional
 * update rather than a delete, so the text the moderation and legal records depend on survives the
 * author's withdrawal, and a second withdrawal on a row already withdrawn or removed answers `null`
 * instead of rewriting a state that is no longer the author's to change.
 *
 * The read paths this file serves are the ones the tables index: `comment_submission_idx` for a
 * submission's thread, `comment_routing_idx` for the advisory label, `moderation_action_queue_idx` for
 * the open removals, and `legal_review_comment_idx` for a comment's open case. Nothing here reads a
 * member row: a comment is named by its identifier, so no projection can widen to a real name, a
 * telephone number or a member number (`packages/db/AGENTS.md` Discipline).
 */
import { and, asc, desc, eq, gt, notInArray, sql, type SQL } from 'drizzle-orm';
import { legalReviewDateOf } from '@odp/domain';
import type {
  Comment,
  CommentLegalHold,
  CommentPage,
  CommentSubmissionView,
  DiscoursePorts,
  ModerationAction,
  Rule,
} from '@odp/domain';
import { executorOf, type Executor } from '../../client.ts';
import { comment } from '../../schema/comment.ts';
import { legalReview } from '../../schema/legal-review.ts';
import { moderationAction } from '../../schema/moderation-action.ts';
import { rule } from '../../schema/rule.ts';
import { submission } from '../../schema/submission.ts';

/** The identifier kind `C-001` assigns to a pagination cursor. */
const CURSOR_PREFIX = 'cur_';
const CURSOR_PATTERN = /^cur_[0-9A-Z]{4,26}$/;
/** The record prefix stripped from a comment cursor body. */
const COMMENT_PREFIX = 'cmt_';

/** The ports the discourse boundary reads, each answered by this adapter. */
export type DiscourseRepository = Pick<
  DiscoursePorts,
  'submissions' | 'comments' | 'rules' | 'moderationActions' | 'legalReviews'
>;

/** Maps a stored comment row to the domain type, keeping an absent label absent. */
function toComment(row: typeof comment.$inferSelect): Comment {
  return {
    id: row.id,
    submissionId: row.submissionId,
    authorId: row.authorId,
    body: row.body,
    status: row.status,
    ...(row.routingFlag === null ? {} : { routingFlag: row.routingFlag }),
    createdAt: row.createdAt,
  };
}

/** Maps a stored rule row to the domain type. */
function toRule(row: typeof rule.$inferSelect): Rule {
  return {
    id: row.id,
    code: row.code,
    title: row.title,
    text: row.text,
    active: row.active,
    createdAt: row.createdAt,
  };
}

/** Maps a stored moderation action to the domain type, omitting the fields that were never set. */
function toModerationAction(row: typeof moderationAction.$inferSelect): ModerationAction {
  return {
    id: row.id,
    commentId: row.commentId,
    moderatorId: row.moderatorId,
    action: row.action,
    ...(row.ruleId === null ? {} : { ruleId: row.ruleId }),
    reason: row.reason,
    reviewStatus: row.reviewStatus,
    ...(row.assignedReviewerId === null ? {} : { assignedReviewerId: row.assignedReviewerId }),
    ...(row.reviewerId === null ? {} : { reviewerId: row.reviewerId }),
    ...(row.reviewReason === null ? {} : { reviewReason: row.reviewReason }),
    ...(row.reviewedAt === null ? {} : { reviewedAt: row.reviewedAt }),
    occurredAt: row.occurredAt,
  };
}

/**
 * Maps a submission row to the comment view.
 *
 * `schema.md` gives `Submission` no thread-lock column, so the view reports the thread open. The
 * `C-019` refusal is implemented; the stored fact it would read is a reported specification gap, not a
 * guess this adapter makes from another field.
 */
function toCommentSubmissionView(
  row:
    | {
        readonly id: string;
        readonly reference: string;
        readonly status: CommentSubmissionView['status'];
        readonly wardId: string | null;
      }
    | undefined,
): CommentSubmissionView | null {
  if (row === undefined) return null;
  return {
    id: row.id,
    reference: row.reference,
    status: row.status,
    ...(row.wardId === null ? {} : { wardId: row.wardId }),
    discussionLocked: false,
  };
}

/** The identifier a cursor addresses, or `null` when the value is not this read's own. */
function decodeCursor(cursor: string | undefined): string | null {
  if (cursor === undefined || !CURSOR_PATTERN.test(cursor)) return null;
  const body = cursor.slice(CURSOR_PREFIX.length);
  return body === '' ? null : `${COMMENT_PREFIX}${body}`;
}

/** The cursor that addresses one row, carrying only the identifier body. */
function encodeCursor(id: string): string {
  const body = id.startsWith(COMMENT_PREFIX) ? id.slice(COMMENT_PREFIX.length) : id;
  return `${CURSOR_PREFIX}${body}`;
}

/**
 * Builds the discourse repository bundle bound to an executor.
 *
 * @param executor - The shared client, or the transaction a caller already holds.
 */
export function createDiscourseRepository(executor: Executor): DiscourseRepository {
  const db = executorOf(executor);

  return {
    submissions: {
      async findByReference(reference) {
        const rows = await db
          .select({
            id: submission.id,
            reference: submission.reference,
            status: submission.status,
            wardId: submission.wardId,
          })
          .from(submission)
          .where(eq(submission.reference, reference))
          .limit(1);
        return toCommentSubmissionView(rows[0]);
      },

      async findById(submissionId) {
        const rows = await db
          .select({
            id: submission.id,
            reference: submission.reference,
            status: submission.status,
            wardId: submission.wardId,
          })
          .from(submission)
          .where(eq(submission.id, submissionId))
          .limit(1);
        return toCommentSubmissionView(rows[0]);
      },
    },

    comments: {
      async create(input) {
        const inserted = await db
          .insert(comment)
          .values({
            id: input.id,
            submissionId: input.submissionId,
            authorId: input.authorId,
            body: input.body,
            status: input.status,
            routingFlag: input.routingFlag ?? null,
            createdAt: input.createdAt,
          })
          .returning();
        const row = inserted[0];
        if (row === undefined) throw new Error('the comment insert returned no row');
        return toComment(row);
      },

      async findById(commentId) {
        const rows = await db.select().from(comment).where(eq(comment.id, commentId)).limit(1);
        const row = rows[0];
        return row === undefined ? null : toComment(row);
      },

      async markWithdrawn(commentId) {
        // The conditional status is the rule, not a convenience: a withdrawn or removed row keeps the
        // state the record already holds (`C-020`).
        const updated = await db
          .update(comment)
          .set({ status: 'withdrawn' })
          .where(
            and(eq(comment.id, commentId), notInArray(comment.status, ['withdrawn', 'removed'])),
          )
          .returning();
        const row = updated[0];
        return row === undefined ? null : toComment(row);
      },

      async listForSubmission(input): Promise<CommentPage> {
        const conditions: SQL[] = [eq(comment.submissionId, input.submissionId)];

        const cursorId = decodeCursor(input.cursor);
        if (cursorId !== null) {
          const anchors = await db
            .select({ createdAt: comment.createdAt, id: comment.id })
            .from(comment)
            .where(and(eq(comment.id, cursorId), eq(comment.submissionId, input.submissionId)))
            .limit(1);
          const anchor = anchors[0];
          if (anchor !== undefined) {
            conditions.push(
              sql`(${comment.createdAt}, ${comment.id}) < (${anchor.createdAt}::timestamptz, ${anchor.id})`,
            );
          }
        }

        const rows = await db
          .select()
          .from(comment)
          .where(and(...conditions))
          .orderBy(desc(comment.createdAt), desc(comment.id))
          .limit(input.limit + 1);

        const page = rows.slice(0, input.limit);
        const last = page[page.length - 1];
        const hasMore = rows.length > input.limit;

        return {
          comments: page.map(toComment),
          nextCursor: hasMore && last !== undefined ? encodeCursor(last.id) : null,
        };
      },

      async countLaterComments(input) {
        // A flat discussion: the later comments under the same submission are the replies the withdrawn
        // note sits above (`C-020`, `FEAT-006`).
        const rows = await db
          .select({ later: sql<number>`count(*)` })
          .from(comment)
          .where(
            and(
              eq(comment.submissionId, input.submissionId),
              gt(comment.createdAt, input.createdAt),
            ),
          );
        return Number(rows[0]?.later ?? 0);
      },

      async attachRoutingFlag(input) {
        // The advisory label never moves the status on its own (`C-019`, `C-081`).
        const updated = await db
          .update(comment)
          .set({ routingFlag: input.routingFlag })
          .where(eq(comment.id, input.commentId))
          .returning();
        const row = updated[0];
        return row === undefined ? null : toComment(row);
      },
    },

    rules: {
      async list() {
        // Every rule, active and retired: a retired rule stays readable in a past removal (`C-050`).
        const rows = await db.select().from(rule).orderBy(asc(rule.createdAt), asc(rule.id));
        return rows.map(toRule);
      },

      async findById(ruleId) {
        const rows = await db.select().from(rule).where(eq(rule.id, ruleId)).limit(1);
        const row = rows[0];
        return row === undefined ? null : toRule(row);
      },
    },

    moderationActions: {
      async listOpen() {
        // Every removal whose review is still open, oldest first, for the five-day window (`FEAT-011`).
        const rows = await db
          .select()
          .from(moderationAction)
          .where(eq(moderationAction.reviewStatus, 'open'))
          .orderBy(asc(moderationAction.occurredAt), asc(moderationAction.id));
        return rows.map(toModerationAction);
      },
    },

    legalReviews: {
      async findOpenForComment(commentId) {
        const rows = await db
          .select({
            id: legalReview.id,
            requestedAt: legalReview.requestedAt,
            reviewAt: legalReview.reviewAt,
          })
          .from(legalReview)
          .where(and(eq(legalReview.commentId, commentId), eq(legalReview.status, 'open')))
          .orderBy(desc(legalReview.requestedAt), desc(legalReview.id))
          .limit(1);
        const row = rows[0];
        if (row === undefined) return null;
        return {
          reviewId: row.id,
          // The date the reviewer recorded, or `schema.md`'s thirty days after the case was raised
          // while the column is null (`#226`).
          reviewAt: row.reviewAt ?? legalReviewDateOf(row.requestedAt),
        } satisfies CommentLegalHold;
      },

      async openForCommentDeclaration(input) {
        await db.insert(legalReview).values({
          id: input.reviewId,
          submissionId: null,
          commentId: input.commentId,
          requestedById: input.requestedById,
          reason: input.reason,
          status: 'open',
          reviewerId: null,
          outcomeReason: null,
          publicNote: null,
          requestedAt: input.requestedAt,
          decidedAt: null,
        });
        return input.reviewId;
      },
    },
  };
}
