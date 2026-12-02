/**
 * `C-053` legal review queue read (`FEAT-014`, `screens/18-legal-review.md`).
 */
import { describe, expect, it } from 'vitest';
import { readLegalReviewQueue } from './read-legal-review-queue.ts';
import {
  createLegalHarness,
  fakeCommentItem,
  fakeLegalReview,
  fakeSubmissionItem,
} from '../fakes.ts';
import type { LegalCaller } from '../entities.ts';

const reviewer: LegalCaller = {
  kind: 'staff',
  staffId: 'stf_REV1',
  role: 'legal_reviewer',
};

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
const older = fakeLegalReview({
  id: 'lrv_0001',
  submissionId: 'sub_0001',
  requestedById: 'mbr_0009',
  requestedAt: '2026-11-10T09:00:00Z',
  reason: 'The text names a company and repeats an allegation.',
});
const newer = fakeLegalReview({
  id: 'lrv_0002',
  commentId: 'cmt_0001',
  requestedById: 'stf_MOD1',
  requestedAt: '2026-11-17T09:00:00Z',
  reason: 'A classified named allegation.',
});

describe('readLegalReviewQueue', () => {
  it('lists open cases oldest first with the held text and the derived days open', async () => {
    const fakes = createLegalHarness({
      legalReviews: [newer, older],
      submissions: [submission],
      comments: [comment],
      requesterNames: { mbr_0009: 'Seun A.', stf_MOD1: 'A moderator' },
    });

    const result = await readLegalReviewQueue(reviewer, fakes.ports, {});

    expect(result).toMatchObject({
      ok: true,
      openCount: 2,
      reviewerAvailable: true,
      nextCursor: null,
    });
    if (!result.ok) return;

    expect(result.cases.map((row) => row.id)).toEqual(['lrv_0001', 'lrv_0002']);
    expect(result.cases[0]).toMatchObject({
      submissionId: 'sub_0001',
      commentId: null,
      heldText: submission.body,
      requestedByDisplayName: 'Seun A.',
      reason: older.reason,
      daysOpen: 8,
    });
    expect(result.cases[1]).toMatchObject({
      commentId: 'cmt_0001',
      heldText: comment.body,
      requestedByDisplayName: 'A moderator',
      daysOpen: 1,
    });
    // No member identifier or real name reaches the queue row (`C-053`).
    expect(Object.keys(result.cases[0] ?? {})).not.toContain('requestedById');
    expect(JSON.stringify(result.cases)).not.toContain('mbr_');
  });

  it("derives a decided case's days open to its decision when the filter names it", async () => {
    const decided = fakeLegalReview({
      id: 'lrv_0003',
      submissionId: 'sub_0001',
      requestedById: 'mbr_0009',
      requestedAt: '2026-11-10T09:00:00Z',
      reason: 'AUTHOR_DECLARED_NAMED_ENTITY',
      status: 'withheld',
      reviewerId: 'stf_REV1',
      outcomeReason: 'Unverified allegation.',
      publicNote: 'Withheld: unverified allegation.',
      decidedAt: '2026-11-12T09:00:00Z',
    });
    const fakes = createLegalHarness({
      legalReviews: [decided],
      submissions: [submission],
      requesterNames: { mbr_0009: 'Seun A.' },
    });

    const result = await readLegalReviewQueue(reviewer, fakes.ports, { status: 'withheld' });

    expect(result).toMatchObject({ ok: true, openCount: 0 });
    if (!result.ok) return;
    expect(result.cases[0]).toMatchObject({ status: 'withheld', daysOpen: 2 });
  });

  it('pages with the cursor and never exceeds the limit', async () => {
    const fakes = createLegalHarness({
      legalReviews: [older, newer],
      submissions: [submission],
      comments: [comment],
      requesterNames: { mbr_0009: 'Seun A.', stf_MOD1: 'A moderator' },
    });

    const first = await readLegalReviewQueue(reviewer, fakes.ports, { limit: 1 });
    expect(first).toMatchObject({ ok: true, nextCursor: 'cur_0001' });
    if (!first.ok) return;
    expect(first.cases).toHaveLength(1);
    expect(
      await readLegalReviewQueue(reviewer, fakes.ports, {
        limit: 1,
        cursor: first.nextCursor ?? undefined,
      }),
    ).toMatchObject({ ok: true, nextCursor: null });
  });

  it('says no reviewer is available without failing the read', async () => {
    const fakes = createLegalHarness({
      legalReviews: [older],
      submissions: [submission],
      requesterNames: { mbr_0009: 'Seun A.' },
      reviewerAvailable: false,
    });
    expect(await readLegalReviewQueue(reviewer, fakes.ports, {})).toMatchObject({
      ok: true,
      reviewerAvailable: false,
    });

    const degraded = createLegalHarness({
      legalReviews: [older],
      submissions: [submission],
      requesterNames: { mbr_0009: 'Seun A.' },
      reviewerStoreUnavailable: true,
    });
    expect(await readLegalReviewQueue(reviewer, degraded.ports, {})).toMatchObject({
      ok: true,
      reviewerAvailable: false,
    });
  });

  it('refuses a filter or page outside the contract', async () => {
    const fakes = createLegalHarness({ legalReviews: [older], submissions: [submission] });

    expect(await readLegalReviewQueue(reviewer, fakes.ports, { status: 'deleted' })).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { status: 'ENUM_MISMATCH' },
    });
    expect(await readLegalReviewQueue(reviewer, fakes.ports, { limit: 51 })).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { limit: 'OUT_OF_BAND' },
    });
  });

  it('needs the legal reviewer role', async () => {
    const fakes = createLegalHarness({ legalReviews: [older], submissions: [submission] });

    expect(await readLegalReviewQueue({ kind: 'public' }, fakes.ports)).toMatchObject({
      ok: false,
      code: 'UNAUTHENTICATED',
      cause: 'STAFF_SESSION_REQUIRED',
      meta: { recoveryPath: '/admin/sign-in' },
    });
    expect(
      await readLegalReviewQueue(
        { kind: 'staff', staffId: 'stf_MOD1', role: 'moderator' },
        fakes.ports,
      ),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN_ROLE', cause: 'ROLE_NOT_PERMITTED' });
  });

  it('reports a store that cannot answer', async () => {
    const fakes = createLegalHarness({
      legalReviews: [older],
      submissions: [submission],
      reviewStoreUnavailable: true,
    });
    expect(await readLegalReviewQueue(reviewer, fakes.ports)).toMatchObject({
      ok: false,
      code: 'SERVICE_DEGRADED',
      cause: 'LEGAL_QUEUE_UNAVAILABLE',
    });
  });

  it('names the requester by role when no display name is recorded', async () => {
    const fakes = createLegalHarness({ legalReviews: [older], submissions: [submission] });

    const result = await readLegalReviewQueue(reviewer, fakes.ports, {});
    expect(result).toMatchObject({ ok: true });
    if (!result.ok) return;
    expect(result.cases[0]?.requestedByDisplayName).toBe('A resident');
  });
});
