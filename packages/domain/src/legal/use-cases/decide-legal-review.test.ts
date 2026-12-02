/**
 * `C-054` legal decision and takedown (`FEAT-014`, `EVT-044`, `EVT-045`).
 */
import { describe, expect, it } from 'vitest';
import { decideLegalReview } from './decide-legal-review.ts';
import {
  createLegalHarness,
  fakeCommentItem,
  fakeLegalReview,
  fakeSubmissionItem,
} from '../fakes.ts';
import type { LegalCaller, LegalReview } from '../entities.ts';

const reviewer: LegalCaller = {
  kind: 'staff',
  staffId: 'stf_REV1',
  role: 'legal_reviewer',
};
const submission = fakeSubmissionItem({
  id: 'sub_0001',
  reference: 'ODP-004821',
  authorId: 'mbr_0002',
  status: 'withheld',
});
const comment = fakeCommentItem({
  id: 'cmt_0001',
  submissionId: 'sub_0001',
  authorId: 'mbr_0002',
  status: 'held_for_legal',
});
const openReview = fakeLegalReview({
  id: 'lrv_0001',
  submissionId: 'sub_0001',
  requestedById: 'mbr_0002',
  requestedAt: '2026-11-10T09:00:00Z',
  reason: 'AUTHOR_DECLARED_NAMED_ENTITY',
});
const openCommentReview = fakeLegalReview({
  id: 'lrv_0002',
  commentId: 'cmt_0001',
  requestedById: 'stf_MOD1',
  requestedAt: '2026-11-10T09:00:00Z',
  reason: 'CLASSIFIED_NAMED_ALLEGATION',
});
const outcomeReason =
  'The text names a company and repeats an allegation that cannot be defended on the evidence supplied.';
const publicNote = 'Withheld for legal review: unverified allegation against a named company.';

function decidedReview(overrides: Partial<LegalReview>): LegalReview {
  return fakeLegalReview({
    id: 'lrv_0003',
    submissionId: 'sub_0001',
    requestedById: 'mbr_0002',
    requestedAt: '2026-11-10T09:00:00Z',
    reason: 'AUTHOR_DECLARED_NAMED_ENTITY',
    status: 'withheld',
    reviewerId: 'stf_REV1',
    outcomeReason,
    publicNote,
    decidedAt: '2026-11-12T09:00:00Z',
    ...overrides,
  });
}

describe('decideLegalReview: submission outcomes', () => {
  it('withholds a submission, keeps it in the ledger and tells the author', async () => {
    const fakes = createLegalHarness({ legalReviews: [openReview], submissions: [submission] });

    const result = await decideLegalReview(reviewer, fakes.ports, {
      legalReviewId: 'lrv_0001',
      reasonCategory: 'content_standards',
      status: 'withheld',
      outcomeReason,
      publicNote,
    });

    expect(result).toMatchObject({
      ok: true,
      legalReview: {
        id: 'lrv_0001',
        status: 'withheld',
        reviewerId: 'stf_REV1',
        outcomeReason,
        publicNote,
        decidedAt: '2026-11-18T09:00:00Z',
      },
      submission: {
        reference: 'ODP-004821',
        status: 'withheld',
        ledgerEligible: true,
      },
      comment: null,
      notice: { queued: true, channel: 'sms' },
    });
    expect(result).not.toHaveProperty('restoredFrom');
    expect(fakes.reviews[0]).toMatchObject({ status: 'withheld', publicNote });
    expect(fakes.submissions[0]?.status).toBe('withheld');
    expect(fakes.audit).toHaveLength(1);
    expect(fakes.audit[0]).toMatchObject({
      actorId: 'stf_REV1',
      actorRole: 'legal_reviewer',
      action: 'legal.withheld',
      entityType: 'Submission',
      entityId: 'sub_0001',
      reason: 'LEGAL_WITHHELD_RECORDED',
    });
    expect(fakes.analytics).toEqual([
      {
        name: 'legal_review_decided',
        properties: { outcome: 'withheld', days_open: 8 },
        subject: { kind: 'staff', staffId: 'stf_REV1' },
      },
    ]);
    expect(fakes.invalidations).toEqual([
      { family: 'public_page', scopeId: 'ODP-004821' },
      { family: 'public_ledger' },
      { family: 'search_results' },
    ]);
    expect(fakes.notices).toEqual([
      {
        recipientMemberId: 'mbr_0002',
        reviewId: 'lrv_0001',
        caseType: 'submission',
        outcome: 'withheld',
        at: '2026-11-18T09:00:00Z',
      },
    ]);
    // No personal field reaches the answer or the audit reason (`C-054`, `C-090`).
    expect(JSON.stringify(result)).not.toContain('mbr_0002');
    expect(fakes.audit[0]?.reason).not.toContain('Alao');
  });

  it('takes a submission down, publishes EVT-045 and keeps the row in the ledger', async () => {
    const fakes = createLegalHarness({ legalReviews: [openReview], submissions: [submission] });

    const result = await decideLegalReview(reviewer, fakes.ports, {
      legalReviewId: 'lrv_0001',
      reasonCategory: 'content_standards',
      status: 'takedown',
      outcomeReason,
      publicNote,
    });

    expect(result).toMatchObject({
      ok: true,
      legalReview: { status: 'takedown' },
      submission: { status: 'withheld', ledgerEligible: true },
    });
    expect(fakes.reviews).toHaveLength(1);
    expect(fakes.submissions[0]?.body).toBe(submission.body);
    expect(fakes.audit[0]).toMatchObject({
      action: 'legal.takedown',
      reason: 'LEGAL_TAKEDOWN_RECORDED',
    });
    expect(fakes.analytics).toEqual([
      {
        name: 'legal_review_decided',
        properties: { outcome: 'takedown', days_open: 8 },
        subject: { kind: 'staff', staffId: 'stf_REV1' },
      },
      {
        name: 'takedown_published',
        properties: { case_type: 'submission' },
        subject: { kind: 'staff', staffId: 'stf_REV1' },
      },
    ]);
  });

  it('clears a held submission and records that it was reviewed', async () => {
    const fakes = createLegalHarness({ legalReviews: [openReview], submissions: [submission] });

    const result = await decideLegalReview(reviewer, fakes.ports, {
      legalReviewId: 'lrv_0001',
      reasonCategory: 'content_standards',
      status: 'cleared',
      outcomeReason,
    });

    expect(result).toMatchObject({
      ok: true,
      legalReview: { status: 'cleared', publicNote: 'legal.note.reviewed' },
      submission: { status: 'awaiting_decision', ledgerEligible: true },
    });
    expect(fakes.submissions[0]?.status).toBe('awaiting_decision');
    expect(fakes.audit[0]).toMatchObject({ action: 'legal.cleared' });
    expect(fakes.analytics).toEqual([
      {
        name: 'legal_review_decided',
        properties: { outcome: 'cleared', days_open: 8 },
        subject: { kind: 'staff', staffId: 'stf_REV1' },
      },
    ]);
  });

  it('does not undo a decision when a later claim is cleared', async () => {
    const decided = fakeSubmissionItem({
      id: 'sub_0001',
      reference: 'ODP-004821',
      authorId: 'mbr_0002',
      status: 'decided',
    });
    const fakes = createLegalHarness({ legalReviews: [openReview], submissions: [decided] });

    expect(
      await decideLegalReview(reviewer, fakes.ports, {
        legalReviewId: 'lrv_0001',
        reasonCategory: 'content_standards',
        status: 'cleared',
        outcomeReason,
      }),
    ).toMatchObject({ ok: true, submission: { status: 'decided' } });
    expect(fakes.submissions[0]?.status).toBe('decided');
  });

  it('restores a withheld submission with the removed-and-restored note', async () => {
    const fakes = createLegalHarness({
      legalReviews: [decidedReview({})],
      submissions: [submission],
    });

    const result = await decideLegalReview(reviewer, fakes.ports, {
      legalReviewId: 'lrv_0003',
      reasonCategory: 'content_standards',
      status: 'cleared',
      outcomeReason,
    });

    expect(result).toMatchObject({
      ok: true,
      legalReview: { status: 'cleared', publicNote: 'legal.note.removed_and_restored' },
      submission: { status: 'awaiting_decision', ledgerEligible: true },
      restoredFrom: 'withheld',
    });
    expect(fakes.audit[0]).toMatchObject({
      action: 'legal.restored',
      reason: 'LEGAL_RESTORED_RECORDED',
    });
  });

  it('restores a taken-down comment', async () => {
    const takenDownComment = fakeLegalReview({
      id: 'lrv_0003',
      commentId: 'cmt_0001',
      requestedById: 'stf_MOD1',
      requestedAt: '2026-11-10T09:00:00Z',
      reason: 'CLASSIFIED_NAMED_ALLEGATION',
      status: 'takedown',
      reviewerId: 'stf_REV1',
      outcomeReason,
      publicNote,
      decidedAt: '2026-11-12T09:00:00Z',
    });
    const fakes = createLegalHarness({
      legalReviews: [takenDownComment],
      submissions: [submission],
      comments: [{ ...comment, status: 'removed' }],
    });

    const result = await decideLegalReview(reviewer, fakes.ports, {
      legalReviewId: 'lrv_0003',
      reasonCategory: 'content_standards',
      status: 'cleared',
      outcomeReason,
    });

    expect(result).toMatchObject({
      ok: true,
      comment: { id: 'cmt_0001', status: 'published' },
      submission: null,
      restoredFrom: 'takedown',
    });
    expect(fakes.comments[0]?.status).toBe('published');
  });
});

describe('decideLegalReview: comment outcomes', () => {
  it('withholds a comment it keeps in the moderation log', async () => {
    const fakes = createLegalHarness({
      legalReviews: [openCommentReview],
      submissions: [submission],
      comments: [comment],
    });

    const result = await decideLegalReview(reviewer, fakes.ports, {
      legalReviewId: 'lrv_0002',
      reasonCategory: 'content_standards',
      status: 'withheld',
      outcomeReason,
      publicNote,
    });

    expect(result).toMatchObject({
      ok: true,
      comment: { id: 'cmt_0001', status: 'held_for_legal' },
      submission: null,
      notice: { queued: true, channel: 'sms' },
    });
    expect(fakes.comments[0]?.body).toBe(comment.body);
    expect(fakes.audit[0]).toMatchObject({
      action: 'legal.withheld',
      entityType: 'Comment',
      entityId: 'cmt_0001',
    });
    expect(fakes.invalidations).toEqual([{ family: 'public_page', scopeId: 'ODP-004821' }]);
    expect(fakes.notices[0]).toMatchObject({ caseType: 'comment' });
  });

  it('takes a comment down without deleting it or its discussion', async () => {
    const fakes = createLegalHarness({
      legalReviews: [openCommentReview],
      submissions: [submission],
      comments: [comment],
    });

    const result = await decideLegalReview(reviewer, fakes.ports, {
      legalReviewId: 'lrv_0002',
      reasonCategory: 'content_standards',
      status: 'takedown',
      outcomeReason,
      publicNote,
    });

    expect(result).toMatchObject({ ok: true, comment: { status: 'removed' } });
    expect(fakes.comments).toHaveLength(1);
    expect(fakes.comments[0]?.body).toBe(comment.body);
    expect(fakes.analytics[1]).toMatchObject({
      name: 'takedown_published',
      properties: { case_type: 'comment' },
    });
  });

  it('clears a comment, publishes it and records the reviewed note', async () => {
    const fakes = createLegalHarness({
      legalReviews: [openCommentReview],
      submissions: [submission],
      comments: [comment],
    });

    expect(
      await decideLegalReview(reviewer, fakes.ports, {
        legalReviewId: 'lrv_0002',
        reasonCategory: 'content_standards',
        status: 'cleared',
        outcomeReason,
      }),
    ).toMatchObject({
      ok: true,
      comment: { id: 'cmt_0001', status: 'published' },
      legalReview: { publicNote: 'legal.note.reviewed' },
    });
  });
});

describe('decideLegalReview: refusals', () => {
  it('refuses a missing reason, a missing note for a kept item and a bad status', async () => {
    const fakes = createLegalHarness({ legalReviews: [openReview], submissions: [submission] });

    expect(
      await decideLegalReview(reviewer, fakes.ports, {
        legalReviewId: 'lrv_0001',
        reasonCategory: 'content_standards',
        status: 'withheld',
        outcomeReason: '  ',
        publicNote,
      }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { outcomeReason: 'REQUIRED' },
    });
    expect(
      await decideLegalReview(reviewer, fakes.ports, {
        legalReviewId: 'lrv_0001',
        reasonCategory: 'content_standards',
        status: 'withheld',
        outcomeReason,
      }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_FAILED', fields: { publicNote: 'REQUIRED' } });
    expect(
      await decideLegalReview(reviewer, fakes.ports, {
        legalReviewId: 'lrv_0001',
        reasonCategory: 'content_standards',
        status: 'open',
        outcomeReason,
      }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_FAILED', fields: { status: 'ENUM_MISMATCH' } });
    expect(
      await decideLegalReview(reviewer, fakes.ports, {
        legalReviewId: 'lrv_0001',
        reasonCategory: 'content_standards',
        status: 'takedown',
        outcomeReason,
        publicNote: 'x'.repeat(501),
      }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_FAILED', fields: { publicNote: 'TOO_LONG' } });
    expect(fakes.reviews[0]?.status).toBe('open');
  });

  it('refuses a public note that repeats the allegation', async () => {
    const fakes = createLegalHarness({ legalReviews: [openReview], submissions: [submission] });

    expect(
      await decideLegalReview(reviewer, fakes.ports, {
        legalReviewId: 'lrv_0001',
        reasonCategory: 'content_standards',
        status: 'withheld',
        outcomeReason,
        publicNote:
          'Withheld: the contractor began work on the road before the tender was advertised.',
      }),
    ).toMatchObject({
      ok: false,
      code: 'POLICY_VIOLATION',
      cause: 'PUBLIC_NOTE_REPEATS_ALLEGATION',
    });
    expect(fakes.reviews[0]?.status).toBe('open');
    expect(fakes.submissions[0]?.status).toBe('withheld');
    expect(fakes.audit).toEqual([]);
  });

  it('refuses a second decision on a settled case', async () => {
    const fakes = createLegalHarness({
      legalReviews: [decidedReview({ status: 'cleared', publicNote: 'legal.note.reviewed' })],
      submissions: [submission],
    });

    expect(
      await decideLegalReview(reviewer, fakes.ports, {
        legalReviewId: 'lrv_0003',
        reasonCategory: 'content_standards',
        status: 'takedown',
        outcomeReason,
        publicNote,
      }),
    ).toMatchObject({
      ok: false,
      code: 'CONFLICT_ALREADY_DECIDED',
      cause: 'LEGAL_REVIEW_ALREADY_DECIDED',
    });
  });

  it('needs the campaign director to release a defamation hold', async () => {
    const refused = createLegalHarness({
      legalReviews: [openReview],
      submissions: [submission],
      defamationClaimReviewIds: ['lrv_0001'],
    });

    expect(
      await decideLegalReview(reviewer, refused.ports, {
        legalReviewId: 'lrv_0001',
        reasonCategory: 'content_standards',
        status: 'cleared',
        outcomeReason,
      }),
    ).toMatchObject({
      ok: false,
      code: 'POLICY_VIOLATION',
      cause: 'DIRECTOR_APPROVAL_REQUIRED',
      meta: { approvalBy: 'campaign_director' },
    });
    expect(refused.reviews[0]?.status).toBe('open');

    const approved = createLegalHarness({
      legalReviews: [openReview],
      submissions: [submission],
      defamationClaimReviewIds: ['lrv_0001'],
      directorApprovedReviewIds: ['lrv_0001'],
    });
    expect(
      await decideLegalReview(reviewer, approved.ports, {
        legalReviewId: 'lrv_0001',
        reasonCategory: 'content_standards',
        status: 'cleared',
        outcomeReason,
      }),
    ).toMatchObject({ ok: true, legalReview: { status: 'cleared' } });
  });

  it('needs the legal reviewer role', async () => {
    const fakes = createLegalHarness({ legalReviews: [openReview], submissions: [submission] });

    expect(
      await decideLegalReview({ kind: 'public' }, fakes.ports, {
        legalReviewId: 'lrv_0001',
        reasonCategory: 'content_standards',
        status: 'cleared',
        outcomeReason,
      }),
    ).toMatchObject({
      ok: false,
      code: 'UNAUTHENTICATED',
      cause: 'STAFF_SESSION_REQUIRED',
    });
    expect(
      await decideLegalReview(
        { kind: 'staff', staffId: 'stf_MOD1', role: 'moderator' },
        fakes.ports,
        { legalReviewId: 'lrv_0001', status: 'cleared', outcomeReason },
      ),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN_ROLE', cause: 'ROLE_NOT_PERMITTED' });
  });

  it('fails the write when the audit append fails', async () => {
    const fakes = createLegalHarness({
      legalReviews: [openReview],
      submissions: [submission],
      auditUnavailable: true,
    });

    expect(
      await decideLegalReview(reviewer, fakes.ports, {
        legalReviewId: 'lrv_0001',
        reasonCategory: 'content_standards',
        status: 'cleared',
        outcomeReason,
      }),
    ).toMatchObject({ ok: false, code: 'SERVICE_DEGRADED', cause: 'AUDIT_APPEND_FAILED' });
  });

  it('keeps the decision when analytics, the cache or the notice queue refuses', async () => {
    const analyticsDown = createLegalHarness({
      legalReviews: [openReview],
      submissions: [submission],
      analyticsUnavailable: true,
    });
    expect(
      await decideLegalReview(reviewer, analyticsDown.ports, {
        legalReviewId: 'lrv_0001',
        reasonCategory: 'content_standards',
        status: 'cleared',
        outcomeReason,
      }),
    ).toMatchObject({ ok: true });

    const cacheDown = createLegalHarness({
      legalReviews: [openReview],
      submissions: [submission],
      cacheUnavailable: true,
    });
    expect(
      await decideLegalReview(reviewer, cacheDown.ports, {
        legalReviewId: 'lrv_0001',
        reasonCategory: 'content_standards',
        status: 'cleared',
        outcomeReason,
      }),
    ).toMatchObject({ ok: true });

    const noticeDown = createLegalHarness({
      legalReviews: [openReview],
      submissions: [submission],
      noticeUnavailable: true,
    });
    expect(
      await decideLegalReview(reviewer, noticeDown.ports, {
        legalReviewId: 'lrv_0001',
        reasonCategory: 'content_standards',
        status: 'cleared',
        outcomeReason,
      }),
    ).toMatchObject({ ok: true, notice: { queued: false, channel: 'sms' } });
  });
});

describe('decideLegalReview: replay', () => {
  it('returns the recorded answer for the same key and refuses a reused one', async () => {
    const fakes = createLegalHarness({ legalReviews: [openReview], submissions: [submission] });
    const idempotencyKey = '7a1b2c3d-4e5f-4a6b-8c9d-0e1f2a3b4c5d';
    const input = {
      legalReviewId: 'lrv_0001',
      reasonCategory: 'content_standards',
      status: 'withheld',
      outcomeReason,
      publicNote,
      idempotencyKey,
    };

    const first = await decideLegalReview(reviewer, fakes.ports, input);
    const replay = await decideLegalReview(reviewer, fakes.ports, input);

    expect(replay).toEqual(first);
    expect(fakes.reviews).toHaveLength(1);
    expect(fakes.audit).toHaveLength(1);
    expect(
      await decideLegalReview(reviewer, fakes.ports, {
        ...input,
        publicNote: 'A different note for the same key.',
      }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { 'Idempotency-Key': 'REUSED_WITH_DIFFERENT_PAYLOAD' },
    });
  });
});

describe('decideLegalReview: media moves with its submission', () => {
  const twoAttachments = [
    { submissionId: 'sub_0001', attachmentId: 'att_0001' },
    { submissionId: 'sub_0001', attachmentId: 'att_0002' },
  ];

  it('withholds the submission and every one of its media together', async () => {
    const fakes = createLegalHarness({
      legalReviews: [openReview],
      submissions: [submission],
      media: twoAttachments,
    });

    const result = await decideLegalReview(reviewer, fakes.ports, {
      legalReviewId: 'lrv_0001',
      reasonCategory: 'content_standards',
      status: 'withheld',
      outcomeReason,
      publicNote,
    });

    expect(result).toMatchObject({
      ok: true,
      media: { visibility: 'private', attachmentCount: 2, deletedCount: 0 },
    });
    expect(fakes.mediaInvalidations).toEqual(['sub_0001']);
    // `EVT-051`: the category and case type only, never a filename, a description or media content.
    expect(fakes.analytics).toEqual([
      {
        name: 'legal_review_decided',
        properties: { outcome: 'withheld', days_open: 8 },
        subject: { kind: 'staff', staffId: 'stf_REV1' },
      },
      {
        name: 'media_withheld',
        properties: { reason_category: 'content_standards', case_type: 'submission' },
        subject: { kind: 'staff', staffId: 'stf_REV1' },
      },
    ]);
  });

  it('restores the whole submission and its media after a false scan match', async () => {
    const fakes = createLegalHarness({
      legalReviews: [decidedReview({ status: 'withheld' })],
      submissions: [submission],
      media: twoAttachments,
    });

    const result = await decideLegalReview(reviewer, fakes.ports, {
      legalReviewId: 'lrv_0003',
      reasonCategory: 'content_standards',
      status: 'cleared',
      outcomeReason,
    });

    expect(result).toMatchObject({
      ok: true,
      restoredFrom: 'withheld',
      media: { visibility: 'public', attachmentCount: 2, deletedCount: 0 },
    });
    expect(fakes.submissions[0]?.status).toBe('awaiting_decision');
    expect(fakes.mediaInvalidations).toEqual(['sub_0001']);
    // `EVT-052`: the days are measured from the decision that withheld it (2026-11-12) to the restore.
    expect(fakes.analytics).toEqual([
      {
        name: 'legal_review_decided',
        properties: { outcome: 'cleared', days_open: 2 },
        subject: { kind: 'staff', staffId: 'stf_REV1' },
      },
      {
        name: 'media_restored',
        properties: { reason_category: 'content_standards', days_withheld: 6 },
        subject: { kind: 'staff', staffId: 'stf_REV1' },
      },
    ]);
  });

  it('records a legal-duty deletion after the status change and keeps the rows', async () => {
    const fakes = createLegalHarness({
      legalReviews: [openReview],
      submissions: [submission],
      media: twoAttachments,
    });

    const result = await decideLegalReview(reviewer, fakes.ports, {
      legalReviewId: 'lrv_0001',
      reasonCategory: 'illegal_content',
      status: 'takedown',
      outcomeReason,
      publicNote,
      deleteMediaUnderLegalDuty: true,
    });

    expect(result).toMatchObject({
      ok: true,
      legalReview: {
        status: 'takedown',
        mediaDeletedAt: '2026-11-18T09:00:00Z',
      },
      submission: { status: 'withheld', ledgerEligible: true },
      media: { visibility: 'deleted', attachmentCount: 2, deletedCount: 2 },
    });
    expect(fakes.reviews[0]?.mediaDeletedAt).toBe('2026-11-18T09:00:00Z');
    expect(fakes.media.every((row) => row.mediaDeletedAt !== undefined)).toBe(true);
    expect(fakes.audit[0]).toMatchObject({ action: 'legal.takedown' });
    // `EVT-051` records the takedown and `EVT-053` the deletion, each with the category only.
    expect(fakes.analytics).toEqual([
      {
        name: 'legal_review_decided',
        properties: { outcome: 'takedown', days_open: 8 },
        subject: { kind: 'staff', staffId: 'stf_REV1' },
      },
      {
        name: 'takedown_published',
        properties: { case_type: 'submission' },
        subject: { kind: 'staff', staffId: 'stf_REV1' },
      },
      {
        name: 'media_withheld',
        properties: { reason_category: 'illegal_content', case_type: 'submission' },
        subject: { kind: 'staff', staffId: 'stf_REV1' },
      },
      {
        name: 'media_deleted_under_legal_duty',
        properties: { reason_category: 'illegal_content' },
        subject: { kind: 'staff', staffId: 'stf_REV1' },
      },
    ]);
  });

  it('emits no media event for a submission that carries none or for a comment case', async () => {
    const noMedia = createLegalHarness({
      legalReviews: [openReview],
      submissions: [submission],
    });
    await decideLegalReview(reviewer, noMedia.ports, {
      legalReviewId: 'lrv_0001',
      reasonCategory: 'content_standards',
      status: 'withheld',
      outcomeReason,
      publicNote,
    });
    expect(noMedia.analytics.map((event) => event.name)).toEqual(['legal_review_decided']);

    const commentCase = createLegalHarness({
      legalReviews: [openCommentReview],
      submissions: [submission],
      comments: [comment],
      media: twoAttachments,
    });
    await decideLegalReview(reviewer, commentCase.ports, {
      legalReviewId: 'lrv_0002',
      reasonCategory: 'content_standards',
      status: 'withheld',
      outcomeReason,
      publicNote,
    });
    expect(commentCase.analytics.map((event) => event.name)).toEqual(['legal_review_decided']);
  });

  it('refuses a deletion without a takedown of illegal content, and on a comment case', async () => {
    const fakes = createLegalHarness({
      legalReviews: [openReview],
      submissions: [submission],
      media: twoAttachments,
    });
    expect(
      await decideLegalReview(reviewer, fakes.ports, {
        legalReviewId: 'lrv_0001',
        reasonCategory: 'illegal_content',
        status: 'withheld',
        outcomeReason,
        publicNote,
        deleteMediaUnderLegalDuty: true,
      }),
    ).toMatchObject({
      ok: false,
      code: 'POLICY_VIOLATION',
      cause: 'MEDIA_DELETION_NOT_PERMITTED',
    });

    const commentCase = createLegalHarness({
      legalReviews: [openCommentReview],
      submissions: [submission],
      comments: [comment],
    });
    expect(
      await decideLegalReview(reviewer, commentCase.ports, {
        legalReviewId: 'lrv_0002',
        reasonCategory: 'illegal_content',
        status: 'takedown',
        outcomeReason,
        publicNote,
        deleteMediaUnderLegalDuty: true,
      }),
    ).toMatchObject({ ok: false, code: 'POLICY_VIOLATION', cause: 'COMMENT_HAS_NO_MEDIA' });
  });

  it('does not answer success when the media cache cannot be cleared', async () => {
    const fakes = createLegalHarness({
      legalReviews: [openReview],
      submissions: [submission],
      media: twoAttachments,
      mediaInvalidationUnavailable: true,
    });

    expect(
      await decideLegalReview(reviewer, fakes.ports, {
        legalReviewId: 'lrv_0001',
        reasonCategory: 'content_standards',
        status: 'withheld',
        outcomeReason,
        publicNote,
      }),
    ).toMatchObject({
      ok: false,
      code: 'SERVICE_DEGRADED',
      cause: 'MEDIA_INVALIDATION_FAILED',
    });
  });

  it('requires the reason category on every decision', async () => {
    const fakes = createLegalHarness({ legalReviews: [openReview], submissions: [submission] });
    expect(
      await decideLegalReview(reviewer, fakes.ports, {
        legalReviewId: 'lrv_0001',
        status: 'withheld',
        outcomeReason,
        publicNote,
      }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_FAILED', fields: { reasonCategory: 'REQUIRED' } });
  });
});
