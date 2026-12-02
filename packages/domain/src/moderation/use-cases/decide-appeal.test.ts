/**
 * `C-052` appeal decision and case reassignment (`FEAT-011`, `EVT-023`, `EVT-024`).
 */
import { describe, expect, it } from 'vitest';
import { decideAppeal } from './decide-appeal.ts';
import {
  createModerationHarness,
  fakeAppeal,
  fakeComment,
  fakeModerationAction,
  fakeRule,
} from '../fakes.ts';
import type { ModerationCaller } from '../entities.ts';

const reviewer: ModerationCaller = {
  kind: 'staff',
  staffId: 'stf_REV1',
  role: 'external_reviewer',
};
const submission = { id: 'sub_0001', reference: 'ODP-004821' };
const rule = fakeRule({ id: 'rul_0001', code: 'R-02', title: 'Unverified allegations' });
const comment = fakeComment({
  id: 'cmt_0001',
  submissionId: 'sub_0001',
  authorId: 'mbr_0001',
  status: 'removed',
});
const removal = fakeModerationAction({
  id: 'mda_0100',
  commentId: 'cmt_0001',
  moderatorId: 'stf_MOD1',
  ruleId: 'rul_0001',
  occurredAt: '2026-11-10T09:00:00Z',
});
const appeal = fakeAppeal({
  id: 'apl_0100',
  commentId: 'cmt_0001',
  memberId: 'mbr_0001',
  createdAt: '2026-11-11T09:00:00Z',
});
const outcomeReason =
  'The comment criticises a procurement decision and names no person; R-02 does not apply.';

describe('decideAppeal: uphold', () => {
  it('keeps the removal, closes the appeal and tells the author', async () => {
    const fakes = createModerationHarness({
      comments: [comment],
      rules: [rule],
      moderationActions: [removal],
      appeals: [appeal],
      submissions: [submission],
    });

    const result = await decideAppeal(reviewer, fakes.ports, {
      appealId: 'apl_0100',
      status: 'upheld',
      outcomeReason,
    });

    expect(result).toMatchObject({
      ok: true,
      appeal: {
        status: 'upheld',
        reviewerId: 'stf_REV1',
        outcomeReason,
        decidedAt: '2026-11-18T09:00:00Z',
      },
      moderationAction: { reviewStatus: 'upheld', reviewedAt: '2026-11-18T09:00:00Z' },
      comment: { id: 'cmt_0001', status: 'removed' },
    });
    if (!result.ok) throw new Error('expected a decision');
    expect(result.comment.restorationNote).toBeUndefined();

    expect(fakes.actions[0]?.reviewStatus).toBe('upheld');
    expect(fakes.appeals[0]?.status).toBe('upheld');
    expect(fakes.audit[0]).toMatchObject({
      action: 'appeal.decided',
      actorRole: 'external_reviewer',
      entityType: 'Appeal',
      entityId: 'apl_0100',
    });
    expect(fakes.analytics).toEqual([]);
    expect(fakes.notices[0]).toMatchObject({
      template: 'appeal_decided',
      recipient: { kind: 'member', id: 'mbr_0001' },
      payload: { reference: 'ODP-004821' },
      dedupeKey: 'appeal:apl_0100',
    });
    expect(fakes.invalidations).toEqual([]);
  });
});

describe('decideAppeal: reverse', () => {
  it('restores the comment with the note, closes the appeal and emits EVT-023', async () => {
    const fakes = createModerationHarness({
      comments: [comment],
      rules: [rule],
      moderationActions: [removal],
      appeals: [appeal],
      submissions: [submission],
    });

    const result = await decideAppeal(reviewer, fakes.ports, {
      appealId: 'apl_0100',
      status: 'reversed',
      outcomeReason,
    });

    expect(result).toMatchObject({
      ok: true,
      appeal: { status: 'reversed', reviewerId: 'stf_REV1' },
      moderationAction: { reviewStatus: 'reversed' },
      comment: { id: 'cmt_0001', status: 'restored', restorationNote: 'Removed and restored.' },
    });
    expect(fakes.comments[0]).toMatchObject({ status: 'restored', body: comment.body });
    expect(fakes.audit[0]).toMatchObject({
      action: 'comment.restored',
      entityType: 'Comment',
      entityId: 'cmt_0001',
    });
    expect(fakes.analytics).toEqual([
      {
        name: 'comment_restored',
        properties: { rule_code: 'r-02' },
        subject: { kind: 'staff', staffId: 'stf_REV1' },
      },
    ]);
    expect(fakes.notices).toHaveLength(1);
    expect(fakes.invalidations).toEqual([{ family: 'public_page', scopeId: 'ODP-004821' }]);
  });
});

describe('decideAppeal: reassign', () => {
  it('moves the case to the second reviewer and leaves it open', async () => {
    const fakes = createModerationHarness({
      comments: [comment],
      rules: [rule],
      moderationActions: [removal],
      appeals: [appeal],
      submissions: [submission],
    });

    const result = await decideAppeal(reviewer, fakes.ports, {
      appealId: 'apl_0100',
      status: 'reassigned',
      assignedReviewerId: 'stf_REV2',
    });

    expect(result).toMatchObject({
      ok: true,
      appeal: { status: 'reassigned', assignedReviewerId: 'stf_REV2' },
      moderationAction: { reviewStatus: 'open', assignedReviewerId: 'stf_REV2' },
      comment: { id: 'cmt_0001', status: 'removed' },
    });
    expect(fakes.actions[0]).toMatchObject({
      reviewStatus: 'open',
      assignedReviewerId: 'stf_REV2',
    });
    expect(fakes.audit[0]).toMatchObject({ action: 'appeal.reassigned' });
    expect(fakes.notices).toEqual([]);
    expect(fakes.invalidations).toEqual([]);
  });
});

describe('decideAppeal: the invalid removal', () => {
  it('invalidates the removal, restores the comment and emits EVT-024', async () => {
    const invalid = fakeModerationAction({
      id: 'mda_0100',
      commentId: 'cmt_0001',
      moderatorId: 'stf_MOD1',
      occurredAt: '2026-11-10T09:00:00Z',
    });
    const fakes = createModerationHarness({
      comments: [comment],
      moderationActions: [invalid],
      appeals: [appeal],
      submissions: [submission],
    });

    const result = await decideAppeal(reviewer, fakes.ports, {
      appealId: 'apl_0100',
      status: 'upheld',
      outcomeReason,
    });

    expect(result).toMatchObject({
      ok: true,
      // A removal with no cited rule cannot be upheld: the case is invalid and the text goes back.
      appeal: { status: 'reversed' },
      moderationAction: { reviewStatus: 'invalid' },
      comment: { status: 'restored', restorationNote: 'Removed and restored.' },
    });
    expect(fakes.analytics).toEqual([
      {
        name: 'removal_invalidated',
        properties: { moderator_role: 'moderator' },
        subject: { kind: 'staff', staffId: 'stf_REV1' },
      },
    ]);
    expect(fakes.notices).toHaveLength(1);
    expect(fakes.invalidations).toHaveLength(1);
  });
});

describe('decideAppeal: refusals', () => {
  it('refuses a reviewer who is the subject of the comment', async () => {
    const fakes = createModerationHarness({
      comments: [comment],
      moderationActions: [removal],
      appeals: [appeal],
      subjects: [{ commentId: 'cmt_0001', staffId: 'stf_REV1' }],
    });
    expect(
      await decideAppeal(reviewer, fakes.ports, {
        appealId: 'apl_0100',
        status: 'upheld',
        outcomeReason,
      }),
    ).toMatchObject({ ok: false, code: 'POLICY_VIOLATION', cause: 'REVIEWER_CONFLICT' });
    expect(fakes.audit).toEqual([]);
  });

  it('refuses to decide while a legal review is open', async () => {
    const fakes = createModerationHarness({
      comments: [comment],
      rules: [rule],
      moderationActions: [removal],
      appeals: [appeal],
      legalHolds: { cmt_0001: { reviewId: 'lrv_0001', reviewAt: '2026-12-18T09:00:00Z' } },
    });
    expect(
      await decideAppeal(reviewer, fakes.ports, {
        appealId: 'apl_0100',
        status: 'reversed',
        outcomeReason,
      }),
    ).toMatchObject({
      ok: false,
      code: 'LEGAL_HOLD',
      meta: { reviewDate: '2026-12-18T09:00:00Z' },
    });
  });

  it('refuses an appeal that is already decided and a removal that is no longer open', async () => {
    const decided = createModerationHarness({
      comments: [comment],
      moderationActions: [removal],
      appeals: [{ ...appeal, status: 'upheld' }],
    });
    expect(
      await decideAppeal(reviewer, decided.ports, {
        appealId: 'apl_0100',
        status: 'reversed',
        outcomeReason,
      }),
    ).toMatchObject({
      ok: false,
      code: 'CONFLICT_ALREADY_DECIDED',
      cause: 'APPEAL_ALREADY_DECIDED',
    });

    const stale = createModerationHarness({ comments: [comment], appeals: [appeal] });
    expect(
      await decideAppeal(reviewer, stale.ports, {
        appealId: 'apl_0100',
        status: 'reversed',
        outcomeReason,
      }),
    ).toMatchObject({ ok: false, code: 'CONFLICT_ALREADY_DECIDED', cause: 'REMOVAL_NOT_OPEN' });
  });

  it('answers NOT_FOUND for an appeal that does not exist', async () => {
    const fakes = createModerationHarness({ comments: [comment] });
    expect(
      await decideAppeal(reviewer, fakes.ports, {
        appealId: 'apl_9999',
        status: 'upheld',
        outcomeReason,
      }),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND', cause: 'APPEAL_NOT_FOUND' });
  });

  it('needs the external reviewer session', async () => {
    const fakes = createModerationHarness({ comments: [comment], appeals: [appeal] });
    expect(
      await decideAppeal({ kind: 'staff', staffId: 'stf_MOD1', role: 'moderator' }, fakes.ports, {
        appealId: 'apl_0100',
        status: 'upheld',
        outcomeReason,
      }),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN_ROLE' });
    expect(
      await decideAppeal({ kind: 'public' }, fakes.ports, {
        appealId: 'apl_0100',
        status: 'upheld',
        outcomeReason,
      }),
    ).toMatchObject({ ok: false, code: 'UNAUTHENTICATED' });
  });

  it('validates the decision and its required reason or assignee', async () => {
    const fakes = createModerationHarness({ comments: [comment], appeals: [appeal] });
    expect(
      await decideAppeal(reviewer, fakes.ports, {
        appealId: 'apl_0100',
        status: 'pending',
        outcomeReason,
      }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { status: 'ENUM_MISMATCH' },
    });
    expect(
      await decideAppeal(reviewer, fakes.ports, { appealId: 'apl_0100', status: 'upheld' }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { outcomeReason: 'REQUIRED' },
    });
    expect(
      await decideAppeal(reviewer, fakes.ports, { appealId: 'apl_0100', status: 'reassigned' }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { assignedReviewerId: 'REQUIRED' },
    });
    expect(
      await decideAppeal(reviewer, fakes.ports, {
        appealId: 'apl_0100',
        status: 'reversed',
        outcomeReason: 'x'.repeat(1001),
      }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { outcomeReason: 'TOO_LONG' },
    });
  });

  it('fails the decision when the audit append fails', async () => {
    const fakes = createModerationHarness({
      comments: [comment],
      rules: [rule],
      moderationActions: [removal],
      appeals: [appeal],
      submissions: [submission],
      auditUnavailable: true,
    });
    expect(
      await decideAppeal(reviewer, fakes.ports, {
        appealId: 'apl_0100',
        status: 'reversed',
        outcomeReason,
      }),
    ).toMatchObject({ ok: false, code: 'SERVICE_DEGRADED', cause: 'AUDIT_APPEND_FAILED' });
  });

  it('replays the recorded answer for the same key', async () => {
    const fakes = createModerationHarness({
      comments: [comment],
      rules: [rule],
      moderationActions: [removal],
      appeals: [appeal],
      submissions: [submission],
    });
    const key = 'c1a2b3c4-d5e6-4f70-8a9b-0c1d2e3f4a5b';
    const first = await decideAppeal(reviewer, fakes.ports, {
      appealId: 'apl_0100',
      status: 'reversed',
      outcomeReason,
      idempotencyKey: key,
    });
    const replay = await decideAppeal(reviewer, fakes.ports, {
      appealId: 'apl_0100',
      status: 'reversed',
      outcomeReason,
      idempotencyKey: key,
    });
    expect(replay).toEqual(first);
    expect(fakes.audit).toHaveLength(1);
    expect(fakes.notices).toHaveLength(1);
  });
});
