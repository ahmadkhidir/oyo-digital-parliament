/**
 * Attachment (`schema.md` Attachment, `C-094`, `FEAT-015`).
 *
 * One image or one short video carried by a submission, or held with its draft before publication.
 * The row carries no moderation or publication status: its visibility is the parent submission's
 * visibility, and a take-down moves both together (`C-054`).
 *
 * The entity owns `storageReference`, and the two variant references and the processing lifecycle are
 * the storage the `C-094` media boundary needs: `processingState`, `failureCode`, `processedAt`,
 * `thumbnailStorageReference`, `posterStorageReference` and `deletedAt` are contract-defined storage
 * columns rather than `schema.md` properties. The media read route resolves a variant through this
 * row, so the object key is never a public address and never appears in a URL (`C-094`).
 *
 * Personal data: none of the storage references, the checksum or the processing state is personal
 * data, and none of them is ever published. `altText` and `caption` are the author's words: private
 * while the row belongs to a draft, and published with the submission afterwards (`FEAT-015`).
 *
 * Integrity rules enforced here:
 *
 * - exactly one parent - a draft or a submission, never both and never neither;
 * - at most five images (positions 1-5) and one video (position 6) per parent, through the position
 *   rules and a unique position per parent;
 * - a parent never moves. The one exception is publication, which adopts a draft's attachments into
 *   the submission it becomes (`C-014`, `C-058`); the trigger added in the migration refuses every
 *   other change of parent;
 * - one stored object and one checksum per parent, so a retried upload is recognised rather than
 *   stored twice (`C-094`);
 * - a failed processing step carries its code and a terminal row carries its terminal time.
 */
import { relations, sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, uniqueIndex, varchar } from 'drizzle-orm/pg-core';
import { isIdentifier, utcTimestamp } from './columns.ts';
import {
  attachmentContentType,
  attachmentFailureCode,
  attachmentKind,
  attachmentProcessingState,
  attachmentScanState,
} from './enums.ts';
import { submission } from './submission.ts';
import { submissionDraft } from './submission-draft.ts';

export const attachment = pgTable(
  'attachment',
  {
    id: text('id').primaryKey(),
    /** The published submission that carries it; absent while it belongs to a draft. */
    submissionId: text('submission_id').references(() => submission.id),
    /** The draft that holds it before publication; absent once it is published. */
    draftId: text('draft_id').references(() => submissionDraft.id),
    kind: attachmentKind('kind').notNull(),
    /**
     * Opaque reference to the stored media. Never published, never used as a public address, and
     * never written to a log, a cache key, an analytics event or a model payload (`C-094`).
     */
    storageReference: text('storage_reference').notNull(),
    /** The reduced image, or the video's poster frame reduced; absent until processing produces it. */
    thumbnailStorageReference: text('thumbnail_storage_reference'),
    /** A video's poster frame; absent for an image and until processing produces it. */
    posterStorageReference: text('poster_storage_reference'),
    contentType: attachmentContentType('content_type').notNull(),
    /** Size of the stored media in bytes; an image is accepted at most 5 MB, a video at most 25 MB. */
    byteSize: integer('byte_size').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    /** Whole seconds for a video; absent for an image (`schema.md` Attachment). */
    durationSeconds: integer('duration_seconds'),
    /** Checksum of the stored media, so a retried upload is recognised as the same attachment. */
    checksum: text('checksum').notNull(),
    /**
     * The processing lifecycle `C-094` defines: queued, processing, processed or failed. An
     * attachment is publishable only once it is processed, and a failed row carries no publishable
     * media and is discarded by a retry.
     */
    processingState: attachmentProcessingState('processing_state').notNull().default('queued'),
    /** The machine safety scan result. A gate on publication, never a moderation state. */
    scanState: attachmentScanState('scan_state').notNull().default('pending'),
    /** Why processing failed; present only when `processingState` is failed (`C-094`). */
    failureCode: attachmentFailureCode('failure_code'),
    /** The author's description of an image, required before publication (`FEAT-015`). */
    altText: varchar('alt_text', { length: 300 }),
    /** The author's description of a video, required before publication (`FEAT-015`). */
    caption: varchar('caption', { length: 300 }),
    /** Order within the parent: 1-5 for images, 6 for the video. Assigned by the server. */
    position: integer('position').notNull(),
    createdAt: utcTimestamp('created_at').notNull(),
    /** When processing reached its terminal state: processed or failed. */
    processedAt: utcTimestamp('processed_at'),
    /**
     * When the stored media and every derived variant were deleted because the law required it
     * (`C-054`). The row, the submission and the ledger marker remain, so the removal itself is the
     * record and the media route answers `NOT_FOUND` for the row afterwards.
     */
    deletedAt: utcTimestamp('deleted_at'),
  },
  (t) => [
    check('attachment_id_format', isIdentifier(t.id)),
    // `schema.md` Attachment: an attachment belongs to a submission or to a draft, never to both and
    // never to neither.
    check('attachment_single_parent', sql`num_nonnulls(${t.submissionId}, ${t.draftId}) = 1`),
    // `FEAT-015`: an image is JPEG, PNG or WebP; a video is MP4.
    check(
      'attachment_content_type_kind',
      sql`(
        ${t.kind} = 'image'
        and ${t.contentType} in ('image/jpeg', 'image/png', 'image/webp')
      ) or (
        ${t.kind} = 'video' and ${t.contentType} = 'video/mp4'
      )`,
    ),
    // `FEAT-015` / `C-094`: positions 1-5 hold images and position 6 holds the video. Together with
    // the unique position per parent this is the at-most-five-images-and-one-video rule.
    check(
      'attachment_position_kind',
      sql`(
        ${t.kind} = 'image' and ${t.position} between 1 and 5
      ) or (
        ${t.kind} = 'video' and ${t.position} = 6
      )`,
    ),
    // `schema.md` Attachment: a video is 1-30 whole seconds; an image carries no duration.
    check(
      'attachment_duration_kind',
      sql`(
        ${t.kind} = 'image' and ${t.durationSeconds} is null
      ) or (
        ${t.kind} = 'video' and ${t.durationSeconds} between 1 and 30
      )`,
    ),
    // The description belongs to the kind: an image carries alt text, a video a caption (`C-094`).
    check(
      'attachment_description_kind',
      sql`(
        ${t.kind} = 'image' and ${t.caption} is null
      ) or (
        ${t.kind} = 'video' and ${t.altText} is null
      )`,
    ),
    check('attachment_byte_size_positive', sql`${t.byteSize} > 0`),
    check('attachment_width_positive', sql`${t.width} > 0`),
    check('attachment_height_positive', sql`${t.height} > 0`),
    // A variant is a distinct object from the media it derives from, and only a video has a poster.
    check(
      'attachment_variant_keys_distinct',
      sql`(
        ${t.thumbnailStorageReference} is null
        or (
          ${t.thumbnailStorageReference} <> ${t.storageReference}
          and ${t.thumbnailStorageReference} is distinct from ${t.posterStorageReference}
        )
      ) and (
        ${t.posterStorageReference} is null
        or ${t.posterStorageReference} <> ${t.storageReference}
      )`,
    ),
    check(
      'attachment_poster_video_only',
      sql`${t.kind} = 'video' or ${t.posterStorageReference} is null`,
    ),
    // `C-094`: a failure names its code, and only a failure carries one.
    check(
      'attachment_failure_code_present',
      sql`(${t.processingState} = 'failed') = (${t.failureCode} is not null)`,
    ),
    // A queued or in-flight row has no terminal time; a processed or failed row has one.
    check(
      'attachment_processed_at_terminal',
      sql`(${t.processingState} in ('processed', 'failed')) = (${t.processedAt} is not null)`,
    ),
    check(
      'attachment_deleted_after_creation',
      sql`${t.deletedAt} is null or ${t.deletedAt} >= ${t.createdAt}`,
    ),
    // Read path: the attachment gallery and player read a parent's attachments in position order
    // (`C-023`, `C-032`), and the parent-plus-position index is also the count rule that permits at
    // most five images and one video per parent.
    uniqueIndex('attachment_submission_position_key')
      .on(t.submissionId, t.position)
      .where(sql`${t.submissionId} is not null`),
    uniqueIndex('attachment_draft_position_key')
      .on(t.draftId, t.position)
      .where(sql`${t.draftId} is not null`),
    // Read path: a retried upload is recognised by the draft and the bytes' checksum, and the same
    // bytes in the same draft are stored once (`C-094`).
    uniqueIndex('attachment_draft_checksum_key')
      .on(t.draftId, t.checksum)
      .where(sql`${t.draftId} is not null`),
    uniqueIndex('attachment_submission_checksum_key')
      .on(t.submissionId, t.checksum)
      .where(sql`${t.submissionId} is not null`),
    // One stored object belongs to exactly one attachment, so a key cannot be adopted twice.
    uniqueIndex('attachment_storage_reference_key').on(t.storageReference),
    // Read path: a submission's media count and existence indicator (`C-023`, `C-024`, `C-025`).
    index('attachment_submission_idx').on(t.submissionId),
    // Read path: a draft's captures and the discard path (`C-013`, `C-058`).
    index('attachment_draft_idx').on(t.draftId),
    // Read path: the processing and safety-scan queue picks queued and in-flight rows oldest first
    // and the reconciliation sweep finds a stuck one (`C-094`, `C-096`).
    index('attachment_processing_idx')
      .on(t.processingState, t.createdAt)
      .where(sql`${t.processingState} in ('queued', 'processing')`),
  ],
);

export const attachmentRelations = relations(attachment, ({ one }) => ({
  submission: one(submission, {
    fields: [attachment.submissionId],
    references: [submission.id],
  }),
  draft: one(submissionDraft, {
    fields: [attachment.draftId],
    references: [submissionDraft.id],
  }),
}));
