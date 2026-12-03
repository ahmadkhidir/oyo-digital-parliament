/**
 * The legal review repository (`C-022`, `C-053`, `C-054`; `FEAT-014`).
 *
 * Proves the database half of the legal rules: the queue carries the held text, the reason and the
 * requester's display name oldest first, the recorded review date survives a read and a
 * brought-forward date is written, a case that predates the column still derives it, a decision writes
 * the review and the item status together, and a restore is the one decision a decided case accepts.
 */
import { describe, expect, it } from 'vitest';
import { createLegalReviewRepository } from './legal.repository.ts';
import { attachment } from '../../schema/attachment.ts';
import { comment } from '../../schema/comment.ts';
import { legalReview } from '../../schema/legal-review.ts';
import {
  createMember,
  createStaffUser,
  createSubmission,
  createTestDatabase,
  createWard,
  readDownMigration,
  readMigration,
  T0,
} from '../../testing/index.ts';
import type { TestDatabaseClient } from '../../testing/index.ts';

const AT = '2026-02-10T09:00:00Z';

/** The migration that gives `LegalReview` its recorded review date (`#226`). */
const REVIEW_AT_MIGRATION = '0007_legal_review_review_at';

/** The migration that adds the reason category, the reported media and the legal-duty marker (`#415`). */
const MEDIA_MIGRATION = '0009_legal_review_reason_category_and_media';

let mediaCounter = 0;

/**
 * One processed attachment on a submission, as publication would leave it.
 *
 * A fixture only: the legal repository never writes an attachment except the legal-duty marker, and
 * the projection under test must never widen to the columns this insert fills.
 */
async function addMedia(
  db: TestDatabaseClient,
  submissionId: string,
  input: {
    readonly position: number;
    readonly kind: 'image' | 'video';
    readonly scanState?: 'pending' | 'clean' | 'held';
    readonly hasDescription?: boolean;
  },
): Promise<string> {
  mediaCounter += 1;
  const suffix = String(mediaCounter).padStart(3, '0');
  const id = `att_M${suffix}Z`;
  const folder = `${submissionId}/${suffix}`;
  const hasDescription = input.hasDescription ?? true;
  await db.insert(attachment).values({
    id,
    submissionId,
    draftId: null,
    kind: input.kind,
    storageReference:
      input.kind === 'image' ? `media/${folder}/original.jpg` : `media/${folder}/media.mp4`,
    thumbnailStorageReference: `media/${folder}/thumb.jpg`,
    posterStorageReference: input.kind === 'video' ? `media/${folder}/poster.jpg` : null,
    contentType: input.kind === 'image' ? 'image/jpeg' : 'video/mp4',
    byteSize: 1024 + mediaCounter,
    width: 1280,
    height: 720,
    durationSeconds: input.kind === 'video' ? 12 : null,
    checksum: `sha256-${suffix}`,
    processingState: 'processed',
    scanState: input.scanState ?? 'clean',
    failureCode: null,
    altText:
      input.kind === 'image' && hasDescription
        ? 'A dry standpipe beside the market stalls.'
        : null,
    caption:
      input.kind === 'video' && hasDescription ? 'A short clip of the flooded road.' : null,
    position: input.position,
    createdAt: T0,
    processedAt: T0,
    deletedAt: null,
  });
  return id;
}

interface Fixture {
  readonly wardId: string;
  readonly authorId: string;
  readonly reviewerId: string;
  readonly submissionId: string;
  readonly commentId: string;
}

/** A ward, a member, a legal reviewer, one submission and one comment: a case of each kind. */
async function fixture(db: TestDatabaseClient): Promise<Fixture> {
  const wardId = await createWard(db, {});
  const authorId = await createMember(db, { wardId, displayName: 'Resident Ada' });
  const reviewerId = await createStaffUser(db, { fullName: 'A. Balogun', role: 'legal_reviewer' });
  const submissionId = await createSubmission(db, {
    authorId,
    wardId,
    reference: 'ODP-004821',
    body: 'The contractor began work on the road before the tender was advertised.',
    status: 'withheld',
  });
  const commentId = 'cmt_0001';
  await db.insert(comment).values({
    id: commentId,
    submissionId,
    authorId,
    body: 'The tender was never advertised, so how did this contractor get chosen?',
    status: 'held_for_legal',
    routingFlag: null,
    createdAt: T0,
  });
  return { wardId, authorId, reviewerId, submissionId, commentId };
}

describe('legal review repository', () => {
  it('creates a case and reads back the review date it recorded', async () => {
    const database = await createTestDatabase();
    try {
      const { submissionId, authorId, commentId } = await fixture(database.db);
      const repository = createLegalReviewRepository(database.db);

      const submissionCase = await repository.legalReviews.create({
        id: 'lrv_0001',
        submissionId,
        requestedById: authorId,
        reason: 'The text names a company and repeats an unverified allegation.',
        status: 'open',
        requestedAt: '2026-02-10T09:00:00Z',
        reviewAt: '2026-03-12T09:00:00Z',
        publicNote: 'Held while a legal review of a named allegation is completed.',
        reportedAttachmentIds: ['att_ABCD1234', 'att_EFGH5678'],
      });
      expect(submissionCase).toMatchObject({
        id: 'lrv_0001',
        submissionId,
        status: 'open',
        publicNote: 'Held while a legal review of a named allegation is completed.',
        requestedAt: '2026-02-10T09:00:00Z',
        reviewAt: '2026-03-12T09:00:00Z',
        reportedAttachmentIds: ['att_ABCD1234', 'att_EFGH5678'],
      });
      expect(submissionCase).not.toHaveProperty('commentId');
      expect(submissionCase).not.toHaveProperty('reviewerId');
      expect(submissionCase).not.toHaveProperty('decidedAt');
      expect(submissionCase).not.toHaveProperty('reasonCategory');
      expect(submissionCase).not.toHaveProperty('mediaDeletedAt');
      // The report names media by identifier and in order; no path, description or bytes are stored.
      expect(await repository.legalReviews.findById('lrv_0001')).toMatchObject({
        reportedAttachmentIds: ['att_ABCD1234', 'att_EFGH5678'],
      });

      const commentCase = await repository.legalReviews.create({
        id: 'lrv_0002',
        commentId,
        requestedById: authorId,
        reason: 'The comment names a person.',
        status: 'open',
        requestedAt: '2026-02-11T09:00:00Z',
        reviewAt: '2026-03-13T09:00:00Z',
      });
      expect(commentCase).not.toHaveProperty('publicNote');
      expect(commentCase.reviewAt).toBe('2026-03-13T09:00:00Z');
      expect(await repository.legalReviews.findById('lrv_0002')).toEqual(commentCase);
      expect(await repository.legalReviews.findById('lrv_0999')).toBeNull();

      // The date is the stored column, not a value derived on every read.
      const stored = await database.db.select().from(legalReview);
      expect(stored.map((row) => row.reviewAt)).toEqual([
        '2026-03-12T09:00:00Z',
        '2026-03-13T09:00:00Z',
      ]);
    } finally {
      await database.dispose();
    }
  });

  it('derives the review date only while a row predates the column', async () => {
    const database = await createTestDatabase();
    try {
      const { submissionId, authorId } = await fixture(database.db);
      const repository = createLegalReviewRepository(database.db);

      // A case written before `review_at` existed: the column is null, so the thirty-day rule stands
      // in rather than the read inventing a date the campaign never recorded.
      await database.db.insert(legalReview).values({
        id: 'lrv_0001',
        submissionId,
        commentId: null,
        requestedById: authorId,
        reason: 'A case from before the column existed.',
        status: 'open',
        reviewerId: null,
        outcomeReason: null,
        publicNote: null,
        requestedAt: '2026-02-10T09:00:00Z',
        reviewAt: null,
        decidedAt: null,
      });

      expect(await repository.legalReviews.findById('lrv_0001')).toMatchObject({
        reviewAt: '2026-03-12T09:00:00Z',
      });
      const page = await repository.legalReviews.readQueue({ status: 'open', limit: 20, at: AT });
      expect(page.cases[0]?.review.reviewAt).toBe('2026-03-12T09:00:00Z');
    } finally {
      await database.dispose();
    }
  });

  it('records a brought-forward review date and reads it everywhere the case is read', async () => {
    const database = await createTestDatabase();
    try {
      const { submissionId, authorId, reviewerId } = await fixture(database.db);
      const repository = createLegalReviewRepository(database.db);

      await repository.legalReviews.create({
        id: 'lrv_0001',
        submissionId,
        requestedById: authorId,
        reason: 'A named allegation needs a legal read.',
        status: 'open',
        requestedAt: '2026-02-10T09:00:00Z',
        reviewAt: '2026-03-12T09:00:00Z',
      });

      const broughtForward = await repository.legalReviews.setReviewAt({
        reviewId: 'lrv_0001',
        reviewAt: '2026-02-20T09:00:00Z',
      });
      expect(broughtForward).toMatchObject({
        id: 'lrv_0001',
        status: 'open',
        reviewAt: '2026-02-20T09:00:00Z',
      });

      // The queue and the open-case lookup report the recorded date, not the thirty-day default.
      const page = await repository.legalReviews.readQueue({ status: 'open', limit: 20, at: AT });
      expect(page.cases[0]?.review.reviewAt).toBe('2026-02-20T09:00:00Z');
      expect(await repository.legalReviews.findOpenForItem({ submissionId })).toMatchObject({
        reviewAt: '2026-02-20T09:00:00Z',
      });

      // A decided case has no next review date, even when a write races the decision.
      await repository.legalReviews.decide({
        reviewId: 'lrv_0001',
        status: 'cleared',
        reviewerId,
        outcomeReason: 'The evidence supports the account.',
        publicNote: 'Reviewed and cleared.',
        decidedAt: '2026-02-12T09:00:00Z',
        submissionStatus: 'awaiting_decision',
      });
      await expect(
        repository.legalReviews.setReviewAt({
          reviewId: 'lrv_0001',
          reviewAt: '2026-02-25T09:00:00Z',
        }),
      ).rejects.toThrow('not open');
    } finally {
      await database.dispose();
    }
  });

  it('finds the open case for one item and ignores a decided one', async () => {
    const database = await createTestDatabase();
    try {
      const { submissionId, authorId, commentId, reviewerId } = await fixture(database.db);
      const repository = createLegalReviewRepository(database.db);

      await repository.legalReviews.create({
        id: 'lrv_0001',
        submissionId,
        requestedById: authorId,
        reason: 'A named allegation needs a legal read.',
        status: 'open',
        requestedAt: '2026-02-10T09:00:00Z',
        reviewAt: '2026-03-12T09:00:00Z',
      });
      await repository.legalReviews.create({
        id: 'lrv_0002',
        commentId,
        requestedById: authorId,
        reason: 'The comment names a person.',
        status: 'open',
        requestedAt: '2026-02-11T09:00:00Z',
        reviewAt: '2026-03-13T09:00:00Z',
      });

      expect(await repository.legalReviews.findOpenForItem({ submissionId })).toMatchObject({
        id: 'lrv_0001',
      });
      expect(await repository.legalReviews.findOpenForItem({ commentId })).toMatchObject({
        id: 'lrv_0002',
      });
      // The lookup names the item held, never the other kind.
      expect(await repository.legalReviews.findOpenForItem({ commentId: 'cmt_0999' })).toBeNull();
      expect(await repository.legalReviews.findOpenForItem({})).toBeNull();

      await repository.legalReviews.decide({
        reviewId: 'lrv_0001',
        status: 'cleared',
        reviewerId,
        outcomeReason: 'The evidence supports the account.',
        publicNote: 'Reviewed and cleared.',
        decidedAt: '2026-02-12T09:00:00Z',
        submissionStatus: 'awaiting_decision',
      });
      expect(await repository.legalReviews.findOpenForItem({ submissionId })).toBeNull();
    } finally {
      await database.dispose();
    }
  });

  it('queues cases oldest first with the held text and the requester display name', async () => {
    const database = await createTestDatabase();
    try {
      const { submissionId, authorId, commentId } = await fixture(database.db);
      const moderator = await createStaffUser(database.db, {
        fullName: 'M. Ojo',
        role: 'moderator',
      });
      const repository = createLegalReviewRepository(database.db);

      await repository.legalReviews.create({
        id: 'lrv_0001',
        submissionId,
        requestedById: authorId,
        reason: 'The submission names a company.',
        status: 'open',
        requestedAt: '2026-02-01T09:00:00Z',
        reviewAt: '2026-03-03T09:00:00Z',
      });
      await repository.legalReviews.create({
        id: 'lrv_0002',
        commentId,
        requestedById: moderator,
        reason: 'HELD_FOR_LEGAL_BY_MODERATOR',
        status: 'open',
        requestedAt: '2026-02-02T09:00:00Z',
        reviewAt: '2026-03-04T09:00:00Z',
      });
      await repository.legalReviews.create({
        id: 'lrv_0003',
        commentId,
        requestedById: authorId,
        reason: 'A decided case.',
        status: 'open',
        requestedAt: '2026-02-03T09:00:00Z',
        reviewAt: '2026-03-05T09:00:00Z',
      });
      await repository.legalReviews.decide({
        reviewId: 'lrv_0003',
        status: 'cleared',
        reviewerId: moderator,
        outcomeReason: 'No exposure.',
        publicNote: 'Reviewed and cleared.',
        decidedAt: '2026-02-04T09:00:00Z',
        commentStatus: 'published',
      });

      const page = await repository.legalReviews.readQueue({ status: 'open', limit: 20, at: AT });
      expect(page.cases.map((row) => row.review.id)).toEqual(['lrv_0001', 'lrv_0002']);
      expect(page.cases[0]?.heldText).toBe(
        'The contractor began work on the road before the tender was advertised.',
      );
      expect(page.cases[0]?.requestedByDisplayName).toBe('Resident Ada');
      expect(page.cases[1]?.heldText).toBe(
        'The tender was never advertised, so how did this contractor get chosen?',
      );
      expect(page.cases[1]?.requestedByDisplayName).toBe('M. Ojo');
      expect(page.openCount).toBe(2);
      expect(page.nextCursor).toBeNull();

      const decided = await repository.legalReviews.readQueue({
        status: 'cleared',
        limit: 20,
        at: AT,
      });
      expect(decided.cases.map((row) => row.review.id)).toEqual(['lrv_0003']);
      expect(decided.openCount).toBe(2);

      const first = await repository.legalReviews.readQueue({ status: 'open', limit: 1, at: AT });
      expect(first.cases.map((row) => row.review.id)).toEqual(['lrv_0001']);
      expect(first.nextCursor).toMatch(/^cur_[0-9A-Z]{4,26}$/);
      const second = await repository.legalReviews.readQueue({
        status: 'open',
        ...(first.nextCursor === null ? {} : { cursor: first.nextCursor }),
        limit: 1,
        at: AT,
      });
      expect(second.cases.map((row) => row.review.id)).toEqual(['lrv_0002']);
    } finally {
      await database.dispose();
    }
  });

  it('withholds a submission and keeps it in place', async () => {
    const database = await createTestDatabase();
    try {
      const { submissionId, authorId, reviewerId } = await fixture(database.db);
      const repository = createLegalReviewRepository(database.db);

      await repository.legalReviews.create({
        id: 'lrv_0001',
        submissionId,
        requestedById: authorId,
        reason: 'The text names a company.',
        status: 'open',
        requestedAt: '2026-02-10T09:00:00Z',
        reviewAt: '2026-03-12T09:00:00Z',
      });

      const decided = await repository.legalReviews.decide({
        reviewId: 'lrv_0001',
        status: 'withheld',
        reviewerId,
        outcomeReason: 'The allegation cannot be defended on the evidence supplied.',
        publicNote: 'Withheld for legal review: unverified allegation against a named company.',
        decidedAt: '2026-02-11T09:00:00Z',
        submissionStatus: 'withheld',
      });

      expect(decided.review).toMatchObject({
        status: 'withheld',
        reviewerId,
        decidedAt: '2026-02-11T09:00:00Z',
        publicNote: 'Withheld for legal review: unverified allegation against a named company.',
      });
      expect(decided.submission).toMatchObject({ id: submissionId, status: 'withheld' });
      expect(decided.comment).toBeNull();
      // The row is retained, never deleted: a takedown is a state change (`C-054`).
      expect(await repository.submissions.findById(submissionId)).toMatchObject({
        status: 'withheld',
      });

      await expect(
        repository.legalReviews.decide({
          reviewId: 'lrv_0001',
          status: 'withheld',
          reviewerId,
          outcomeReason: 'A second outcome.',
          publicNote: 'A second note that must not replace the first.',
          decidedAt: '2026-02-12T09:00:00Z',
          submissionStatus: 'withheld',
        }),
      ).rejects.toThrow('not open');
    } finally {
      await database.dispose();
    }
  });

  it('takes down a comment and restores it with a cleared decision', async () => {
    const database = await createTestDatabase();
    try {
      const { commentId, authorId, reviewerId } = await fixture(database.db);
      const repository = createLegalReviewRepository(database.db);

      await repository.legalReviews.create({
        id: 'lrv_0001',
        commentId,
        requestedById: authorId,
        reason: 'The comment names a person.',
        status: 'open',
        requestedAt: '2026-02-10T09:00:00Z',
        reviewAt: '2026-03-12T09:00:00Z',
      });

      const takenDown = await repository.legalReviews.decide({
        reviewId: 'lrv_0001',
        status: 'takedown',
        reviewerId,
        outcomeReason: 'The comment repeats an unverified allegation against a named person.',
        publicNote: 'Removed after legal review.',
        decidedAt: '2026-02-11T09:00:00Z',
        commentStatus: 'removed',
      });
      expect(takenDown.comment).toMatchObject({ id: commentId, status: 'removed' });
      expect(takenDown.submission).toBeNull();
      expect(await repository.comments.findById(commentId)).toMatchObject({ status: 'removed' });

      const restored = await repository.legalReviews.decide({
        reviewId: 'lrv_0001',
        status: 'cleared',
        reviewerId,
        outcomeReason: 'The claim did not stand.',
        publicNote: 'Reviewed and restored.',
        decidedAt: '2026-02-12T09:00:00Z',
        commentStatus: 'published',
      });
      expect(restored.review).toMatchObject({ status: 'cleared' });
      expect(restored.comment).toMatchObject({ status: 'published' });
      expect(await repository.comments.findById(commentId)).toMatchObject({ status: 'published' });
    } finally {
      await database.dispose();
    }
  });

  it('reads the submission and comment a case concerns without widening the projection', async () => {
    const database = await createTestDatabase();
    try {
      const { submissionId, authorId, commentId } = await fixture(database.db);
      const repository = createLegalReviewRepository(database.db);

      expect(await repository.submissions.findById(submissionId)).toMatchObject({
        id: submissionId,
        reference: 'ODP-004821',
        authorId,
        status: 'withheld',
      });
      expect(await repository.submissions.findById('sub_0999')).toBeNull();

      expect(await repository.comments.findById(commentId)).toMatchObject({
        id: commentId,
        submissionId,
        authorId,
        status: 'held_for_legal',
      });
      expect(await repository.comments.findById('cmt_0999')).toBeNull();
    } finally {
      await database.dispose();
    }
  });

  it('leaves the decided row readable after a restore', async () => {
    const database = await createTestDatabase();
    try {
      const { submissionId, authorId, reviewerId } = await fixture(database.db);
      const repository = createLegalReviewRepository(database.db);

      await repository.legalReviews.create({
        id: 'lrv_0001',
        submissionId,
        requestedById: authorId,
        reason: 'A named allegation.',
        status: 'open',
        requestedAt: '2026-02-10T09:00:00Z',
        reviewAt: '2026-03-12T09:00:00Z',
      });
      await repository.legalReviews.decide({
        reviewId: 'lrv_0001',
        status: 'takedown',
        reviewerId,
        outcomeReason: 'Taken down pending the claim.',
        publicNote: 'Taken down after legal review.',
        decidedAt: '2026-02-11T09:00:00Z',
        submissionStatus: 'withheld',
      });
      await repository.legalReviews.decide({
        reviewId: 'lrv_0001',
        status: 'cleared',
        reviewerId,
        outcomeReason: 'The claim was withdrawn.',
        publicNote: 'Reviewed and restored.',
        decidedAt: '2026-02-12T09:00:00Z',
        submissionStatus: 'awaiting_decision',
      });

      const stored = await database.db.select().from(legalReview);
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({
        id: 'lrv_0001',
        status: 'cleared',
        publicNote: 'Reviewed and restored.',
        decidedAt: '2026-02-12T09:00:00Z',
      });
    } finally {
      await database.dispose();
    }
  });

  it('records the reason category a decision publishes, including content standards', async () => {
    const database = await createTestDatabase();
    try {
      const { submissionId, authorId, reviewerId } = await fixture(database.db);
      const repository = createLegalReviewRepository(database.db);

      await repository.legalReviews.create({
        id: 'lrv_0001',
        submissionId,
        requestedById: authorId,
        reason: 'The submission names a company that a resident says has been arrested.',
        status: 'open',
        requestedAt: '2026-02-10T09:00:00Z',
        reviewAt: '2026-03-12T09:00:00Z',
      });

      const decided = await repository.legalReviews.decide({
        reviewId: 'lrv_0001',
        status: 'withheld',
        reasonCategory: 'content_standards',
        reviewerId,
        outcomeReason: 'The submission names a company and describes an uncharged arrest.',
        publicNote: 'Withheld under the published content standards.',
        decidedAt: '2026-02-11T09:00:00Z',
        submissionStatus: 'withheld',
      });

      expect(decided.review).toMatchObject({
        status: 'withheld',
        reasonCategory: 'content_standards',
        publicNote: 'Withheld under the published content standards.',
      });
      expect(decided.review).not.toHaveProperty('mediaDeletedAt');
      expect(decided.media).toEqual({ attachmentCount: 0, deletedCount: 0 });

      // The category is stored, so every read of the decided case carries it.
      expect(await repository.legalReviews.findById('lrv_0001')).toMatchObject({
        reasonCategory: 'content_standards',
      });
      const page = await repository.legalReviews.readQueue({ status: 'withheld', limit: 20, at: AT });
      expect(page.cases[0]?.review.reasonCategory).toBe('content_standards');

      const stored = await database.db.select().from(legalReview);
      expect(stored[0]?.reasonCategory).toBe('content_standards');
    } finally {
      await database.dispose();
    }
  });

  it('reads the submission media summary without a storage reference, filename or byte count', async () => {
    const database = await createTestDatabase();
    try {
      const { submissionId } = await fixture(database.db);
      const repository = createLegalReviewRepository(database.db);
      const imageId = await addMedia(database.db, submissionId, {
        position: 1,
        kind: 'image',
        scanState: 'clean',
      });
      const videoId = await addMedia(database.db, submissionId, {
        position: 6,
        kind: 'video',
        scanState: 'held',
        hasDescription: false,
      });

      const summary = await repository.media.listForSubmission(submissionId);
      expect(summary).toEqual([
        {
          attachmentId: imageId,
          kind: 'image',
          hasDescription: true,
          scanState: 'clean',
        },
        {
          attachmentId: videoId,
          kind: 'video',
          hasDescription: false,
          scanState: 'held',
        },
      ]);

      // The projection stops at the five facts the panel needs. No object key, filename, checksum or
      // size leaves the repository (`C-094`, `C-054`).
      for (const row of summary) {
        expect(Object.keys(row).sort()).toEqual([
          'attachmentId',
          'hasDescription',
          'kind',
          'scanState',
        ]);
        const serialised = JSON.stringify(row);
        expect(serialised).not.toContain('media/');
        expect(serialised).not.toContain('sha256');
      }
      expect(await repository.media.listForSubmission('sub_0999')).toEqual([]);
    } finally {
      await database.dispose();
    }
  });

  it('deletes the media under a legal duty and keeps the submission, the ledger marker and the rows', async () => {
    const database = await createTestDatabase();
    try {
      const { submissionId, authorId, reviewerId } = await fixture(database.db);
      const repository = createLegalReviewRepository(database.db);
      const imageId = await addMedia(database.db, submissionId, { position: 1, kind: 'image' });
      const videoId = await addMedia(database.db, submissionId, { position: 6, kind: 'video' });

      await repository.legalReviews.create({
        id: 'lrv_0001',
        submissionId,
        requestedById: authorId,
        reason: 'The law requires the attached media removed.',
        status: 'open',
        requestedAt: '2026-02-10T09:00:00Z',
        reviewAt: '2026-03-12T09:00:00Z',
      });

      const takenDown = await repository.legalReviews.decide({
        reviewId: 'lrv_0001',
        status: 'takedown',
        reasonCategory: 'illegal_content',
        reviewerId,
        outcomeReason: 'The attached clip is the material the order names.',
        publicNote: 'Taken down and the attached media removed after legal review.',
        decidedAt: '2026-02-11T09:00:00Z',
        submissionStatus: 'withheld',
        mediaDeletion: {
          at: '2026-02-11T09:00:00Z',
          attachmentIds: [imageId, videoId],
        },
      });

      expect(takenDown.review).toMatchObject({
        status: 'takedown',
        reasonCategory: 'illegal_content',
        mediaDeletedAt: '2026-02-11T09:00:00Z',
      });
      expect(takenDown.media).toEqual({ attachmentCount: 2, deletedCount: 2 });
      // The submission entry and its ledger marker stay; only the media is gone (`C-054`).
      expect(takenDown.submission).toMatchObject({ id: submissionId, status: 'withheld' });
      expect(await repository.submissions.findById(submissionId)).toMatchObject({
        status: 'withheld',
      });
      expect((await database.db.select().from(legalReview))[0]?.publicNote).toBe(
        'Taken down and the attached media removed after legal review.',
      );

      // The attachment rows stay with their deletion recorded, so the removal itself is the record.
      const rows = await database.db.select().from(attachment);
      expect(rows).toHaveLength(2);
      expect(rows.map((row) => row.id).sort()).toEqual([imageId, videoId].sort());
      expect(rows.every((row) => row.deletedAt === '2026-02-11T09:00:00Z')).toBe(true);
      expect(
        (await repository.media.listForSubmission(submissionId)).map(
          (row) => row.mediaDeletedAt,
        ),
      ).toEqual(['2026-02-11T09:00:00Z', '2026-02-11T09:00:00Z']);

      // A restore reverses the visibility, never the deletion: the media stays gone (`C-054`).
      const restored = await repository.legalReviews.decide({
        reviewId: 'lrv_0001',
        status: 'cleared',
        reasonCategory: 'other',
        reviewerId,
        outcomeReason: 'The order was withdrawn, but the removal cannot be undone.',
        publicNote: 'Reviewed and restored.',
        decidedAt: '2026-02-12T09:00:00Z',
        submissionStatus: 'awaiting_decision',
      });
      expect(restored.review).toMatchObject({
        status: 'cleared',
        mediaDeletedAt: '2026-02-11T09:00:00Z',
      });
      expect(restored.media).toEqual({ attachmentCount: 2, deletedCount: 2 });
      expect(await repository.submissions.findById(submissionId)).toMatchObject({
        status: 'awaiting_decision',
      });
    } finally {
      await database.dispose();
    }
  });

  it('returns the media with the submission on a restore and on a false-positive release', async () => {
    const database = await createTestDatabase();
    try {
      const { submissionId, authorId, reviewerId } = await fixture(database.db);
      const repository = createLegalReviewRepository(database.db);
      const imageId = await addMedia(database.db, submissionId, { position: 1, kind: 'image' });

      await repository.legalReviews.create({
        id: 'lrv_0001',
        submissionId,
        requestedById: authorId,
        reason: 'A named allegation needs a legal read.',
        status: 'open',
        requestedAt: '2026-02-10T09:00:00Z',
        reviewAt: '2026-03-12T09:00:00Z',
      });

      const withheld = await repository.legalReviews.decide({
        reviewId: 'lrv_0001',
        status: 'withheld',
        reasonCategory: 'named_allegation',
        reviewerId,
        outcomeReason: 'The allegation cannot be defended on the evidence supplied.',
        publicNote: 'Withheld for legal review: unverified allegation against a named company.',
        decidedAt: '2026-02-11T09:00:00Z',
        submissionStatus: 'withheld',
      });
      // A withhold serves no media, but it never removes it.
      expect(withheld.media).toEqual({ attachmentCount: 1, deletedCount: 0 });
      expect((await repository.media.listForSubmission(submissionId))[0]).toMatchObject({
        attachmentId: imageId,
      });
      expect(
        (await repository.media.listForSubmission(submissionId))[0],
      ).not.toHaveProperty('mediaDeletedAt');

      const restored = await repository.legalReviews.decide({
        reviewId: 'lrv_0001',
        status: 'cleared',
        reasonCategory: 'named_allegation',
        reviewerId,
        outcomeReason: 'The claim did not stand.',
        publicNote: 'Reviewed and restored.',
        decidedAt: '2026-02-12T09:00:00Z',
        submissionStatus: 'awaiting_decision',
      });
      expect(restored.submission).toMatchObject({ status: 'awaiting_decision' });
      expect(restored.media).toEqual({ attachmentCount: 1, deletedCount: 0 });

      // A false-positive report clears an open case; the media was never withheld from the record.
      await repository.legalReviews.create({
        id: 'lrv_0002',
        submissionId,
        requestedById: authorId,
        reason: 'A resident reports the entry.',
        status: 'open',
        requestedAt: '2026-02-13T09:00:00Z',
        reviewAt: '2026-03-15T09:00:00Z',
      });
      const released = await repository.legalReviews.decide({
        reviewId: 'lrv_0002',
        status: 'cleared',
        reasonCategory: 'other',
        reviewerId,
        outcomeReason: 'The report was mistaken.',
        publicNote: 'Reviewed and cleared.',
        decidedAt: '2026-02-14T09:00:00Z',
        submissionStatus: 'awaiting_decision',
      });
      expect(released.media).toEqual({ attachmentCount: 1, deletedCount: 0 });
      expect(released.review).not.toHaveProperty('mediaDeletedAt');
    } finally {
      await database.dispose();
    }
  });

  it('refuses a deletion that names media outside the submission or a comment case', async () => {
    const database = await createTestDatabase();
    try {
      const { wardId, submissionId, authorId, reviewerId, commentId } = await fixture(database.db);
      const repository = createLegalReviewRepository(database.db);
      const imageId = await addMedia(database.db, submissionId, { position: 1, kind: 'image' });
      const otherSubmissionId = await createSubmission(database.db, { authorId, wardId });
      const foreignId = await addMedia(database.db, otherSubmissionId, {
        position: 1,
        kind: 'image',
      });

      await repository.legalReviews.create({
        id: 'lrv_0001',
        submissionId,
        requestedById: authorId,
        reason: 'A legal read is needed.',
        status: 'open',
        requestedAt: '2026-02-10T09:00:00Z',
        reviewAt: '2026-03-12T09:00:00Z',
      });

      // Naming another submission's attachment is refused, and the whole decision rolls back.
      await expect(
        repository.legalReviews.decide({
          reviewId: 'lrv_0001',
          status: 'takedown',
          reasonCategory: 'illegal_content',
          reviewerId,
          outcomeReason: 'The order names the material.',
          publicNote: 'Taken down after legal review.',
          decidedAt: '2026-02-11T09:00:00Z',
          submissionStatus: 'withheld',
          mediaDeletion: { at: '2026-02-11T09:00:00Z', attachmentIds: [foreignId] },
        }),
      ).rejects.toThrow('does not belong');
      expect(await repository.legalReviews.findById('lrv_0001')).toMatchObject({ status: 'open' });
      expect(await repository.submissions.findById(submissionId)).toMatchObject({
        status: 'withheld',
      });
      const untouched = await database.db.select().from(attachment);
      expect(untouched.every((row) => row.deletedAt === null)).toBe(true);
      expect(untouched.map((row) => row.id).sort()).toEqual([imageId, foreignId].sort());

      // A comment case carries no media, so the deletion flag is refused there.
      await repository.legalReviews.create({
        id: 'lrv_0002',
        commentId,
        requestedById: authorId,
        reason: 'The comment names a person.',
        status: 'open',
        requestedAt: '2026-02-10T10:00:00Z',
        reviewAt: '2026-03-12T10:00:00Z',
      });
      await expect(
        repository.legalReviews.decide({
          reviewId: 'lrv_0002',
          status: 'takedown',
          reasonCategory: 'illegal_content',
          reviewerId,
          outcomeReason: 'The order names the comment.',
          publicNote: 'Taken down after legal review.',
          decidedAt: '2026-02-11T10:00:00Z',
          commentStatus: 'removed',
          mediaDeletion: { at: '2026-02-11T10:00:00Z', attachmentIds: [imageId] },
        }),
      ).rejects.toThrow('comment case');
      expect(await repository.legalReviews.findById('lrv_0002')).toMatchObject({ status: 'open' });
    } finally {
      await database.dispose();
    }
  });

  it('reverses the reason-category and media migration and applies it again', async () => {
    const database = await createTestDatabase();
    try {
      const columns = ['reason_category', 'reported_attachment_ids', 'media_deleted_at'];
      const readColumns = async (): Promise<string[]> => {
        const result = await database.pool.query<{ column_name: string }>(
          `select column_name from information_schema.columns
            where table_schema = 'public' and table_name = 'legal_review'
              and column_name = any($1)`,
          [columns],
        );
        return result.rows.map((row) => row.column_name).sort();
      };

      expect(await readColumns()).toEqual([...columns].sort());

      // The down path removes exactly the three columns and the enum, leaving every case row in place.
      await database.pool.query(await readDownMigration(MEDIA_MIGRATION));
      expect(await readColumns()).toEqual([]);

      // The forward migration applies again over the rolled-back shape.
      await database.pool.query(await readMigration(MEDIA_MIGRATION));
      expect(await readColumns()).toEqual([...columns].sort());
    } finally {
      await database.dispose();
    }
  });

  it('reverses the recorded review-date migration and applies it again', async () => {
    const database = await createTestDatabase();
    try {
      const columnBefore = await database.pool.query<{ column_name: string }>(
        `select column_name from information_schema.columns
          where table_schema = 'public' and table_name = 'legal_review'
            and column_name = 'review_at'`,
      );
      expect(columnBefore.rows).toHaveLength(1);

      // The down path exists and removes exactly the column, leaving every case row in place.
      await database.pool.query(await readDownMigration(REVIEW_AT_MIGRATION));
      const columnAfterDown = await database.pool.query<{ column_name: string }>(
        `select column_name from information_schema.columns
          where table_schema = 'public' and table_name = 'legal_review'
            and column_name = 'review_at'`,
      );
      expect(columnAfterDown.rows).toHaveLength(0);

      // The forward migration applies again over the rolled-back shape.
      await database.pool.query(await readMigration(REVIEW_AT_MIGRATION));
      const columnRestored = await database.pool.query<{ column_name: string }>(
        `select column_name from information_schema.columns
          where table_schema = 'public' and table_name = 'legal_review'
            and column_name = 'review_at'`,
      );
      expect(columnRestored.rows).toHaveLength(1);
    } finally {
      await database.dispose();
    }
  });
});
