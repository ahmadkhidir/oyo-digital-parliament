/**
 * `C-020` comment withdrawal by the author (`FEAT-006`).
 */
import { describe, expect, it } from 'vitest';
import { withdrawComment } from './withdraw-comment.ts';
import { createDiscourseHarness, fakeComment, fakeCommentSubmission } from '../fakes.ts';
import type { DiscourseCaller } from '../entities.ts';

const caller: DiscourseCaller = { kind: 'member', memberId: 'mbr_MEMBER1' };
const submission = fakeCommentSubmission({ id: 'sub_0001', reference: 'ODP-004821' });
const comment = fakeComment({
  id: 'cmt_0001',
  submissionId: 'sub_0001',
  authorId: 'mbr_MEMBER1',
});

describe('withdrawComment', () => {
  it('marks the row withdrawn, keeps its text and counts the replies that remain', async () => {
    const fakes = createDiscourseHarness({
      submissions: [submission],
      comments: [
        comment,
        fakeComment({
          id: 'cmt_0002',
          submissionId: 'sub_0001',
          authorId: 'mbr_OTHER',
          createdAt: '2026-11-18T10:00:00Z',
        }),
      ],
    });

    const result = await withdrawComment(caller, fakes.ports, { commentId: 'cmt_0001' });

    expect(result).toEqual({
      ok: true,
      comment: { id: 'cmt_0001', status: 'withdrawn' },
      repliesRetained: 1,
    });
    expect(fakes.comments).toHaveLength(2);
    expect(fakes.comments[0]).toMatchObject({ status: 'withdrawn', body: comment.body });
    expect(fakes.audit).toHaveLength(1);
    expect(fakes.audit[0]).toMatchObject({
      actorId: 'mbr_MEMBER1',
      actorRole: 'member',
      action: 'comment.withdrawn',
      entityType: 'Comment',
      entityId: 'cmt_0001',
      reason: 'WITHDRAWN_BY_AUTHOR',
    });
    expect(fakes.invalidations).toEqual([{ family: 'public_page', scopeId: 'ODP-004821' }]);
  });

  it('refuses another member and an already withdrawn or removed comment', async () => {
    const other = createDiscourseHarness({ submissions: [submission], comments: [comment] });
    expect(
      await withdrawComment({ kind: 'member', memberId: 'mbr_OTHER' }, other.ports, {
        commentId: 'cmt_0001',
      }),
    ).toMatchObject({
      ok: false,
      code: 'FORBIDDEN_ROLE',
      cause: 'COMMENT_OWNED_BY_ANOTHER_MEMBER',
    });

    const withdrawn = createDiscourseHarness({
      submissions: [submission],
      comments: [{ ...comment, status: 'withdrawn' }],
    });
    expect(await withdrawComment(caller, withdrawn.ports, { commentId: 'cmt_0001' })).toMatchObject(
      {
        ok: false,
        code: 'CONFLICT_ALREADY_DECIDED',
        cause: 'COMMENT_ALREADY_WITHDRAWN',
      },
    );

    const removed = createDiscourseHarness({
      submissions: [submission],
      comments: [{ ...comment, status: 'removed' }],
    });
    expect(await withdrawComment(caller, removed.ports, { commentId: 'cmt_0001' })).toMatchObject({
      ok: false,
      code: 'CONFLICT_ALREADY_DECIDED',
      cause: 'COMMENT_REMOVED',
    });
  });

  it('refuses a comment under an open legal review and returns its review date', async () => {
    const fakes = createDiscourseHarness({
      submissions: [submission],
      comments: [{ ...comment, status: 'held_for_legal' }],
      legalHolds: {
        cmt_0001: { reviewId: 'lrv_0001', reviewAt: '2026-12-18T09:00:00Z' },
      },
    });

    expect(await withdrawComment(caller, fakes.ports, { commentId: 'cmt_0001' })).toMatchObject({
      ok: false,
      code: 'LEGAL_HOLD',
      cause: 'COMMENT_UNDER_LEGAL_REVIEW',
      meta: { reviewDate: '2026-12-18T09:00:00Z' },
    });
  });

  it('answers NOT_FOUND and refuses a malformed identifier', async () => {
    const fakes = createDiscourseHarness({ submissions: [submission] });
    expect(await withdrawComment(caller, fakes.ports, { commentId: 'cmt_9999' })).toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
      cause: 'COMMENT_NOT_FOUND',
    });
    expect(await withdrawComment(caller, fakes.ports, { commentId: 'cmt_1' })).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      cause: 'COMMENT_IDENTIFIER_INVALID',
    });
  });

  it('fails the withdrawal when the audit append fails', async () => {
    const fakes = createDiscourseHarness({
      submissions: [submission],
      comments: [comment],
      auditUnavailable: true,
    });
    expect(await withdrawComment(caller, fakes.ports, { commentId: 'cmt_0001' })).toMatchObject({
      ok: false,
      code: 'SERVICE_DEGRADED',
      cause: 'AUDIT_APPEND_FAILED',
    });
  });

  it('replays the recorded answer for the same key', async () => {
    const fakes = createDiscourseHarness({ submissions: [submission], comments: [comment] });
    const key = 'c1a2b3c4-d5e6-4f70-8a9b-0c1d2e3f4a5b';

    const first = await withdrawComment(caller, fakes.ports, {
      commentId: 'cmt_0001',
      idempotencyKey: key,
    });
    const replay = await withdrawComment(caller, fakes.ports, {
      commentId: 'cmt_0001',
      idempotencyKey: key,
    });
    expect(replay).toEqual(first);
    expect(fakes.audit).toHaveLength(1);
  });

  it('needs a member session', async () => {
    const fakes = createDiscourseHarness({ submissions: [submission], comments: [comment] });
    expect(
      await withdrawComment({ kind: 'public' }, fakes.ports, { commentId: 'cmt_0001' }),
    ).toMatchObject({ ok: false, code: 'UNAUTHENTICATED' });
  });
});
