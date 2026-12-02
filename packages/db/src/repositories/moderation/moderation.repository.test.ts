/**
 * The moderation repository (`C-049` to `C-053`; `FEAT-011`).
 *
 * Proves the database half of the review rules: a queue case is an open removal on a comment that is
 * still removed, the header counts agree with the rows, a moderator's own log is scoped to them, the
 * action and the comment status commit together (including inside a caller's transaction), a decision
 * moves the case and the comment, and an appeal reads the removal it concerns.
 */
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createModerationRepository } from './moderation.repository.ts';
import { appeal } from '../../schema/appeal.ts';
import { comment } from '../../schema/comment.ts';
import { legalReview } from '../../schema/legal-review.ts';
import { moderationAction } from '../../schema/moderation-action.ts';
import { rule } from '../../schema/rule.ts';
import {
  createMember,
  createStaffUser,
  createSubmission,
  createTestDatabase,
  createWard,
  T0,
  withTestTransaction,
} from '../../testing/index.ts';
import type { TestDatabaseClient } from '../../testing/index.ts';

const AT = '2026-02-10T09:00:00Z';

interface Fixture {
  readonly submissionId: string;
  readonly authorId: string;
  readonly moderatorId: string;
  readonly reviewerId: string;
}

/** A ward, a member, two staff members and one submission: the minimum a case needs. */
async function fixture(db: TestDatabaseClient): Promise<Fixture> {
  const wardId = await createWard(db, {});
  const authorId = await createMember(db, { wardId });
  const submissionId = await createSubmission(db, { authorId, wardId });
  const moderatorId = await createStaffUser(db, { fullName: 'M. Ojo', role: 'moderator' });
  const reviewerId = await createStaffUser(db, {
    fullName: 'A. Balogun',
    role: 'external_reviewer',
  });
  return { submissionId, authorId, moderatorId, reviewerId };
}

/** Inserts one published comment with a fixed instant. */
async function addComment(
  db: TestDatabaseClient,
  input: {
    readonly id: string;
    readonly submissionId: string;
    readonly authorId: string;
    readonly status: 'published' | 'removed' | 'held_for_legal' | 'restored' | 'withdrawn';
    readonly createdAt?: string;
  },
): Promise<void> {
  await db.insert(comment).values({
    id: input.id,
    submissionId: input.submissionId,
    authorId: input.authorId,
    body: `Comment ${input.id} on the record.`,
    status: input.status,
    routingFlag: null,
    createdAt: input.createdAt ?? T0,
  });
}

/** Inserts one rule both a removal and the queue can cite. */
async function addRule(db: TestDatabaseClient, id = 'rul_0001'): Promise<string> {
  await db.insert(rule).values({
    id,
    code: 'R-02',
    title: 'Unverified allegations',
    text: 'Do not allege wrongdoing against a named person without evidence.',
    active: true,
    createdAt: T0,
  });
  return id;
}

describe('moderation repository', () => {
  it('queues open removals on removed comments and keeps the header counts honest', async () => {
    const database = await createTestDatabase();
    try {
      const { submissionId, authorId, moderatorId } = await fixture(database.db);
      const ruleId = await addRule(database.db);
      const repository = createModerationRepository(database.db);

      await addComment(database.db, {
        id: 'cmt_0001',
        submissionId,
        authorId,
        status: 'removed',
      });
      await addComment(database.db, {
        id: 'cmt_0002',
        submissionId,
        authorId,
        status: 'held_for_legal',
      });
      await addComment(database.db, {
        id: 'cmt_0003',
        submissionId,
        authorId,
        status: 'restored',
      });
      await addComment(database.db, {
        id: 'cmt_0004',
        submissionId,
        authorId,
        status: 'removed',
      });
      await addComment(database.db, {
        id: 'cmt_0005',
        submissionId,
        authorId,
        status: 'removed',
      });
      await database.db.insert(moderationAction).values([
        {
          id: 'mda_0001',
          commentId: 'cmt_0001',
          moderatorId,
          action: 'remove',
          ruleId,
          reason: 'Names a company without evidence.',
          reviewStatus: 'open',
          assignedReviewerId: null,
          reviewerId: null,
          reviewReason: null,
          reviewedAt: null,
          occurredAt: '2026-02-01T09:00:00Z',
        },
        {
          id: 'mda_0002',
          commentId: 'cmt_0002',
          moderatorId,
          action: 'remove',
          ruleId,
          reason: 'Held for legal review, so not a removal case.',
          reviewStatus: 'open',
          assignedReviewerId: null,
          reviewerId: null,
          reviewReason: null,
          reviewedAt: null,
          occurredAt: '2026-02-02T09:00:00Z',
        },
        {
          id: 'mda_0003',
          commentId: 'cmt_0004',
          moderatorId,
          action: 'remove',
          ruleId,
          reason: 'Upheld already.',
          reviewStatus: 'upheld',
          assignedReviewerId: null,
          reviewerId: moderatorId,
          reviewReason: 'The removal stands.',
          reviewedAt: '2026-02-04T09:00:00Z',
          occurredAt: '2026-02-03T09:00:00Z',
        },
        {
          id: 'mda_0004',
          commentId: 'cmt_0003',
          moderatorId,
          action: 'restore',
          ruleId: null,
          reason: 'Restored by the campaign.',
          reviewStatus: 'not_reviewable',
          assignedReviewerId: null,
          reviewerId: null,
          reviewReason: null,
          reviewedAt: null,
          occurredAt: '2026-02-04T09:00:00Z',
        },
        {
          id: 'mda_0005',
          commentId: 'cmt_0005',
          moderatorId,
          action: 'remove',
          ruleId,
          reason: 'A fresh removal.',
          reviewStatus: 'open',
          assignedReviewerId: null,
          reviewerId: null,
          reviewReason: null,
          reviewedAt: null,
          occurredAt: '2026-02-06T09:00:00Z',
        },
      ]);

      const open = await repository.moderationActions.readQueue({
        includeDecided: false,
        limit: 20,
        at: AT,
      });
      expect(open.cases.map((row) => row.moderationAction.id)).toEqual(['mda_0001', 'mda_0005']);
      expect(open.openCount).toBe(2);
      // The five-day window has closed on the first case only; a held comment is never counted.
      expect(open.pastFiveDaysCount).toBe(1);
      expect(open.cases[0]?.rule).toMatchObject({ id: ruleId, code: 'R-02' });
      expect(open.cases[0]?.moderatorDisplayName).toBe('M. Ojo');
      expect(open.cases[0]?.comment.body).toContain('Comment cmt_0001');
      expect(open.cases[0]?.appeal).toBeNull();
      expect(open.nextCursor).toBeNull();

      const decided = await repository.moderationActions.readQueue({
        includeDecided: true,
        limit: 20,
        at: AT,
      });
      // Widening past the open case shows the whole removal log, including a removal whose comment is
      // now held: the queue's open view is what hides it, not the log.
      expect(decided.cases.map((row) => row.moderationAction.id)).toEqual([
        'mda_0001',
        'mda_0002',
        'mda_0003',
        'mda_0005',
      ]);
      expect(decided.openCount).toBe(2);

      const scoped = await repository.moderationActions.readQueue({
        includeDecided: false,
        moderatorId: moderatorId,
        limit: 20,
        at: AT,
      });
      expect(scoped.cases).toHaveLength(2);

      const upheld = await repository.moderationActions.readQueue({
        reviewStatus: 'upheld',
        includeDecided: true,
        limit: 20,
        at: AT,
      });
      expect(upheld.cases.map((row) => row.moderationAction.id)).toEqual(['mda_0003']);
      // A status filter narrows the rows, never the outstanding count (`C-049`).
      expect(upheld.openCount).toBe(2);
    } finally {
      await database.dispose();
    }
  });

  it('pages the queue by the five-day window without repeating a case', async () => {
    const database = await createTestDatabase();
    try {
      const { submissionId, authorId, moderatorId } = await fixture(database.db);
      const ruleId = await addRule(database.db);
      const repository = createModerationRepository(database.db);

      for (const id of ['cmt_0001', 'cmt_0002']) {
        await addComment(database.db, { id, submissionId, authorId, status: 'removed' });
      }
      await database.db.insert(moderationAction).values([
        {
          id: 'mda_0001',
          commentId: 'cmt_0001',
          moderatorId,
          action: 'remove',
          ruleId,
          reason: 'First removal.',
          reviewStatus: 'open',
          assignedReviewerId: null,
          reviewerId: null,
          reviewReason: null,
          reviewedAt: null,
          occurredAt: '2026-02-01T09:00:00Z',
        },
        {
          id: 'mda_0002',
          commentId: 'cmt_0002',
          moderatorId,
          action: 'remove',
          ruleId,
          reason: 'Second removal.',
          reviewStatus: 'open',
          assignedReviewerId: null,
          reviewerId: null,
          reviewReason: null,
          reviewedAt: null,
          occurredAt: '2026-02-02T09:00:00Z',
        },
      ]);

      const first = await repository.moderationActions.readQueue({
        includeDecided: false,
        limit: 1,
        at: AT,
      });
      expect(first.cases.map((row) => row.moderationAction.id)).toEqual(['mda_0001']);
      expect(first.nextCursor).toMatch(/^cur_[0-9A-Z]{4,26}$/);

      const second = await repository.moderationActions.readQueue({
        includeDecided: false,
        ...(first.nextCursor === null ? {} : { cursor: first.nextCursor }),
        limit: 1,
        at: AT,
      });
      expect(second.cases.map((row) => row.moderationAction.id)).toEqual(['mda_0002']);
      expect(second.nextCursor).toBeNull();
    } finally {
      await database.dispose();
    }
  });

  it('joins the latest appeal the author raised on the removed comment', async () => {
    const database = await createTestDatabase();
    try {
      const { submissionId, authorId, moderatorId } = await fixture(database.db);
      const ruleId = await addRule(database.db);
      const repository = createModerationRepository(database.db);

      await addComment(database.db, {
        id: 'cmt_0001',
        submissionId,
        authorId,
        status: 'removed',
      });
      await database.db.insert(moderationAction).values({
        id: 'mda_0001',
        commentId: 'cmt_0001',
        moderatorId,
        action: 'remove',
        ruleId,
        reason: 'Names a company without evidence.',
        reviewStatus: 'open',
        assignedReviewerId: null,
        reviewerId: null,
        reviewReason: null,
        reviewedAt: null,
        occurredAt: '2026-02-01T09:00:00Z',
      });
      await database.db.insert(appeal).values([
        {
          id: 'apl_0001',
          commentId: 'cmt_0001',
          memberId: authorId,
          reason: 'The comment named no person.',
          status: 'reversed',
          assignedReviewerId: null,
          reviewerId: moderatorId,
          outcomeReason: 'Reversed.',
          createdAt: '2026-02-02T09:00:00Z',
          decidedAt: '2026-02-03T09:00:00Z',
        },
        {
          id: 'apl_0002',
          commentId: 'cmt_0001',
          memberId: authorId,
          reason: 'The comment criticises the process, not a person.',
          status: 'open',
          assignedReviewerId: null,
          reviewerId: null,
          outcomeReason: null,
          createdAt: '2026-02-04T09:00:00Z',
          decidedAt: null,
        },
      ]);

      const page = await repository.moderationActions.readQueue({
        includeDecided: false,
        limit: 20,
        at: AT,
      });
      expect(page.cases[0]?.appeal).toMatchObject({ id: 'apl_0002', status: 'open' });
    } finally {
      await database.dispose();
    }
  });

  it('writes the action and the comment status as one unit, including a caller transaction', async () => {
    const database = await createTestDatabase();
    try {
      const { submissionId, authorId, moderatorId } = await fixture(database.db);
      const ruleId = await addRule(database.db);
      const repository = createModerationRepository(database.db);

      await addComment(database.db, {
        id: 'cmt_0001',
        submissionId,
        authorId,
        status: 'published',
      });
      await addComment(database.db, {
        id: 'cmt_0002',
        submissionId,
        authorId,
        status: 'published',
      });

      const written = await repository.moderationActions.record({
        id: 'mda_0001',
        commentId: 'cmt_0001',
        moderatorId,
        action: 'remove',
        ruleId,
        reason: 'Names a company without evidence.',
        reviewStatus: 'open',
        occurredAt: '2026-02-01T09:00:00Z',
        resultingCommentStatus: 'removed',
      });
      expect(written.action).toMatchObject({ id: 'mda_0001', reviewStatus: 'open' });
      expect(written.comment).toMatchObject({ id: 'cmt_0001', status: 'removed' });
      expect(await repository.comments.findById('cmt_0001')).toMatchObject({ status: 'removed' });

      // The restore records the reversing action and closes the removal it reverses in one write.
      const restored = await repository.moderationActions.record({
        id: 'mda_0002',
        commentId: 'cmt_0001',
        moderatorId,
        action: 'restore',
        reason: 'Reversed on review.',
        reviewStatus: 'not_reviewable',
        occurredAt: '2026-02-02T09:00:00Z',
        resultingCommentStatus: 'restored',
        resolvesActionId: 'mda_0001',
      });
      expect(restored.comment).toMatchObject({ status: 'restored' });
      expect(await repository.moderationActions.findOpenForComment('cmt_0001')).toBeNull();
      expect((await repository.moderationActions.listForComment('cmt_0001'))[0]).toMatchObject({
        id: 'mda_0001',
        reviewStatus: 'not_reviewable',
      });

      // Inside a caller's transaction, a failure after the write rolls the whole unit back.
      await expect(
        withTestTransaction(database, async (scope) => {
          const inner = createModerationRepository(scope);
          await inner.moderationActions.record({
            id: 'mda_0003',
            commentId: 'cmt_0002',
            moderatorId,
            action: 'remove',
            ruleId,
            reason: 'Rolled back.',
            reviewStatus: 'open',
            occurredAt: '2026-02-03T09:00:00Z',
            resultingCommentStatus: 'removed',
          });
          throw new Error('the caller failed after the write');
        }),
      ).rejects.toThrow('the caller failed after the write');

      expect(await repository.moderationActions.findOpenForComment('cmt_0002')).toBeNull();
      expect(await repository.comments.findById('cmt_0002')).toMatchObject({ status: 'published' });
    } finally {
      await database.dispose();
    }
  });

  it('records a reviewer decision and refuses a case that is not open', async () => {
    const database = await createTestDatabase();
    try {
      const { submissionId, authorId, moderatorId, reviewerId } = await fixture(database.db);
      const ruleId = await addRule(database.db);
      const repository = createModerationRepository(database.db);

      await addComment(database.db, {
        id: 'cmt_0001',
        submissionId,
        authorId,
        status: 'removed',
      });
      await repository.moderationActions.record({
        id: 'mda_0001',
        commentId: 'cmt_0001',
        moderatorId,
        action: 'remove',
        ruleId,
        reason: 'Names a company without evidence.',
        reviewStatus: 'open',
        occurredAt: '2026-02-01T09:00:00Z',
        resultingCommentStatus: 'removed',
      });

      const reviewed = await repository.moderationActions.recordReview({
        actionId: 'mda_0001',
        reviewStatus: 'reversed',
        reviewerId,
        reviewReason: 'The comment criticises a process and names no person.',
        reviewedAt: '2026-02-03T09:00:00Z',
        resultingCommentStatus: 'restored',
      });
      expect(reviewed.action).toMatchObject({
        reviewStatus: 'reversed',
        reviewerId,
        reviewedAt: '2026-02-03T09:00:00Z',
      });
      expect(reviewed.comment).toMatchObject({ status: 'restored' });

      await expect(
        repository.moderationActions.recordReview({
          actionId: 'mda_0001',
          reviewStatus: 'upheld',
          reviewerId,
          reviewReason: 'Second decision.',
          reviewedAt: '2026-02-04T09:00:00Z',
        }),
      ).rejects.toThrow('not open');
    } finally {
      await database.dispose();
    }
  });

  it('moves an open case to a second reviewer without deciding it', async () => {
    const database = await createTestDatabase();
    try {
      const { submissionId, authorId, moderatorId, reviewerId } = await fixture(database.db);
      const secondReviewer = await createStaffUser(database.db, {
        fullName: 'B. Adeyemi',
        role: 'external_reviewer',
      });
      const ruleId = await addRule(database.db);
      const repository = createModerationRepository(database.db);

      await addComment(database.db, {
        id: 'cmt_0001',
        submissionId,
        authorId,
        status: 'removed',
      });
      await repository.moderationActions.record({
        id: 'mda_0001',
        commentId: 'cmt_0001',
        moderatorId,
        action: 'remove',
        ruleId,
        reason: 'Names a company without evidence.',
        reviewStatus: 'open',
        occurredAt: '2026-02-01T09:00:00Z',
        resultingCommentStatus: 'removed',
      });

      const assigned = await repository.moderationActions.assign({
        actionId: 'mda_0001',
        assignedReviewerId: secondReviewer,
      });
      expect(assigned).toMatchObject({
        assignedReviewerId: secondReviewer,
        reviewStatus: 'open',
      });
      expect(assigned.reviewerId).toBeUndefined();
      expect(await repository.moderationActions.findOpenForComment('cmt_0001')).not.toBeNull();
      expect(reviewerId).not.toBe(secondReviewer);
    } finally {
      await database.dispose();
    }
  });

  it('creates, lists, decides and reassigns an appeal', async () => {
    const database = await createTestDatabase();
    try {
      const { submissionId, authorId, reviewerId } = await fixture(database.db);
      const secondReviewer = await createStaffUser(database.db, {
        fullName: 'B. Adeyemi',
        role: 'external_reviewer',
      });
      const repository = createModerationRepository(database.db);

      await addComment(database.db, {
        id: 'cmt_0001',
        submissionId,
        authorId,
        status: 'removed',
      });

      const created = await repository.appeals.create({
        id: 'apl_0001',
        commentId: 'cmt_0001',
        memberId: authorId,
        reason: 'The comment criticises the process and names no person.',
        status: 'open',
        createdAt: '2026-02-02T09:00:00Z',
      });
      expect(created).toMatchObject({ id: 'apl_0001', status: 'open' });
      expect(created.assignedReviewerId).toBeUndefined();
      expect(await repository.appeals.findById('apl_0001')).toEqual(created);
      expect(await repository.appeals.findById('apl_0999')).toBeNull();

      await repository.appeals.create({
        id: 'apl_0002',
        commentId: 'cmt_0001',
        memberId: authorId,
        reason: 'A second challenge.',
        status: 'open',
        createdAt: '2026-02-03T09:00:00Z',
      });
      expect((await repository.appeals.listForComment('cmt_0001')).map((row) => row.id)).toEqual([
        'apl_0001',
        'apl_0002',
      ]);

      const decided = await repository.appeals.decide({
        appealId: 'apl_0002',
        status: 'reversed',
        reviewerId,
        outcomeReason: 'The removal did not stand.',
        decidedAt: '2026-02-04T09:00:00Z',
      });
      expect(decided).toMatchObject({
        status: 'reversed',
        reviewerId,
        decidedAt: '2026-02-04T09:00:00Z',
      });

      const reassigned = await repository.appeals.reassign({
        appealId: 'apl_0001',
        assignedReviewerId: secondReviewer,
      });
      expect(reassigned).toMatchObject({
        status: 'reassigned',
        assignedReviewerId: secondReviewer,
      });
    } finally {
      await database.dispose();
    }
  });

  it('reads the appeal queue with the removal it concerns and the overdue count', async () => {
    const database = await createTestDatabase();
    try {
      const { submissionId, authorId, moderatorId } = await fixture(database.db);
      const ruleId = await addRule(database.db);
      const repository = createModerationRepository(database.db);

      await addComment(database.db, {
        id: 'cmt_0001',
        submissionId,
        authorId,
        status: 'removed',
      });
      await addComment(database.db, {
        id: 'cmt_0002',
        submissionId,
        authorId,
        status: 'removed',
      });
      await database.db.insert(moderationAction).values([
        {
          id: 'mda_0001',
          commentId: 'cmt_0001',
          moderatorId,
          action: 'remove',
          ruleId,
          reason: 'Still open.',
          reviewStatus: 'open',
          assignedReviewerId: null,
          reviewerId: null,
          reviewReason: null,
          reviewedAt: null,
          occurredAt: '2026-02-01T09:00:00Z',
        },
        {
          id: 'mda_0002',
          commentId: 'cmt_0002',
          moderatorId,
          action: 'remove',
          ruleId,
          reason: 'Upheld.',
          reviewStatus: 'upheld',
          assignedReviewerId: null,
          reviewerId: moderatorId,
          reviewReason: 'The removal stands.',
          reviewedAt: '2026-02-02T09:00:00Z',
          occurredAt: '2026-02-01T09:00:00Z',
        },
      ]);
      await database.db.insert(appeal).values([
        {
          id: 'apl_0001',
          commentId: 'cmt_0001',
          memberId: authorId,
          reason: 'Names no person.',
          status: 'open',
          assignedReviewerId: null,
          reviewerId: null,
          outcomeReason: null,
          createdAt: '2026-02-01T09:00:00Z',
          decidedAt: null,
        },
        {
          id: 'apl_0002',
          commentId: 'cmt_0002',
          memberId: authorId,
          reason: 'Decided already.',
          status: 'upheld',
          assignedReviewerId: null,
          reviewerId: moderatorId,
          outcomeReason: 'The removal stands.',
          createdAt: '2026-02-02T09:00:00Z',
          decidedAt: '2026-02-03T09:00:00Z',
        },
        {
          id: 'apl_0003',
          commentId: 'cmt_0001',
          memberId: authorId,
          reason: 'Moved to another reviewer.',
          status: 'reassigned',
          assignedReviewerId: moderatorId,
          reviewerId: null,
          outcomeReason: null,
          createdAt: '2026-02-01T10:00:00Z',
          decidedAt: null,
        },
        {
          id: 'apl_0004',
          commentId: 'cmt_0001',
          memberId: authorId,
          reason: 'Raised inside the window.',
          status: 'open',
          assignedReviewerId: null,
          reviewerId: null,
          outcomeReason: null,
          createdAt: '2026-02-08T09:00:00Z',
          decidedAt: null,
        },
      ]);

      const page = await repository.appeals.readQueue({ limit: 20, at: AT });
      expect(page.appeals.map((row) => row.appeal.id)).toEqual([
        'apl_0001',
        'apl_0003',
        'apl_0002',
        'apl_0004',
      ]);
      // Two live appeals are past the five-day window; the upheld one owes nothing.
      expect(page.overdueCount).toBe(2);
      expect(page.appeals[0]?.moderationAction).toEqual({
        ruleCode: 'R-02',
        occurredAt: '2026-02-01T09:00:00Z',
      });
      // The upheld removal is no longer open, so its appeal carries no action row.
      expect(page.appeals[2]?.moderationAction).toBeNull();

      const openOnly = await repository.appeals.readQueue({ status: 'open', limit: 20, at: AT });
      expect(openOnly.appeals.map((row) => row.appeal.id)).toEqual(['apl_0001', 'apl_0004']);

      const first = await repository.appeals.readQueue({ limit: 1, at: AT });
      expect(first.appeals.map((row) => row.appeal.id)).toEqual(['apl_0001']);
      const second = await repository.appeals.readQueue({
        ...(first.nextCursor === null ? {} : { cursor: first.nextCursor }),
        limit: 1,
        at: AT,
      });
      expect(second.appeals.map((row) => row.appeal.id)).toEqual(['apl_0003']);
    } finally {
      await database.dispose();
    }
  });

  it('opens and releases the legal case a hold creates', async () => {
    const database = await createTestDatabase();
    try {
      const { submissionId, authorId, moderatorId } = await fixture(database.db);
      const repository = createModerationRepository(database.db);

      await addComment(database.db, {
        id: 'cmt_0001',
        submissionId,
        authorId,
        status: 'held_for_legal',
      });

      const reviewId = await repository.legalReviews.open({
        reviewId: 'lrv_0001',
        commentId: 'cmt_0001',
        requestedById: moderatorId,
        reason: 'HELD_FOR_LEGAL_BY_MODERATOR',
        requestedAt: '2026-02-10T09:00:00Z',
      });
      expect(reviewId).toBe('lrv_0001');
      expect(await repository.legalReviews.findOpenForComment('cmt_0001')).toEqual({
        reviewId: 'lrv_0001',
        reviewAt: '2026-03-12T09:00:00Z',
      });

      // A date the reviewer recorded is what the moderation read reports (`#226`).
      await database.db
        .update(legalReview)
        .set({ reviewAt: '2026-02-20T09:00:00Z' })
        .where(eq(legalReview.id, 'lrv_0001'));
      expect(await repository.legalReviews.findOpenForComment('cmt_0001')).toEqual({
        reviewId: 'lrv_0001',
        reviewAt: '2026-02-20T09:00:00Z',
      });

      await repository.legalReviews.release({
        reviewId: 'lrv_0001',
        commentId: 'cmt_0001',
        releasedById: moderatorId,
        releasedAt: '2026-02-11T09:00:00Z',
      });
      expect(await repository.legalReviews.findOpenForComment('cmt_0001')).toBeNull();

      const rows = await database.db
        .select({
          status: legalReview.status,
          reviewerId: legalReview.reviewerId,
          decidedAt: legalReview.decidedAt,
        })
        .from(legalReview)
        .where(eq(legalReview.id, 'lrv_0001'));
      expect(rows[0]).toEqual({
        status: 'cleared',
        reviewerId: moderatorId,
        decidedAt: '2026-02-11T09:00:00Z',
      });

      await expect(
        repository.legalReviews.release({
          reviewId: 'lrv_0001',
          commentId: 'cmt_0001',
          releasedById: moderatorId,
          releasedAt: '2026-02-12T09:00:00Z',
        }),
      ).rejects.toThrow('not open');
    } finally {
      await database.dispose();
    }
  });

  it('reads the comment, the rule and the submission a case names', async () => {
    const database = await createTestDatabase();
    try {
      const { submissionId, authorId } = await fixture(database.db);
      const ruleId = await addRule(database.db);
      const repository = createModerationRepository(database.db);

      await addComment(database.db, {
        id: 'cmt_0001',
        submissionId,
        authorId,
        status: 'removed',
      });

      expect(await repository.comments.findById('cmt_0001')).toMatchObject({
        status: 'removed',
        authorId,
      });
      expect(await repository.comments.findById('cmt_0999')).toBeNull();
      expect(await repository.rules.findById(ruleId)).toMatchObject({ code: 'R-02' });

      const found = await repository.submissions.findById(submissionId);
      expect(found).toMatchObject({ id: submissionId, reference: expect.any(String) });
      expect(found).not.toHaveProperty('authorId');
      expect(await repository.submissions.findById('sub_0999')).toBeNull();
    } finally {
      await database.dispose();
    }
  });
});
