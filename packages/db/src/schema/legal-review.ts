/**
 * LegalReview (`schema.md` LegalReview).
 *
 * A submission or comment held for legal exposure, the reviewer's decision, and the public note that
 * keeps the ledger honest. `requested_by_id` references either a Member or a StaffUser, so it is
 * stored as an identifier without a foreign key: `schema.md` gives the field no single target, and a
 * foreign key would force one of the two to be wrong. The pair `submission_id` / `comment_id` is
 * constrained to exactly one target, because a case is about one item.
 *
 * `outcome_reason` is the legal reviewer's private reasoning and is retained for the legal hold
 * period; `public_note` is the published sentence and is required whenever the outcome withholds or
 * takes down an item (`FEAT-014`, `NFR-043`).
 *
 * `reason_category` is the category the decision publishes. It is absent while the case is open and a
 * decision carries the reviewer's choice, including `content_standards` for content the published
 * standards refuse (`C-054`). `media_deleted_at` records a legal-duty removal of the submission's
 * attached media: the media is gone, and the row, the submission and the ledger marker remain so the
 * removal itself is the record (`C-054`, `FEAT-015`).
 *
 * `reported_attachment_ids` is a contract field rather than a `schema.md` property: `C-022` has a
 * report name the media it concerns by identifier, in the order it gave them, and `schema.md` gives
 * the review no column for a list. It stores identifiers only - never a description, path or the
 * media itself - and is absent on a case the declaration paths raised.
 *
 * `review_at` records when the open case is next reviewed. `schema.md` sets it thirty days after
 * `requested_at` unless the reviewer brings it forward, so it is stored rather than re-derived: a
 * brought-forward date is the campaign's promise to the member, and a read that ignored it would
 * report a date nobody owes. It is not personal data - it is a working date - and it is read by the
 * queue (`C-053`) and the withdrawal and legal-hold paths.
 */
import { relations, sql } from 'drizzle-orm';
import { check, index, pgEnum, pgTable, text, varchar } from 'drizzle-orm/pg-core';
import { isIdentifier, utcTimestamp } from './columns.ts';
import { legalReviewStatus } from './enums.ts';
import { submission } from './submission.ts';
import { comment } from './comment.ts';
import { staffUser } from './staff-user.ts';

/**
 * `LegalReview.reasonCategory` (`schema.md` LegalReview, `C-054`).
 *
 * Declared beside its one consumer because the issue's `Own` boundary covers this module and not the
 * enum catalogue (`#415`); the name, order and members mirror `schema.md` exactly.
 */
export const legalReasonCategory = pgEnum('legal_reason_category', [
  'named_allegation',
  'content_standards',
  'illegal_content',
  'other',
]);

export const legalReview = pgTable(
  'legal_review',
  {
    id: text('id').primaryKey(),
    submissionId: text('submission_id').references(() => submission.id),
    commentId: text('comment_id').references(() => comment.id),
    /** References a Member or a StaffUser; no single table, so no foreign key (see module comment). */
    requestedById: text('requested_by_id').notNull(),
    reason: varchar('reason', { length: 1000 }).notNull(),
    status: legalReviewStatus('status').notNull(),
    /**
     * The category the decision publishes (`C-054`).
     *
     * Not personal data: it names the kind of exposure, never the content itself. Absent while the
     * case is open; a decided case carries the reviewer's choice.
     */
    reasonCategory: legalReasonCategory('reason_category'),
    /**
     * The media a report named, in the order it gave them (`C-022`).
     *
     * A contract field, not a `schema.md` property. Identifiers only: `att_` values, never a
     * description, a path, a storage reference or the media itself. An empty array is a report about
     * the submission's text alone; null is a case raised by a declaration path that names no media.
     */
    reportedAttachmentIds: text('reported_attachment_ids').array(),
    reviewerId: text('reviewer_id').references(() => staffUser.id),
    /** Private legal reasoning, retained for the legal hold period. */
    outcomeReason: varchar('outcome_reason', { length: 2000 }),
    /** The published sentence when an item is withheld or taken down. */
    publicNote: varchar('public_note', { length: 500 }),
    /**
     * When the submission's attached media was deleted because the law required it (`C-054`).
     *
     * Not personal data: a working date. The row, the submission and the ledger marker remain, and
     * the removal is irreversible, so a later restore leaves this set.
     */
    mediaDeletedAt: utcTimestamp('media_deleted_at'),
    requestedAt: utcTimestamp('requested_at').notNull(),
    /**
     * When the open case is next reviewed.
     *
     * Not personal data: a campaign working date, the reason beside it stays in `reason` and the
     * private reasoning in `outcome_reason`. Null only for a row that predates the column; reads fall
     * back to thirty days after `requested_at` while it is null (`schema.md` LegalReview, `C-053`).
     */
    reviewAt: utcTimestamp('review_at'),
    decidedAt: utcTimestamp('decided_at'),
  },
  (t) => [
    check('legal_review_id_format', isIdentifier(t.id)),
    check('legal_review_requester_format', isIdentifier(t.requestedById)),
    check('legal_review_single_target', sql`num_nonnulls(${t.submissionId}, ${t.commentId}) = 1`),
    check(
      'legal_review_public_note_required',
      sql`${t.status} not in ('withheld', 'takedown') or ${t.publicNote} is not null`,
    ),
    // `C-054`: the category is a decision's fact. An open case has none.
    check(
      'legal_review_reason_category_open',
      sql`${t.status} <> 'open' or ${t.reasonCategory} is null`,
    ),
    // `C-022`: a report names at most six attachments, each in the `att_` form, and only a
    // submission carries media.
    check(
      'legal_review_reported_media_limit',
      sql`coalesce(cardinality(${t.reportedAttachmentIds}), 0) <= 6`,
    ),
    check(
      'legal_review_reported_media_submission',
      sql`${t.reportedAttachmentIds} is null or ${t.submissionId} is not null`,
    ),
    check(
      'legal_review_reported_media_format',
      sql`coalesce(cardinality(${t.reportedAttachmentIds}), 0) = 0 or array_to_string(${t.reportedAttachmentIds}, ',') ~ '^att_[0-9A-Z]{4,26}(,att_[0-9A-Z]{4,26})*$'`,
    ),
    // `C-054`: only a submission's media can be deleted under the legal duty, and the deletion is
    // recorded with the decision that ordered it.
    check(
      'legal_review_media_deleted_target',
      sql`${t.mediaDeletedAt} is null or (${t.submissionId} is not null and ${t.decidedAt} is not null)`,
    ),
    check(
      'legal_review_media_deleted_after_request',
      sql`${t.mediaDeletedAt} is null or ${t.mediaDeletedAt} >= ${t.requestedAt}`,
    ),
    // Read path: the open legal queue (`C-053`).
    index('legal_review_queue_idx').on(t.status, t.requestedAt),
    index('legal_review_submission_idx').on(t.submissionId),
    index('legal_review_comment_idx').on(t.commentId),
  ],
);

export const legalReviewRelations = relations(legalReview, ({ one }) => ({
  submission: one(submission, {
    fields: [legalReview.submissionId],
    references: [submission.id],
  }),
  comment: one(comment, { fields: [legalReview.commentId], references: [comment.id] }),
  reviewer: one(staffUser, {
    fields: [legalReview.reviewerId],
    references: [staffUser.id],
  }),
}));
