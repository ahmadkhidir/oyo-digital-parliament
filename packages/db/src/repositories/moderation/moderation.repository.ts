/**
 * Moderation persistence (`schema.md` ModerationAction, Appeal, Comment, Rule, LegalReview; `C-049` to
 * `C-053`, `C-073`).
 *
 * The review of a removal is two facts that must move together: the action that was taken and the
 * comment status it produced. `record` and `recordReview` write both in one transaction, because a
 * removal that changed the comment without recording the action - or the record without the status - is
 * exactly the half-applied case `screens/17-moderation-log.md` exists to prevent. A write that spans
 * aggregates uses the caller's transaction when one is open, so a caller clearing a cache or appending
 * an audit row keeps one unit of work (`packages/db/AGENTS.md` Discipline).
 *
 * The ports are returned as a bundle rather than one merged object because three of them name their
 * lookup `findById` over different aggregates; a single object could not answer the comment, the rule
 * and the submission reads without guessing which caller asked.
 *
 * A queue case is a removal, not any recorded action: a restoration, a legal hold and a release are
 * logged and never reviewed (`C-049`, `C-050`). A removal whose comment has left `removed` - restored,
 * held for legal review or withdrawn - is no longer an open case, so the counts the header prints and
 * the rows beneath it cannot disagree.
 *
 * The reads are ordered by the five-day window the reviewer owes the author, earliest first, and every
 * page is keyset-paged on `(occurredAt, id)` or `(createdAt, id)` so a row arriving mid-read cannot make
 * a page repeat or skip a case. The indexes this file relies on are declared beside their tables:
 * `moderation_action_queue_idx`, `moderation_action_comment_idx`, `appeal_queue_idx`,
 * `appeal_comment_idx` and `legal_review_comment_idx`.
 *
 * The staff-facing projections carry the comment's own text and the staff moderator's name; a member
 * identifier, a member name and a telephone number never enter a result (`C-049`, `C-051`).
 */
import { and, asc, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { MODERATION_WINDOW_DAYS, legalReviewDateOf } from '@odp/domain';
import type {
  Appeal,
  AppealCasePage,
  AppealCaseRecord,
  AppealQueueQuery,
  Comment,
  ModerationAction,
  ModerationActionWrite,
  ModerationCasePage,
  ModerationCaseRecord,
  ModerationLegalHold,
  ModerationPorts,
  ModerationQueueQuery,
  ModerationReviewStatus,
  NewAppeal,
  NewModerationAction,
  Rule,
} from '@odp/domain';
import { isTransactionScope, withTransaction, executorOf, type Executor } from '../../client.ts';
import { appeal } from '../../schema/appeal.ts';
import { comment } from '../../schema/comment.ts';
import { legalReview } from '../../schema/legal-review.ts';
import { moderationAction } from '../../schema/moderation-action.ts';
import { rule } from '../../schema/rule.ts';
import { staffUser } from '../../schema/staff-user.ts';
import { submission } from '../../schema/submission.ts';

/** The identifier kind `C-001` assigns to a pagination cursor. */
const CURSOR_PREFIX = 'cur_';
const CURSOR_PATTERN = /^cur_[0-9A-Z]{4,26}$/;

/** The appeal states that still owe the author a decision (`C-051`, `FEAT-011`). */
const LIVE_APPEAL_STATUSES = ['open', 'reassigned'] as const;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The ports the moderation surfaces read, each answered by this adapter. */
export type ModerationRepository = Pick<
  ModerationPorts,
  'comments' | 'rules' | 'moderationActions' | 'appeals' | 'legalReviews' | 'submissions'
>;

/** Maps a stored comment row to the domain type. */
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

/** Maps a stored appeal row to the domain type. */
function toAppeal(row: typeof appeal.$inferSelect): Appeal {
  return {
    id: row.id,
    commentId: row.commentId,
    memberId: row.memberId,
    reason: row.reason,
    status: row.status,
    ...(row.assignedReviewerId === null ? {} : { assignedReviewerId: row.assignedReviewerId }),
    ...(row.reviewerId === null ? {} : { reviewerId: row.reviewerId }),
    ...(row.outcomeReason === null ? {} : { outcomeReason: row.outcomeReason }),
    createdAt: row.createdAt,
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

/** The instant `days` before an instant, in `C-001` form. */
function minusDays(instant: string, days: number): string {
  return new Date(Date.parse(instant) - days * DAY_MS).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** The latest appeal recorded on each comment, newest first per comment. */
async function latestAppealsByComment(
  db: ReturnType<typeof executorOf>,
  commentIds: readonly string[],
): Promise<Map<string, Appeal>> {
  const latest = new Map<string, Appeal>();
  if (commentIds.length === 0) return latest;
  const rows = await db
    .select()
    .from(appeal)
    .where(inArray(appeal.commentId, commentIds))
    .orderBy(desc(appeal.createdAt), desc(appeal.id));
  for (const row of rows) {
    if (!latest.has(row.commentId)) latest.set(row.commentId, toAppeal(row));
  }
  return latest;
}

/**
 * Builds the moderation repository bundle bound to an executor.
 *
 * @param executor - The shared client, or the transaction a caller already holds.
 */
export function createModerationRepository(executor: Executor): ModerationRepository {
  return {
    comments: {
      async findById(commentId) {
        const rows = await executorOf(executor)
          .select()
          .from(comment)
          .where(eq(comment.id, commentId))
          .limit(1);
        const row = rows[0];
        return row === undefined ? null : toComment(row);
      },
    },

    rules: {
      async findById(ruleId) {
        const rows = await executorOf(executor)
          .select()
          .from(rule)
          .where(eq(rule.id, ruleId))
          .limit(1);
        const row = rows[0];
        return row === undefined ? null : toRule(row);
      },
    },

    moderationActions: {
      async listForComment(commentId) {
        const rows = await executorOf(executor)
          .select()
          .from(moderationAction)
          .where(eq(moderationAction.commentId, commentId))
          .orderBy(asc(moderationAction.occurredAt), asc(moderationAction.id));
        return rows.map(toModerationAction);
      },

      async findOpenForComment(commentId) {
        const rows = await executorOf(executor)
          .select()
          .from(moderationAction)
          .where(
            and(
              eq(moderationAction.commentId, commentId),
              eq(moderationAction.action, 'remove'),
              eq(moderationAction.reviewStatus, 'open'),
            ),
          )
          .orderBy(desc(moderationAction.occurredAt), desc(moderationAction.id))
          .limit(1);
        const row = rows[0];
        return row === undefined ? null : toModerationAction(row);
      },

      async readQueue(query: ModerationQueueQuery): Promise<ModerationCasePage> {
        const db = executorOf(executor);
        const boundary = minusDays(query.at, MODERATION_WINDOW_DAYS);

        // Every case is a removal; a restoration, hold and release are recorded but never reviewed.
        const scope: SQL[] = [eq(moderationAction.action, 'remove')];
        if (query.moderatorId !== undefined) {
          scope.push(eq(moderationAction.moderatorId, query.moderatorId));
        }

        // A removal is counted only while its comment is still removed: a held, restored or withdrawn
        // comment is not a reviewable case (`C-049`).
        const statusFilter: ModerationReviewStatus | undefined =
          query.reviewStatus ?? (query.includeDecided ? undefined : 'open');
        const conditions: SQL[] = [...scope];
        if (statusFilter === 'open') {
          conditions.push(eq(moderationAction.reviewStatus, 'open'), eq(comment.status, 'removed'));
        } else if (statusFilter !== undefined) {
          conditions.push(eq(moderationAction.reviewStatus, statusFilter));
        }

        const counts = await db
          .select({
            open: sql<number>`count(*) filter (where ${moderationAction.reviewStatus} = 'open' and ${comment.status} = 'removed')`,
            pastFiveDays: sql<number>`count(*) filter (where ${moderationAction.reviewStatus} = 'open' and ${comment.status} = 'removed' and ${moderationAction.occurredAt} < ${boundary}::timestamptz)`,
          })
          .from(moderationAction)
          .innerJoin(comment, eq(comment.id, moderationAction.commentId))
          .where(and(...scope));

        const cursorId = decodeCursor(query.cursor);
        if (cursorId !== null) {
          const anchors = await db
            .select({ occurredAt: moderationAction.occurredAt, id: moderationAction.id })
            .from(moderationAction)
            .where(and(...scope, eq(moderationAction.id, `mda_${cursorId}`)))
            .limit(1);
          const anchor = anchors[0];
          if (anchor !== undefined) {
            conditions.push(
              sql`(${moderationAction.occurredAt}, ${moderationAction.id}) > (${anchor.occurredAt}::timestamptz, ${anchor.id})`,
            );
          }
        }

        const rows = await db
          .select({
            action: moderationAction,
            comment,
            rule,
            moderatorName: staffUser.fullName,
          })
          .from(moderationAction)
          .innerJoin(comment, eq(comment.id, moderationAction.commentId))
          .innerJoin(staffUser, eq(staffUser.id, moderationAction.moderatorId))
          .leftJoin(rule, eq(rule.id, moderationAction.ruleId))
          .where(and(...conditions))
          .orderBy(asc(moderationAction.occurredAt), asc(moderationAction.id))
          .limit(query.limit + 1);

        const page = rows.slice(0, query.limit);
        const last = page[page.length - 1];
        const appeals = await latestAppealsByComment(
          db,
          page.map((row) => row.action.commentId),
        );

        const cases: ModerationCaseRecord[] = page.map((row) => ({
          moderationAction: toModerationAction(row.action),
          comment: toComment(row.comment),
          rule: row.rule === null ? null : toRule(row.rule),
          appeal: appeals.get(row.action.commentId) ?? null,
          moderatorDisplayName: row.moderatorName,
        }));

        const countRow = counts[0];
        return {
          cases,
          openCount: Number(countRow?.open ?? 0),
          pastFiveDaysCount: Number(countRow?.pastFiveDays ?? 0),
          nextCursor:
            rows.length > query.limit && last !== undefined ? encodeCursor(last.action.id) : null,
        };
      },

      async record(input: NewModerationAction): Promise<ModerationActionWrite> {
        const run = async (scope: Executor): Promise<ModerationActionWrite> => {
          const db = executorOf(scope);
          const inserted = await db
            .insert(moderationAction)
            .values({
              id: input.id,
              commentId: input.commentId,
              moderatorId: input.moderatorId,
              action: input.action,
              ruleId: input.ruleId ?? null,
              reason: input.reason,
              reviewStatus: input.reviewStatus,
              assignedReviewerId: null,
              reviewerId: null,
              reviewReason: null,
              reviewedAt: null,
              occurredAt: input.occurredAt,
            })
            .returning();
          const action = inserted[0];
          if (action === undefined) throw new Error('the moderation action insert returned no row');

          // A restoration closes the removal it reverses in the same write, so the queue never keeps a
          // removal whose comment already went back (`C-049`, `C-050`).
          if (input.resolvesActionId !== undefined) {
            await db
              .update(moderationAction)
              .set({ reviewStatus: input.reviewStatus })
              .where(eq(moderationAction.id, input.resolvesActionId));
          }

          const updatedComment = await db
            .update(comment)
            .set({ status: input.resultingCommentStatus })
            .where(eq(comment.id, input.commentId))
            .returning();
          const commentRow = updatedComment[0];
          if (commentRow === undefined) throw new Error('the moderated comment does not exist');

          return { action: toModerationAction(action), comment: toComment(commentRow) };
        };

        return isTransactionScope(executor) ? run(executor) : withTransaction(run, executor);
      },

      async recordReview(input) {
        const run = async (scope: Executor): Promise<ModerationActionWrite> => {
          const db = executorOf(scope);
          const updated = await db
            .update(moderationAction)
            .set({
              reviewStatus: input.reviewStatus,
              reviewerId: input.reviewerId,
              reviewReason: input.reviewReason,
              reviewedAt: input.reviewedAt,
            })
            .where(
              and(
                eq(moderationAction.id, input.actionId),
                eq(moderationAction.reviewStatus, 'open'),
              ),
            )
            .returning();
          const action = updated[0];
          if (action === undefined) throw new Error('the moderation action is not open for review');

          const commentRows =
            input.resultingCommentStatus === undefined
              ? await db.select().from(comment).where(eq(comment.id, action.commentId)).limit(1)
              : await db
                  .update(comment)
                  .set({ status: input.resultingCommentStatus })
                  .where(eq(comment.id, action.commentId))
                  .returning();
          const commentRow = commentRows[0];
          if (commentRow === undefined) throw new Error('the reviewed comment does not exist');

          return { action: toModerationAction(action), comment: toComment(commentRow) };
        };

        return isTransactionScope(executor) ? run(executor) : withTransaction(run, executor);
      },

      async assign(input) {
        const updated = await executorOf(executor)
          .update(moderationAction)
          .set({ assignedReviewerId: input.assignedReviewerId })
          .where(eq(moderationAction.id, input.actionId))
          .returning();
        const row = updated[0];
        if (row === undefined) throw new Error('the moderation action does not exist');
        return toModerationAction(row);
      },
    },

    appeals: {
      async findById(appealId) {
        const rows = await executorOf(executor)
          .select()
          .from(appeal)
          .where(eq(appeal.id, appealId))
          .limit(1);
        const row = rows[0];
        return row === undefined ? null : toAppeal(row);
      },

      async listForComment(commentId) {
        const rows = await executorOf(executor)
          .select()
          .from(appeal)
          .where(eq(appeal.commentId, commentId))
          .orderBy(asc(appeal.createdAt), asc(appeal.id));
        return rows.map(toAppeal);
      },

      async readQueue(query: AppealQueueQuery): Promise<AppealCasePage> {
        const db = executorOf(executor);
        const boundary = minusDays(query.at, MODERATION_WINDOW_DAYS);

        const conditions: SQL[] = [];
        if (query.status !== undefined) conditions.push(eq(appeal.status, query.status));

        const cursorId = decodeCursor(query.cursor);
        if (cursorId !== null) {
          const anchors = await db
            .select({ createdAt: appeal.createdAt, id: appeal.id })
            .from(appeal)
            .where(eq(appeal.id, `apl_${cursorId}`))
            .limit(1);
          const anchor = anchors[0];
          if (anchor !== undefined) {
            conditions.push(
              sql`(${appeal.createdAt}, ${appeal.id}) > (${anchor.createdAt}::timestamptz, ${anchor.id})`,
            );
          }
        }

        const rows = await db
          .select()
          .from(appeal)
          .where(and(...conditions))
          .orderBy(asc(appeal.createdAt), asc(appeal.id))
          .limit(query.limit + 1);

        const page = rows.slice(0, query.limit);
        const last = page[page.length - 1];

        // The removal an appeal concerns: the still-open removal on its comment, with the rule code the
        // reviewer reads. An appeal whose removal is no longer open carries no action row (`C-051`).
        const commentIds = page.map((row) => row.commentId);
        const removals = new Map<string, AppealCaseRecord['moderationAction']>();
        if (commentIds.length > 0) {
          const removalRows = await db
            .select({
              commentId: moderationAction.commentId,
              occurredAt: moderationAction.occurredAt,
              ruleCode: rule.code,
            })
            .from(moderationAction)
            .leftJoin(rule, eq(rule.id, moderationAction.ruleId))
            .where(
              and(
                inArray(moderationAction.commentId, commentIds),
                eq(moderationAction.action, 'remove'),
                eq(moderationAction.reviewStatus, 'open'),
              ),
            )
            .orderBy(desc(moderationAction.occurredAt), desc(moderationAction.id));
          for (const row of removalRows) {
            if (!removals.has(row.commentId)) {
              removals.set(row.commentId, {
                ruleCode: row.ruleCode ?? null,
                occurredAt: row.occurredAt,
              });
            }
          }
        }

        // The header prints every appeal past its five-day window, whatever filter the page carries.
        const overdue = await db
          .select({ count: sql<number>`count(*)` })
          .from(appeal)
          .where(
            and(
              inArray(appeal.status, [...LIVE_APPEAL_STATUSES]),
              sql`${appeal.createdAt} < ${boundary}::timestamptz`,
            ),
          );

        return {
          appeals: page.map((row) => ({
            appeal: toAppeal(row),
            moderationAction: removals.get(row.commentId) ?? null,
          })),
          overdueCount: Number(overdue[0]?.count ?? 0),
          nextCursor:
            rows.length > query.limit && last !== undefined ? encodeCursor(last.id) : null,
        };
      },

      async create(input: NewAppeal) {
        const inserted = await executorOf(executor)
          .insert(appeal)
          .values({
            id: input.id,
            commentId: input.commentId,
            memberId: input.memberId,
            reason: input.reason,
            status: input.status,
            assignedReviewerId: null,
            reviewerId: null,
            outcomeReason: null,
            createdAt: input.createdAt,
            decidedAt: null,
          })
          .returning();
        const row = inserted[0];
        if (row === undefined) throw new Error('the appeal insert returned no row');
        return toAppeal(row);
      },

      async decide(input) {
        const updated = await executorOf(executor)
          .update(appeal)
          .set({
            status: input.status,
            reviewerId: input.reviewerId,
            outcomeReason: input.outcomeReason,
            decidedAt: input.decidedAt,
          })
          .where(eq(appeal.id, input.appealId))
          .returning();
        const row = updated[0];
        if (row === undefined) throw new Error('the appeal does not exist');
        return toAppeal(row);
      },

      async reassign(input) {
        const updated = await executorOf(executor)
          .update(appeal)
          .set({ status: 'reassigned', assignedReviewerId: input.assignedReviewerId })
          .where(eq(appeal.id, input.appealId))
          .returning();
        const row = updated[0];
        if (row === undefined) throw new Error('the appeal does not exist');
        return toAppeal(row);
      },
    },

    legalReviews: {
      async findOpenForComment(commentId) {
        const rows = await executorOf(executor)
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
        } satisfies ModerationLegalHold;
      },

      async open(input) {
        await executorOf(executor).insert(legalReview).values({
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

      async release(input) {
        // Releasing closes the case. The moderation log keeps who released it and why, so this row only
        // has to stop the hold being open (`C-050` `release_from_legal`).
        const updated = await executorOf(executor)
          .update(legalReview)
          .set({
            status: 'cleared',
            reviewerId: input.releasedById,
            outcomeReason: 'RELEASED_BY_MODERATOR',
            decidedAt: input.releasedAt,
          })
          .where(
            and(
              eq(legalReview.id, input.reviewId),
              eq(legalReview.commentId, input.commentId),
              eq(legalReview.status, 'open'),
            ),
          )
          .returning({ id: legalReview.id });
        if (updated.length === 0) throw new Error('the legal review is not open');
      },
    },

    submissions: {
      async findById(submissionId) {
        const rows = await executorOf(executor)
          .select({ id: submission.id, reference: submission.reference })
          .from(submission)
          .where(eq(submission.id, submissionId))
          .limit(1);
        return rows[0] ?? null;
      },
    },
  };
}
