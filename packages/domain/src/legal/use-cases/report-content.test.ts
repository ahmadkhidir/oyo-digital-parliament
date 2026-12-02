/**
 * `C-022` content report submission (`FEAT-014`, `EVT-043`).
 */
import { describe, expect, it } from 'vitest';
import { reportContent } from './report-content.ts';
import {
  createLegalHarness,
  fakeCommentItem,
  fakeLegalReview,
  fakeSubmissionItem,
} from '../fakes.ts';
import type { LegalCaller } from '../entities.ts';

const member: LegalCaller = { kind: 'member', memberId: 'mbr_0001' };
const submission = fakeSubmissionItem({
  id: 'sub_0001',
  reference: 'ODP-004821',
  authorId: 'mbr_0002',
});
const comment = fakeCommentItem({
  id: 'cmt_0001',
  submissionId: 'sub_0001',
  authorId: 'mbr_0002',
});
const reason = 'This names a company and accuses it of fraud without evidence.';

describe('reportContent: a submission', () => {
  it('raises an open case and changes nothing about the item', async () => {
    const fakes = createLegalHarness({ submissions: [submission] });

    const result = await reportContent(member, fakes.ports, {
      submissionId: 'sub_0001',
      reason,
    });

    expect(result).toMatchObject({
      ok: true,
      legalReview: {
        submissionId: 'sub_0001',
        commentId: null,
        requestedById: 'mbr_0001',
        reason,
        status: 'open',
        requestedAt: '2026-11-18T09:00:00Z',
      },
    });
    expect(fakes.reviews[0]).toMatchObject({
      status: 'open',
      submissionId: 'sub_0001',
      reviewAt: '2026-12-18T09:00:00Z',
    });
    // A report never changes the item's status, visibility or count (`C-022`).
    expect(fakes.submissions[0]?.status).toBe('awaiting_decision');
    expect(fakes.audit).toHaveLength(1);
    expect(fakes.audit[0]).toMatchObject({
      actorId: 'mbr_0001',
      actorRole: 'member',
      action: 'legal.review_requested',
      entityType: 'LegalReview',
      entityId: fakes.reviews[0]?.id,
    });
    expect(fakes.analytics).toEqual([
      {
        name: 'legal_review_requested',
        properties: { case_type: 'submission', source: 'report' },
        subject: { kind: 'member', memberId: 'mbr_0001' },
      },
    ]);
    expect(fakes.notices).toEqual([]);
    expect(fakes.invalidations).toEqual([]);
    expect(fakes.rateLimitCalls).toEqual([
      { bucket: 'content_report', subject: { kind: 'member', value: 'mbr_0001' } },
    ]);
  });

  it('raises a case for a comment and names the case type on the event', async () => {
    const fakes = createLegalHarness({ submissions: [submission], comments: [comment] });

    const result = await reportContent(member, fakes.ports, {
      commentId: 'cmt_0001',
      reason,
    });

    expect(result).toMatchObject({
      ok: true,
      legalReview: { submissionId: null, commentId: 'cmt_0001' },
    });
    expect(fakes.analytics[0]).toMatchObject({
      properties: { case_type: 'comment', source: 'report' },
    });
    expect(fakes.comments[0]?.status).toBe('published');
  });
});

describe('reportContent: refusals', () => {
  it('requires exactly one item', async () => {
    const fakes = createLegalHarness({ submissions: [submission], comments: [comment] });

    expect(
      await reportContent(member, fakes.ports, {
        submissionId: 'sub_0001',
        commentId: 'cmt_0001',
        reason,
      }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { submissionId: 'EXACTLY_ONE_OF', commentId: 'EXACTLY_ONE_OF' },
    });
    expect(await reportContent(member, fakes.ports, { reason })).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { submissionId: 'EXACTLY_ONE_OF', commentId: 'EXACTLY_ONE_OF' },
    });
    expect(
      await reportContent(member, fakes.ports, { submissionId: 'nonsense', reason }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { submissionId: 'PATTERN_MISMATCH' },
    });
    expect(fakes.reviews).toEqual([]);
  });

  it('requires a reason within the schema maximum', async () => {
    const fakes = createLegalHarness({ submissions: [submission] });

    expect(
      await reportContent(member, fakes.ports, { submissionId: 'sub_0001', reason: '   ' }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_FAILED', fields: { reason: 'REQUIRED' } });
    expect(
      await reportContent(member, fakes.ports, {
        submissionId: 'sub_0001',
        reason: 'x'.repeat(1001),
      }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_FAILED', fields: { reason: 'TOO_LONG' } });
  });

  it('answers NOT_FOUND for an item that does not exist', async () => {
    const fakes = createLegalHarness({ submissions: [submission] });

    expect(
      await reportContent(member, fakes.ports, { submissionId: 'sub_9999', reason }),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND', cause: 'SUBMISSION_NOT_FOUND' });
    expect(
      await reportContent(member, fakes.ports, { commentId: 'cmt_9999', reason }),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND', cause: 'COMMENT_NOT_FOUND' });
  });

  it('returns the recorded case to the same member repeating the report', async () => {
    const existing = fakeLegalReview({
      id: 'lrv_0001',
      submissionId: 'sub_0001',
      requestedById: 'mbr_0001',
      reason,
    });
    const fakes = createLegalHarness({ submissions: [submission], legalReviews: [existing] });

    const result = await reportContent(member, fakes.ports, { submissionId: 'sub_0001', reason });

    expect(result).toMatchObject({
      ok: true,
      idempotentReplay: true,
      legalReview: { id: 'lrv_0001' },
    });
    expect(fakes.reviews).toHaveLength(1);
    expect(fakes.audit).toEqual([]);
    expect(fakes.analytics).toEqual([]);
  });

  it('tells a different member the case is already open, with its review date', async () => {
    const existing = fakeLegalReview({
      id: 'lrv_0001',
      submissionId: 'sub_0001',
      requestedById: 'mbr_0099',
      reason: 'Names a person.',
    });
    const fakes = createLegalHarness({ submissions: [submission], legalReviews: [existing] });

    expect(
      await reportContent(member, fakes.ports, { submissionId: 'sub_0001', reason }),
    ).toMatchObject({
      ok: false,
      code: 'LEGAL_HOLD',
      cause: 'CASE_ALREADY_OPEN',
      meta: { existingLegalReviewId: 'lrv_0001', reviewDate: '2026-12-18T09:00:00Z' },
    });
    expect(fakes.reviews).toHaveLength(1);
  });

  it('answers RATE_LIMITED with the wait the limiter names', async () => {
    const fakes = createLegalHarness({
      submissions: [submission],
      rateLimit: { allowed: false, retryAfterSeconds: 90 },
    });

    expect(
      await reportContent(member, fakes.ports, { submissionId: 'sub_0001', reason }),
    ).toMatchObject({
      ok: false,
      code: 'RATE_LIMITED',
      meta: { retryAfterSeconds: 90 },
    });
    expect(fakes.reviews).toEqual([]);
  });

  it('reports a store that cannot answer instead of admitting the report', async () => {
    expect(
      await reportContent(
        member,
        createLegalHarness({ submissions: [submission], reviewStoreUnavailable: true }).ports,
        { submissionId: 'sub_0001', reason },
      ),
    ).toMatchObject({
      ok: false,
      code: 'SERVICE_DEGRADED',
      cause: 'LEGAL_REVIEW_STORE_UNAVAILABLE',
    });
    expect(
      await reportContent(
        member,
        createLegalHarness({ submissions: [submission], rateLimitUnavailable: true }).ports,
        { submissionId: 'sub_0001', reason },
      ),
    ).toMatchObject({ ok: false, code: 'SERVICE_DEGRADED', cause: 'RATE_LIMIT_UNAVAILABLE' });
  });

  it('fails the write when the audit append fails', async () => {
    const fakes = createLegalHarness({ submissions: [submission], auditUnavailable: true });

    expect(
      await reportContent(member, fakes.ports, { submissionId: 'sub_0001', reason }),
    ).toMatchObject({ ok: false, code: 'SERVICE_DEGRADED', cause: 'AUDIT_APPEND_FAILED' });
  });

  it('refuses a caller who is not a member', async () => {
    const fakes = createLegalHarness({ submissions: [submission] });

    expect(
      await reportContent({ kind: 'public' }, fakes.ports, { submissionId: 'sub_0001', reason }),
    ).toMatchObject({
      ok: false,
      code: 'UNAUTHENTICATED',
      cause: 'MEMBER_SESSION_REQUIRED',
      meta: { recoveryPath: '/sign-in' },
    });
    expect(
      await reportContent({ kind: 'staff', staffId: 'stf_MOD1', role: 'moderator' }, fakes.ports, {
        submissionId: 'sub_0001',
        reason,
      }),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN_ROLE', cause: 'MEMBER_SESSION_REQUIRED' });
  });

  it('replays the recorded answer for the same key and refuses a reused one', async () => {
    const fakes = createLegalHarness({ submissions: [submission] });
    const idempotencyKey = '3f0d3f0d-4a4b-4c4d-8e8f-0a1b2c3d4e5f';

    const first = await reportContent(member, fakes.ports, {
      submissionId: 'sub_0001',
      reason,
      idempotencyKey,
    });
    const replay = await reportContent(member, fakes.ports, {
      submissionId: 'sub_0001',
      reason,
      idempotencyKey,
    });

    expect(replay).toEqual(first);
    expect(fakes.reviews).toHaveLength(1);
    expect(fakes.audit).toHaveLength(1);
    expect(
      await reportContent(member, fakes.ports, {
        submissionId: 'sub_0001',
        reason: 'A different reason for the same key.',
        idempotencyKey,
      }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { 'Idempotency-Key': 'REUSED_WITH_DIFFERENT_PAYLOAD' },
    });
  });
});

describe('reportContent: media', () => {
  const media = [
    { submissionId: 'sub_0001', attachmentId: 'att_0001' },
    { submissionId: 'sub_0001', attachmentId: 'att_0002' },
  ];

  it('opens a submission-level case naming the reported media in order', async () => {
    const fakes = createLegalHarness({ submissions: [submission], media });

    const result = await reportContent(member, fakes.ports, {
      submissionId: 'sub_0001',
      attachmentIds: ['att_0002', 'att_0001'],
      reason,
    });

    expect(result).toMatchObject({
      ok: true,
      legalReview: { reportedAttachmentIds: ['att_0002', 'att_0001'] },
    });
    expect(fakes.reviews[0]?.reportedAttachmentIds).toEqual(['att_0002', 'att_0001']);
    expect(fakes.submissions[0]?.status).toBe('awaiting_decision');
  });

  it('refuses an identifier that is not on the named submission', async () => {
    const fakes = createLegalHarness({ submissions: [submission], media });
    expect(
      await reportContent(member, fakes.ports, {
        submissionId: 'sub_0001',
        attachmentIds: ['att_9999'],
        reason,
      }),
    ).toMatchObject({
      ok: false,
      code: 'POLICY_VIOLATION',
      cause: 'ATTACHMENT_NOT_ON_SUBMISSION',
    });
    expect(fakes.reviews).toEqual([]);
  });

  it('refuses media on a comment case, a malformed list and more than six identifiers', async () => {
    const fakes = createLegalHarness({ submissions: [submission], comments: [comment], media });
    expect(
      await reportContent(member, fakes.ports, {
        commentId: 'cmt_0001',
        attachmentIds: ['att_0001'],
        reason,
      }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { attachmentIds: 'ENUM_MISMATCH' },
    });
    expect(
      await reportContent(member, fakes.ports, {
        submissionId: 'sub_0001',
        attachmentIds: ['not-an-attachment'],
        reason,
      }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { attachmentIds: 'PATTERN_MISMATCH' },
    });
    expect(
      await reportContent(member, fakes.ports, {
        submissionId: 'sub_0001',
        attachmentIds: Array.from({ length: 7 }, (_, index) => `att_000${String(index)}`),
        reason,
      }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { attachmentIds: 'OUT_OF_BAND' },
    });
  });
});
