/**
 * Bringing an open legal case's review forward (`FEAT-014`, `screens/18-legal-review.md`).
 *
 * The review date is also the date a deletion request under the hold carries when it is deferred rather
 * than refused (`C-035`, `C-067`), so the test proves the record's own date moves.
 */
import { describe, expect, it } from 'vitest';
import { setLegalReviewDate } from './set-legal-review-date.ts';
import { createLegalHarness, fakeLegalReview, fakeSubmissionItem } from '../fakes.ts';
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
  status: 'withheld',
});
const openReview = fakeLegalReview({
  id: 'lrv_0001',
  submissionId: 'sub_0001',
  requestedById: 'mbr_0002',
  requestedAt: '2026-11-10T09:00:00Z',
  reason: 'AUTHOR_DECLARED_NAMED_ENTITY',
});

describe('setLegalReviewDate', () => {
  it('brings the date forward, appends one audit event and leaves analytics alone', async () => {
    const fakes = createLegalHarness({ legalReviews: [openReview], submissions: [submission] });

    const result = await setLegalReviewDate(reviewer, fakes.ports, {
      legalReviewId: 'lrv_0001',
      reviewAt: '2026-11-25T09:00:00Z',
    });

    expect(result).toEqual({
      ok: true,
      legalReview: { id: 'lrv_0001', status: 'open', reviewAt: '2026-11-25T09:00:00Z' },
    });
    // The record's own date moves: a deferred deletion reads this instant as its review date.
    expect(fakes.reviews[0]?.reviewAt).toBe('2026-11-25T09:00:00Z');
    expect(fakes.audit).toEqual([
      expect.objectContaining({
        actorId: 'stf_REV1',
        actorRole: 'legal_reviewer',
        action: 'legal.review_date_set',
        entityType: 'LegalReview',
        entityId: 'lrv_0001',
        reason: 'REVIEW_DATE_BROUGHT_FORWARD',
        occurredAt: '2026-11-18T09:00:00Z',
      }),
    ]);
    expect(fakes.analytics).toEqual([]);
  });

  it('refuses a date that is not a future instant', async () => {
    const fakes = createLegalHarness({ legalReviews: [openReview], submissions: [submission] });

    expect(
      await setLegalReviewDate(reviewer, fakes.ports, {
        legalReviewId: 'lrv_0001',
        reviewAt: '2026-11-17T09:00:00Z',
      }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_FAILED', fields: { reviewAt: 'OUT_OF_BAND' } });
    expect(
      await setLegalReviewDate(reviewer, fakes.ports, {
        legalReviewId: 'lrv_0001',
        reviewAt: '25/11/2026',
      }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { reviewAt: 'PATTERN_MISMATCH' },
    });
  });

  it('refuses pushing a future date later', async () => {
    const fakes = createLegalHarness({ legalReviews: [openReview], submissions: [submission] });

    expect(
      await setLegalReviewDate(reviewer, fakes.ports, {
        legalReviewId: 'lrv_0001',
        reviewAt: '2026-12-11T09:00:00Z',
      }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_FAILED', fields: { reviewAt: 'OUT_OF_BAND' } });
  });

  it('reschedules an overdue hold inside the thirty-day window', async () => {
    const overdue = fakeLegalReview({
      id: 'lrv_0002',
      submissionId: 'sub_0001',
      requestedById: 'mbr_0002',
      requestedAt: '2026-10-01T09:00:00Z',
      reviewAt: '2026-10-31T09:00:00Z',
      reason: 'AUTHOR_DECLARED_NAMED_ENTITY',
    });
    const fakes = createLegalHarness({ legalReviews: [overdue], submissions: [submission] });

    expect(
      await setLegalReviewDate(reviewer, fakes.ports, {
        legalReviewId: 'lrv_0002',
        reviewAt: '2026-11-30T09:00:00Z',
      }),
    ).toMatchObject({ ok: true, legalReview: { reviewAt: '2026-11-30T09:00:00Z' } });
    expect(
      await setLegalReviewDate(reviewer, fakes.ports, {
        legalReviewId: 'lrv_0002',
        reviewAt: '2027-01-01T09:00:00Z',
      }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_FAILED', fields: { reviewAt: 'OUT_OF_BAND' } });
  });

  it('refuses a decided case and an unknown one', async () => {
    const decided = fakeLegalReview({
      id: 'lrv_0003',
      submissionId: 'sub_0001',
      requestedById: 'mbr_0002',
      reason: 'AUTHOR_DECLARED_NAMED_ENTITY',
      status: 'withheld',
      reviewerId: 'stf_REV1',
      outcomeReason: 'Unverified allegation.',
      publicNote: 'Withheld: unverified allegation.',
      decidedAt: '2026-11-12T09:00:00Z',
    });
    const fakes = createLegalHarness({ legalReviews: [decided], submissions: [submission] });

    expect(
      await setLegalReviewDate(reviewer, fakes.ports, {
        legalReviewId: 'lrv_0003',
        reviewAt: '2026-11-25T09:00:00Z',
      }),
    ).toMatchObject({ ok: false, code: 'CONFLICT_ALREADY_DECIDED' });
    expect(
      await setLegalReviewDate(reviewer, fakes.ports, {
        legalReviewId: 'lrv_9999',
        reviewAt: '2026-11-25T09:00:00Z',
      }),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('needs the legal reviewer role and a store that answers', async () => {
    const fakes = createLegalHarness({ legalReviews: [openReview], submissions: [submission] });

    expect(
      await setLegalReviewDate({ kind: 'public' }, fakes.ports, {
        legalReviewId: 'lrv_0001',
        reviewAt: '2026-11-25T09:00:00Z',
      }),
    ).toMatchObject({ ok: false, code: 'UNAUTHENTICATED' });
    expect(
      await setLegalReviewDate(
        { kind: 'staff', staffId: 'stf_MOD1', role: 'moderator' },
        fakes.ports,
        { legalReviewId: 'lrv_0001', reviewAt: '2026-11-25T09:00:00Z' },
      ),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN_ROLE' });
    expect(
      await setLegalReviewDate(
        reviewer,
        createLegalHarness({
          legalReviews: [openReview],
          submissions: [submission],
          reviewStoreUnavailable: true,
        }).ports,
        { legalReviewId: 'lrv_0001', reviewAt: '2026-11-25T09:00:00Z' },
      ),
    ).toMatchObject({ ok: false, code: 'SERVICE_DEGRADED' });
  });

  it('replays the recorded answer for the same key', async () => {
    const fakes = createLegalHarness({ legalReviews: [openReview], submissions: [submission] });
    const idempotencyKey = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
    const input = {
      legalReviewId: 'lrv_0001',
      reviewAt: '2026-11-25T09:00:00Z',
      idempotencyKey,
    };

    const first = await setLegalReviewDate(reviewer, fakes.ports, input);
    const replay = await setLegalReviewDate(reviewer, fakes.ports, input);

    expect(replay).toEqual(first);
    expect(fakes.audit).toHaveLength(1);
  });
});
