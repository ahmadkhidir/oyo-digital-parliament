/**
 * The discourse repository (`C-019`, `C-020`, `C-073`; `FEAT-006`, `FEAT-011`).
 *
 * Proves the database half of the discourse rules: a comment is published and read back with its
 * advisory label, an author's withdrawal keeps the text and cannot happen twice, the internal boundary
 * pages a submission's thread newest first, the rules and open removals read in their stated order, and
 * a held comment resolves to the open legal case with the review date the record derives.
 */
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDiscourseRepository } from './discourse.repository.ts';
import { comment } from '../../schema/comment.ts';
import { legalReview } from '../../schema/legal-review.ts';
import { moderationAction } from '../../schema/moderation-action.ts';
import { rule } from '../../schema/rule.ts';
import { submission } from '../../schema/submission.ts';
import {
  createMember,
  createStaffUser,
  createSubmission,
  createTestDatabase,
  createWard,
  T0,
  testId,
} from '../../testing/index.ts';

const AT = '2026-02-10T09:00:00Z';

describe('discourse repository', () => {
  it('publishes a comment and reads it back with its advisory label', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const submissionId = await createSubmission(database.db, { authorId, wardId });
      const repository = createDiscourseRepository(database.db);

      const created = await repository.comments.create({
        id: 'cmt_0001',
        submissionId,
        authorId,
        body: 'The tender was never advertised in this ward.',
        status: 'published',
        createdAt: AT,
      });
      expect(created).toEqual({
        id: 'cmt_0001',
        submissionId,
        authorId,
        body: 'The tender was never advertised in this ward.',
        status: 'published',
        createdAt: AT,
      });

      const labelled = await repository.comments.create({
        id: 'cmt_0002',
        submissionId,
        authorId,
        body: 'The contractor named in the notice has not started the work.',
        status: 'published',
        routingFlag: 'named_allegation',
        createdAt: AT,
      });
      expect(labelled.routingFlag).toBe('named_allegation');
      expect(await repository.comments.findById('cmt_0002')).toEqual(labelled);
      expect(await repository.comments.findById('cmt_0999')).toBeNull();
    } finally {
      await database.dispose();
    }
  });

  it('finds the submission a comment hangs under by reference and by identifier', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, { name: 'Ward IV, Agbowo' });
      const authorId = await createMember(database.db, { wardId });
      const submissionId = await createSubmission(database.db, {
        authorId,
        wardId,
        reference: 'ODP-004401',
        status: 'decided',
      });
      const repository = createDiscourseRepository(database.db);

      expect(await repository.submissions.findByReference('ODP-004401')).toEqual({
        id: submissionId,
        reference: 'ODP-004401',
        status: 'decided',
        wardId,
        discussionLocked: false,
      });
      expect(await repository.submissions.findById(submissionId)).toMatchObject({
        reference: 'ODP-004401',
      });
      expect(await repository.submissions.findByReference('ODP-004499')).toBeNull();
    } finally {
      await database.dispose();
    }
  });

  it('withdraws without deleting the text and refuses a second withdrawal', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const submissionId = await createSubmission(database.db, { authorId, wardId });
      const repository = createDiscourseRepository(database.db);

      await repository.comments.create({
        id: 'cmt_0001',
        submissionId,
        authorId,
        body: 'The queue at the borehole is long and the pump is dry.',
        status: 'published',
        createdAt: T0,
      });
      await repository.comments.create({
        id: 'cmt_0002',
        submissionId,
        authorId,
        body: 'Names a person without evidence.',
        status: 'removed',
        createdAt: T0,
      });

      const withdrawn = await repository.comments.markWithdrawn('cmt_0001');
      expect(withdrawn).toMatchObject({ status: 'withdrawn' });
      // The text survives: the moderation and legal records depend on it (`C-020`).
      expect(withdrawn?.body).toBe('The queue at the borehole is long and the pump is dry.');

      expect(await repository.comments.markWithdrawn('cmt_0001')).toBeNull();
      expect(await repository.comments.markWithdrawn('cmt_0002')).toBeNull();
      expect(await repository.comments.markWithdrawn('cmt_0999')).toBeNull();
    } finally {
      await database.dispose();
    }
  });

  it('counts only the comments written after the withdrawn note', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const submissionId = await createSubmission(database.db, { authorId, wardId });
      const otherSubmission = await createSubmission(database.db, { authorId, wardId });
      const repository = createDiscourseRepository(database.db);

      await repository.comments.create({
        id: 'cmt_0001',
        submissionId,
        authorId,
        body: 'The first note.',
        status: 'published',
        createdAt: '2026-02-10T09:00:00Z',
      });
      await repository.comments.create({
        id: 'cmt_0002',
        submissionId,
        authorId,
        body: 'A later reply.',
        status: 'published',
        createdAt: '2026-02-10T10:00:00Z',
      });
      await repository.comments.create({
        id: 'cmt_0003',
        submissionId,
        authorId,
        body: 'Another later reply.',
        status: 'withdrawn',
        createdAt: '2026-02-10T11:00:00Z',
      });
      await repository.comments.create({
        id: 'cmt_0004',
        submissionId: otherSubmission,
        authorId,
        body: 'A reply under another submission.',
        status: 'published',
        createdAt: '2026-02-10T12:00:00Z',
      });

      expect(
        await repository.comments.countLaterComments({
          submissionId,
          createdAt: '2026-02-10T09:00:00Z',
        }),
      ).toBe(2);
      expect(
        await repository.comments.countLaterComments({
          submissionId,
          createdAt: '2026-02-10T11:00:00Z',
        }),
      ).toBe(0);
    } finally {
      await database.dispose();
    }
  });

  it('pages a submission thread newest first and resumes from the cursor', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const submissionId = await createSubmission(database.db, { authorId, wardId });
      const repository = createDiscourseRepository(database.db);

      for (const [index, createdAt] of [
        '2026-02-10T09:00:00Z',
        '2026-02-10T10:00:00Z',
        '2026-02-10T11:00:00Z',
      ].entries()) {
        await repository.comments.create({
          id: `cmt_000${index + 1}`,
          submissionId,
          authorId,
          body: `Comment ${index + 1}.`,
          status: 'published',
          createdAt,
        });
      }

      const first = await repository.comments.listForSubmission({ submissionId, limit: 2 });
      expect(first.comments.map((row) => row.id)).toEqual(['cmt_0003', 'cmt_0002']);
      expect(first.nextCursor).toMatch(/^cur_[0-9A-Z]{4,26}$/);

      const second = await repository.comments.listForSubmission({
        submissionId,
        ...(first.nextCursor === null ? {} : { cursor: first.nextCursor }),
        limit: 2,
      });
      expect(second.comments.map((row) => row.id)).toEqual(['cmt_0001']);
      expect(second.nextCursor).toBeNull();

      // A cursor that is not this read's own is ignored rather than failing the page.
      const unscoped = await repository.comments.listForSubmission({
        submissionId,
        cursor: 'cur_zzzz',
        limit: 2,
      });
      expect(unscoped.comments).toHaveLength(2);
    } finally {
      await database.dispose();
    }
  });

  it('lists every rule, retired included, and resolves one by identifier', async () => {
    const database = await createTestDatabase();
    try {
      const repository = createDiscourseRepository(database.db);
      await database.db.insert(rule).values([
        {
          id: 'rul_0001',
          code: 'R-01',
          title: 'Abuse and threats',
          text: 'Do not abuse or threaten a person.',
          active: true,
          createdAt: T0,
        },
        {
          id: 'rul_0002',
          code: 'R-02',
          title: 'Unverified allegations',
          text: 'Do not allege wrongdoing against a named person without evidence.',
          active: false,
          createdAt: '2026-02-01T09:00:00Z',
        },
      ]);

      expect((await repository.rules.list()).map((row) => row.id)).toEqual([
        'rul_0001',
        'rul_0002',
      ]);
      expect(await repository.rules.findById('rul_0002')).toMatchObject({
        code: 'R-02',
        active: false,
      });
      expect(await repository.rules.findById('rul_0999')).toBeNull();
    } finally {
      await database.dispose();
    }
  });

  it('lists open removals earliest first and leaves a decided one out', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const moderatorId = await createStaffUser(database.db, { role: 'moderator' });
      const submissionId = await createSubmission(database.db, { authorId, wardId });
      const repository = createDiscourseRepository(database.db);

      for (const id of ['cmt_0001', 'cmt_0002', 'cmt_0003']) {
        await database.db.insert(comment).values({
          id,
          submissionId,
          authorId,
          body: `Removed comment ${id}.`,
          status: 'removed',
          routingFlag: null,
          createdAt: T0,
        });
      }
      await database.db.insert(rule).values({
        id: 'rul_0001',
        code: 'R-02',
        title: 'Unverified allegations',
        text: 'Do not allege wrongdoing against a named person without evidence.',
        active: true,
        createdAt: T0,
      });
      await database.db.insert(moderationAction).values([
        {
          id: 'mda_0001',
          commentId: 'cmt_0001',
          moderatorId,
          action: 'remove',
          ruleId: 'rul_0001',
          reason: 'Cites a rule.',
          reviewStatus: 'open',
          assignedReviewerId: null,
          reviewerId: null,
          reviewReason: null,
          reviewedAt: null,
          occurredAt: '2026-02-10T11:00:00Z',
        },
        {
          id: 'mda_0002',
          commentId: 'cmt_0002',
          moderatorId,
          action: 'remove',
          ruleId: 'rul_0001',
          reason: 'A second removal.',
          reviewStatus: 'open',
          assignedReviewerId: null,
          reviewerId: null,
          reviewReason: null,
          reviewedAt: null,
          occurredAt: '2026-02-10T09:00:00Z',
        },
        {
          id: 'mda_0003',
          commentId: 'cmt_0003',
          moderatorId,
          action: 'remove',
          ruleId: 'rul_0001',
          reason: 'Already reviewed.',
          reviewStatus: 'upheld',
          assignedReviewerId: null,
          reviewerId: moderatorId,
          reviewReason: 'The removal stands.',
          reviewedAt: '2026-02-11T09:00:00Z',
          occurredAt: '2026-02-10T08:00:00Z',
        },
      ]);

      const removals = await repository.moderationActions.listOpen();
      expect(removals.map((row) => row.id)).toEqual(['mda_0002', 'mda_0001']);
      expect(removals[0]?.ruleId).toBe('rul_0001');
    } finally {
      await database.dispose();
    }
  });

  it('attaches the advisory label without changing the status', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const submissionId = await createSubmission(database.db, { authorId, wardId });
      const repository = createDiscourseRepository(database.db);

      await repository.comments.create({
        id: 'cmt_0001',
        submissionId,
        authorId,
        body: 'A comment that arrives without a label.',
        status: 'published',
        createdAt: T0,
      });

      const updated = await repository.comments.attachRoutingFlag({
        commentId: 'cmt_0001',
        routingFlag: 'abuse_or_threat',
      });
      expect(updated).toMatchObject({ status: 'published', routingFlag: 'abuse_or_threat' });
      expect(
        await repository.comments.attachRoutingFlag({
          commentId: 'cmt_0999',
          routingFlag: 'spam',
        }),
      ).toBeNull();
    } finally {
      await database.dispose();
    }
  });

  it('reads the open legal hold and derives its review date', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const moderatorId = await createStaffUser(database.db, { role: 'moderator' });
      const submissionId = await createSubmission(database.db, { authorId, wardId });
      const repository = createDiscourseRepository(database.db);

      await database.db.insert(comment).values({
        id: 'cmt_0001',
        submissionId,
        authorId,
        body: 'A comment under a legal hold.',
        status: 'held_for_legal',
        routingFlag: null,
        createdAt: T0,
      });
      await database.db.insert(legalReview).values({
        id: 'lrv_0001',
        submissionId: null,
        commentId: 'cmt_0001',
        requestedById: moderatorId,
        reason: 'Comment names a company and repeats an unverified allegation.',
        status: 'open',
        reviewerId: null,
        outcomeReason: null,
        publicNote: null,
        requestedAt: '2026-02-10T09:00:00Z',
        decidedAt: null,
      });

      expect(await repository.legalReviews.findOpenForComment('cmt_0001')).toEqual({
        reviewId: 'lrv_0001',
        reviewAt: '2026-03-12T09:00:00Z',
      });
      expect(await repository.legalReviews.findOpenForComment('cmt_0999')).toBeNull();

      // A date the reviewer recorded is what the withdrawal and legal-hold reads report (`#226`).
      await database.db
        .update(legalReview)
        .set({ reviewAt: '2026-02-20T09:00:00Z' })
        .where(eq(legalReview.id, 'lrv_0001'));
      expect(await repository.legalReviews.findOpenForComment('cmt_0001')).toEqual({
        reviewId: 'lrv_0001',
        reviewAt: '2026-02-20T09:00:00Z',
      });

      await database.db
        .update(legalReview)
        .set({
          status: 'cleared',
          reviewerId: moderatorId,
          outcomeReason: 'No exposure.',
          decidedAt: '2026-02-11T09:00:00Z',
        })
        .where(eq(legalReview.id, 'lrv_0001'));
      expect(await repository.legalReviews.findOpenForComment('cmt_0001')).toBeNull();
    } finally {
      await database.dispose();
    }
  });

  it('opens the case a named declaration creates', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const submissionId = await createSubmission(database.db, { authorId, wardId });
      const repository = createDiscourseRepository(database.db);

      await repository.comments.create({
        id: 'cmt_0001',
        submissionId,
        authorId,
        body: 'The contractor named in the notice has not started the work.',
        status: 'held_for_legal',
        createdAt: T0,
      });

      const reviewId = await repository.legalReviews.openForCommentDeclaration({
        reviewId: testId('lrv'),
        commentId: 'cmt_0001',
        requestedById: authorId,
        reason: 'The comment names a company.',
        requestedAt: '2026-02-10T09:00:00Z',
      });
      expect(await repository.legalReviews.findOpenForComment('cmt_0001')).toEqual({
        reviewId,
        reviewAt: '2026-03-12T09:00:00Z',
      });

      const rows = await database.db
        .select({ status: legalReview.status, submissionId: legalReview.submissionId })
        .from(legalReview)
        .where(eq(legalReview.id, reviewId));
      expect(rows[0]).toEqual({ status: 'open', submissionId: null });
    } finally {
      await database.dispose();
    }
  });

  it('leaves the stored submission status readable for the boundary', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const submissionId = await createSubmission(database.db, {
        authorId,
        wardId,
        status: 'withdrawn',
      });
      const repository = createDiscourseRepository(database.db);
      expect((await repository.submissions.findById(submissionId))?.status).toBe('withdrawn');

      const row = await database.db
        .select({ status: submission.status })
        .from(submission)
        .where(eq(submission.id, submissionId));
      expect(row[0]?.status).toBe('withdrawn');
    } finally {
      await database.dispose();
    }
  });
});
