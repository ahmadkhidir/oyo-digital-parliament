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
 * The revision carries three facts beyond the original decision shape. `reason_category` is the
 * category the reviewer publishes. `reported_attachment_ids` is the `C-022` contract field naming the
 * media a report concerns, identifier by identifier. `media_deleted_at` records a legal-duty removal:
 * the attachment rows are marked in the same transaction and stay behind, and the submission, its
 * public note and the ledger marker are untouched. `media.listForSubmission` is the panel's read, and
 * its projection stops at the five facts the panel needs - identifier, kind, description presence,
 * scan state and the deletion marker - so no object key, filename, checksum or byte count leaves the
 * repository.
 *
 * `LegalReview.reviewAt` is stored in `review_at` (`#226`). `schema.md` still sets it thirty days after
 * the case is raised unless a reviewer brings it forward, so a read derives that date only while the
 * column is null: a date the reviewer recorded is a promise the queue and the legal-hold reads must
 * report, not overwrite with the default.
 *
 * The read path this file serves is `legal_review_queue_idx`; `legal_review_submission_idx` and
 * `legal_review_comment_idx` serve the open-case lookup.
 */
import { and, asc, desc, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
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
import {
  isTransactionScope,
  withTransaction,
  executorOf,
  type Database,
  type Executor,
} from '../../client.ts';
import { attachment } from '../../schema/attachment.ts';
import { comment } from '../../schema/comment.ts';
import { legalReview } from '../../schema/legal-review.ts';
import { member } from '../../schema/member.ts';
import { staffUser } from '../../schema/staff-user.ts';
import { submission } from '../../schema/submission.ts';

/** The identifier kind `C-001` assigns to a pagination cursor. */
const CURSOR_PREFIX = 'cur_';
const CURSOR_PATTERN = /^cur_[0-9A-Z]{4,26}$/;

/** The category a legal decision publishes (`schema.md` LegalReview, `C-054`). */
export type LegalReasonCategory =
  | 'named_allegation'
  | 'content_standards'
  | 'illegal_content'
  | 'other';

/** The attachment kind the media summary reports (`schema.md` Attachment, `C-094`). */
export type LegalMediaKind = 'image' | 'video';

/** The machine safety scan result the media summary reports (`schema.md` Attachment, `C-094`). */
export type LegalMediaScanState = 'pending' | 'clean' | 'held';

/**
 * The review as the repository returns it, carrying the revision's fields.
 *
 * `reasonCategory`, `mediaDeletedAt` and `reportedAttachmentIds` are the `C-054` and `C-022` fields
 * added after the original shape; each is absent when the record holds none.
 */
export interface LegalReviewRecord extends LegalReview {
  readonly reasonCategory?: LegalReasonCategory;
  readonly mediaDeletedAt?: string;
  readonly reportedAttachmentIds?: readonly string[];
}

/** One new case, with the media a report named (`C-022`). */
export interface NewLegalReviewRecord extends NewLegalReview {
  readonly reportedAttachmentIds?: readonly string[];
}

/**
 * One attachment as the legal panel reads it (`C-054`, `FEAT-015`).
 *
 * Deliberately narrow: the identifier, the kind, whether the author wrote a description, the scan
 * state and whether the law required its removal. No storage reference, filename, checksum or byte
 * count ever leaves this projection.
 */
export interface LegalSubmissionMediaRecord {
  readonly attachmentId: string;
  readonly kind: LegalMediaKind;
  readonly hasDescription: boolean;
  readonly scanState: LegalMediaScanState;
  /** Present when the media was deleted under a legal duty; the row itself stays (`C-054`). */
  readonly mediaDeletedAt?: string;
}

/** The submission's media as the legal panel and the report path read it. */
export interface LegalMediaRecordsPort {
  /** The media a submission carries, in position order. Identifiers and states only. */
  listForSubmission(submissionId: string): Promise<LegalSubmissionMediaRecord[]>;
}

/** The `C-054` decision, with the reason category and the legal-duty deletion it may record. */
export interface LegalDecisionInput extends LegalDecisionWriteInput {
  /**
   * The category the decision publishes (`C-054` requires one on every decision).
   *
   * Optional on the adapter so a caller built before the revision still satisfies the port; the
   * decision use case always supplies it, and a decision that omits it stores no category rather than
   * inventing one.
   */
  readonly reasonCategory?: LegalReasonCategory;
  /**
   * The legal-duty media deletion (`C-054`).
   *
   * `attachmentIds` names the submission's attachments whose stored media is removed; the rows
   * themselves stay. Only a takedown for `illegal_content` may carry it, and the deletion is
   * recorded with the decision in the same transaction.
   */
  readonly mediaDeletion?: {
    readonly at: string;
    readonly attachmentIds: readonly string[];
  };
}

/** The decided review, the item state and the media counts the decision moved (`C-054`). */
export interface LegalDecisionWriteRecord extends LegalDecisionWrite {
  readonly review: LegalReviewRecord;
  /** How many attachments the case's submission carries, and how many have lost their media. */
  readonly media: {
    readonly attachmentCount: number;
    readonly deletedCount: number;
  };
}

/** One queue case with the revision's review fields (`C-053`, `C-054`). */
export interface LegalQueueCaseRecord extends Omit<LegalCaseRecord, 'review'> {
  readonly review: LegalReviewRecord;
}

/** One page of the legal queue, carrying the revision's review fields. */
export interface LegalQueuePageRecord extends Omit<LegalQueuePage, 'cases'> {
  readonly cases: readonly LegalQueueCaseRecord[];
}

/** The legal review port with the revision's decision and media read. */
export type LegalReviewRecordsPort = Omit<
  LegalReviewPort,
  'decide' | 'create' | 'readQueue'
> & {
  create(input: NewLegalReviewRecord): Promise<LegalReviewRecord>;
  readQueue(query: LegalQueueQuery): Promise<LegalQueuePageRecord>;
  decide(input: LegalDecisionInput): Promise<LegalDecisionWriteRecord>;
};

/**
 * The legal review bundle.
 *
 * `legalReviews` is the full port, `setReviewAt` included: `review_at` now has a column, so recording
 * a brought-forward date is a write rather than a success that drops the reviewer's change (`#226`).
 */
export interface LegalReviewRepository {
  readonly legalReviews: LegalReviewRecordsPort;
  readonly submissions: LegalSubmissionPort;
  readonly comments: LegalCommentPort;
  readonly media: LegalMediaRecordsPort;
}

/**
 * Maps a stored review row to the domain type, deriving the review date only while no column holds
 * one.
 */
function toLegalReview(row: typeof legalReview.$inferSelect): LegalReviewRecord {
  return {
    id: row.id,
    ...(row.submissionId === null ? {} : { submissionId: row.submissionId }),
    ...(row.commentId === null ? {} : { commentId: row.commentId }),
    requestedById: row.requestedById,
    reason: row.reason,
    status: row.status,
    ...(row.reasonCategory === null ? {} : { reasonCategory: row.reasonCategory }),
    ...(row.reportedAttachmentIds === null
      ? {}
      : { reportedAttachmentIds: row.reportedAttachmentIds }),
    ...(row.reviewerId === null ? {} : { reviewerId: row.reviewerId }),
    ...(row.outcomeReason === null ? {} : { outcomeReason: row.outcomeReason }),
    ...(row.publicNote === null ? {} : { publicNote: row.publicNote }),
    ...(row.mediaDeletedAt === null ? {} : { mediaDeletedAt: row.mediaDeletedAt }),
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
 * Marks the named attachments of one submission as deleted under a legal duty (`C-054`).
 *
 * Every identifier must belong to the submission; a call that names a row from another submission is
 * refused before any row changes, so a decision can never record a deletion against media it did not
 * order. A row already marked is a replay and keeps its first timestamp. The rows themselves stay:
 * the removal is the record.
 *
 * @throws when an identifier does not belong to the submission.
 */
async function deleteMediaUnderLegalDuty(
  db: Database,
  input: {
    readonly submissionId: string;
    readonly attachmentIds: readonly string[];
    readonly at: string;
  },
): Promise<void> {
  const ids = [...input.attachmentIds];
  const targets = await db
    .select({ id: attachment.id })
    .from(attachment)
    .where(and(eq(attachment.submissionId, input.submissionId), inArray(attachment.id, ids)));
  const found = new Set(targets.map((row) => row.id));
  const missing = ids.filter((id) => !found.has(id));
  if (missing.length > 0) {
    throw new Error(
      'the legal-duty media deletion names an attachment that does not belong to the submission (C-054).',
    );
  }

  await db
    .update(attachment)
    .set({ deletedAt: input.at })
    .where(
      and(
        eq(attachment.submissionId, input.submissionId),
        inArray(attachment.id, ids),
        isNull(attachment.deletedAt),
      ),
    );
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

      async create(input: NewLegalReviewRecord) {
        const inserted = await executorOf(executor)
          .insert(legalReview)
          .values({
            id: input.id,
            submissionId: input.submissionId ?? null,
            commentId: input.commentId ?? null,
            requestedById: input.requestedById,
            reason: input.reason,
            status: input.status,
            reasonCategory: null,
            reportedAttachmentIds:
              input.reportedAttachmentIds === undefined
                ? null
                : [...input.reportedAttachmentIds],
            reviewerId: null,
            outcomeReason: null,
            publicNote: input.publicNote ?? null,
            mediaDeletedAt: null,
            requestedAt: input.requestedAt,
            reviewAt: input.reviewAt,
            decidedAt: null,
          })
          .returning();
        const row = inserted[0];
        if (row === undefined) throw new Error('the legal review insert returned no row');
        return toLegalReview(row);
      },

      async readQueue(query: LegalQueueQuery): Promise<LegalQueuePageRecord> {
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

        const cases: LegalQueueCaseRecord[] = page.map((row) => ({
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

      async decide(input: LegalDecisionInput): Promise<LegalDecisionWriteRecord> {
        const run = async (scope: Executor): Promise<LegalDecisionWriteRecord> => {
          const db = executorOf(scope);
          const deletion = input.mediaDeletion;
          if (deletion !== undefined) {
            if (deletion.attachmentIds.length === 0) {
              throw new Error(
                'a legal-duty media deletion must name the attachments whose stored media it removes (C-054).',
              );
            }
            if (input.status !== 'takedown' || input.reasonCategory !== 'illegal_content') {
              throw new Error(
                'media may be deleted under the legal duty only by a takedown for illegal content on a submission case (C-054).',
              );
            }
          }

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
              reasonCategory: input.reasonCategory ?? null,
              reviewerId: input.reviewerId,
              outcomeReason: input.outcomeReason,
              publicNote: input.publicNote,
              decidedAt: input.decidedAt,
            })
            .where(and(eq(legalReview.id, input.reviewId), acceptable))
            .returning();
          const reviewRow = updated[0];
          if (reviewRow === undefined) throw new Error('the legal review is not open');
          if (deletion !== undefined && reviewRow.commentId !== null) {
            throw new Error('a comment case carries no media to delete (C-054).');
          }

          let review = toLegalReview(reviewRow);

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

          let attachmentCount = 0;
          let deletedCount = 0;
          const submissionId = review.submissionId;
          if (submissionId !== undefined) {
            if (deletion !== undefined) {
              await deleteMediaUnderLegalDuty(db, {
                submissionId,
                attachmentIds: deletion.attachmentIds,
                at: deletion.at,
              });
              // The removal is recorded on the review in the same transaction as the media write, so
              // the record can never claim a deletion that did not happen (`C-054`).
              await db
                .update(legalReview)
                .set({ mediaDeletedAt: deletion.at })
                .where(eq(legalReview.id, review.id));
              const reread = await db
                .select()
                .from(legalReview)
                .where(eq(legalReview.id, review.id))
                .limit(1);
              const row = reread[0];
              if (row !== undefined) review = toLegalReview(row);
            }

            const counts = await db
              .select({
                total: sql<number>`count(*)::int`,
                deleted: sql<number>`count(*) filter (where ${attachment.deletedAt} is not null)::int`,
              })
              .from(attachment)
              .where(eq(attachment.submissionId, submissionId));
            attachmentCount = Number(counts[0]?.total ?? 0);
            deletedCount = Number(counts[0]?.deleted ?? 0);
          }

          return {
            review,
            submission: decidedSubmission,
            comment: decidedComment,
            media: { attachmentCount, deletedCount },
          };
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

    media: {
      async listForSubmission(submissionId) {
        // `C-054`/`FEAT-015`: the panel sees identifiers and states, never a storage reference, a
        // filename, a checksum or a byte count. A deleted row stays listed so the removal is visible.
        const rows = await executorOf(executor)
          .select({
            id: attachment.id,
            kind: attachment.kind,
            altText: attachment.altText,
            caption: attachment.caption,
            scanState: attachment.scanState,
            deletedAt: attachment.deletedAt,
          })
          .from(attachment)
          .where(eq(attachment.submissionId, submissionId))
          .orderBy(asc(attachment.position), asc(attachment.id));
        return rows.map((row) => ({
          attachmentId: row.id,
          kind: row.kind,
          hasDescription: row.altText !== null || row.caption !== null,
          scanState: row.scanState,
          ...(row.deletedAt === null ? {} : { mediaDeletedAt: row.deletedAt }),
        }));
      },
    },
  };
}
