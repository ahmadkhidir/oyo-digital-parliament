/**
 * The legal review repository (`C-022`, `C-053`, `C-054`; `FEAT-014`).
 *
 * Proves the database half of the legal rules: the queue carries the held text, the reason and the
 * requester's display name oldest first, the review date is derived where the table has no column for
 * it, a decision writes the review and the item status together, and a restore is the one decision a
 * decided case accepts.
 */
import { describe, expect, it } from 'vitest';
import { createLegalReviewRepository } from './legal.repository.ts';
import { comment } from '../../schema/comment.ts';
import { legalReview } from '../../schema/legal-review.ts';
import {
  createMember,
  createStaffUser,
  createSubmission,
  createTestDatabase,
  createWard,
  T0,
} from '../../testing/index.ts';
import type { TestDatabaseClient } from '../../testing/index.ts';

const AT = '2026-02-10T09:00:00Z';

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
  it('creates a case and reads it back with the review date the table derives', async () => {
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
      });
      expect(submissionCase).toMatchObject({
        id: 'lrv_0001',
        submissionId,
        status: 'open',
        publicNote: 'Held while a legal review of a named allegation is completed.',
        requestedAt: '2026-02-10T09:00:00Z',
        reviewAt: '2026-03-12T09:00:00Z',
      });
      expect(submissionCase).not.toHaveProperty('commentId');
      expect(submissionCase).not.toHaveProperty('reviewerId');
      expect(submissionCase).not.toHaveProperty('decidedAt');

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
});
