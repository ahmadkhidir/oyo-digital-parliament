/**
 * `C-050` moderation action (`FEAT-011`, `EVT-022`, `EVT-024`, `screens/17-moderation-log.md`).
 */
import { describe, expect, it } from 'vitest';
import { moderateComment } from './moderate-comment.ts';
import {
  createModerationHarness,
  fakeAppeal,
  fakeComment,
  fakeModerationAction,
  fakeRule,
} from '../fakes.ts';
import type { ModerationCaller } from '../entities.ts';

const moderator: ModerationCaller = { kind: 'staff', staffId: 'stf_MOD1', role: 'moderator' };
const submission = { id: 'sub_0001', reference: 'ODP-004821' };
const rule = fakeRule({
  id: 'rul_0001',
  code: 'R-02',
  title: 'Unverified allegations against named people',
});
const published = fakeComment({
  id: 'cmt_0001',
  submissionId: 'sub_0001',
  authorId: 'mbr_0001',
  status: 'published',
  routingFlag: 'named_allegation',
});
const removed = { ...published, status: 'removed' as const };
const openRemoval = fakeModerationAction({
  id: 'mda_0100',
  commentId: 'cmt_0001',
  moderatorId: 'stf_MOD1',
  ruleId: 'rul_0001',
  occurredAt: '2026-11-10T09:00:00Z',
});
const reason = 'Names a company and alleges fraud without evidence.';

describe('moderateComment: remove', () => {
  it('records the removal, its rule and the comment state, with one audit and EVT-022', async () => {
    const fakes = createModerationHarness({
      comments: [published],
      rules: [rule],
      submissions: [submission],
    });

    const result = await moderateComment(moderator, fakes.ports, {
      commentId: 'cmt_0001',
      action: 'remove',
      ruleId: 'rul_0001',
      reason,
    });

    expect(result).toMatchObject({
      ok: true,
      moderationAction: {
        commentId: 'cmt_0001',
        moderatorId: 'stf_MOD1',
        action: 'remove',
        ruleId: 'rul_0001',
        reason,
        reviewStatus: 'open',
      },
      comment: { id: 'cmt_0001', status: 'removed' },
    });
    expect(fakes.comments[0]).toMatchObject({ status: 'removed', body: published.body });
    expect(fakes.audit).toHaveLength(1);
    expect(fakes.audit[0]).toMatchObject({
      actorId: 'stf_MOD1',
      actorRole: 'moderator',
      action: 'comment.removed',
      entityType: 'Comment',
      entityId: 'cmt_0001',
      reason: 'Removed under R-02.',
    });
    expect(fakes.analytics).toEqual([
      {
        name: 'comment_removed',
        properties: { rule_code: 'r-02', routing_flag_present: true },
        subject: { kind: 'staff', staffId: 'stf_MOD1' },
      },
    ]);
    expect(fakes.invalidations).toEqual([{ family: 'public_page', scopeId: 'ODP-004821' }]);
  });

  it('refuses a removal with no reason and a removal with no rule', async () => {
    const noReason = createModerationHarness({ comments: [published], rules: [rule] });
    expect(
      await moderateComment(moderator, noReason.ports, {
        commentId: 'cmt_0001',
        action: 'remove',
        ruleId: 'rul_0001',
        reason: '   ',
      }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { reason: 'REQUIRED' },
    });

    const noRule = createModerationHarness({ comments: [published], rules: [rule] });
    expect(
      await moderateComment(moderator, noRule.ports, {
        commentId: 'cmt_0001',
        action: 'remove',
        reason,
      }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { ruleId: 'REQUIRED' },
    });
  });

  it('refuses an unknown or retired rule by naming the field', async () => {
    const unknown = createModerationHarness({ comments: [published] });
    expect(
      await moderateComment(moderator, unknown.ports, {
        commentId: 'cmt_0001',
        action: 'remove',
        ruleId: 'rul_9999',
        reason,
      }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      cause: 'RULE_NOT_FOUND',
      fields: { ruleId: 'NOT_FOUND' },
    });

    const retired = createModerationHarness({
      comments: [published],
      rules: [{ ...rule, active: false }],
    });
    expect(
      await moderateComment(moderator, retired.ports, {
        commentId: 'cmt_0001',
        action: 'remove',
        ruleId: 'rul_0001',
        reason,
      }),
    ).toMatchObject({ ok: false, cause: 'RULE_NOT_FOUND' });
  });

  it('refuses a moderator who is the subject of the comment', async () => {
    const fakes = createModerationHarness({
      comments: [published],
      rules: [rule],
      subjects: [{ commentId: 'cmt_0001', staffId: 'stf_MOD1' }],
    });
    expect(
      await moderateComment(moderator, fakes.ports, {
        commentId: 'cmt_0001',
        action: 'remove',
        ruleId: 'rul_0001',
        reason,
      }),
    ).toMatchObject({ ok: false, code: 'POLICY_VIOLATION', cause: 'MODERATOR_IS_SUBJECT' });
    expect(fakes.actions).toHaveLength(0);
    expect(fakes.audit).toHaveLength(0);
  });

  it('blocks every action but a release while a legal review is open', async () => {
    const fakes = createModerationHarness({
      comments: [removed],
      rules: [rule],
      legalHolds: {
        cmt_0001: { reviewId: 'lrv_0001', reviewAt: '2026-12-18T09:00:00Z' },
      },
    });
    expect(
      await moderateComment(moderator, fakes.ports, {
        commentId: 'cmt_0001',
        action: 'restore',
        reason,
      }),
    ).toMatchObject({
      ok: false,
      code: 'LEGAL_HOLD',
      meta: { reviewDate: '2026-12-18T09:00:00Z' },
    });
  });

  it('refuses a comment already removed, and a restoration of a reversal', async () => {
    const already = createModerationHarness({
      comments: [removed],
      rules: [rule],
      moderationActions: [openRemoval],
    });
    expect(
      await moderateComment(moderator, already.ports, {
        commentId: 'cmt_0001',
        action: 'remove',
        ruleId: 'rul_0001',
        reason,
      }),
    ).toMatchObject({
      ok: false,
      code: 'CONFLICT_ALREADY_DECIDED',
      cause: 'COMMENT_ALREADY_REMOVED',
    });

    const reversed = createModerationHarness({
      comments: [{ ...published, status: 'restored' }],
      rules: [rule],
      moderationActions: [{ ...openRemoval, reviewStatus: 'reversed' }],
    });
    expect(
      await moderateComment(moderator, reversed.ports, {
        commentId: 'cmt_0001',
        action: 'remove',
        ruleId: 'rul_0001',
        reason,
      }),
    ).toMatchObject({
      ok: false,
      code: 'POLICY_VIOLATION',
      cause: 'REVERSAL_NOT_OVERTURNABLE',
    });
  });
});

describe('moderateComment: restore', () => {
  it('restores the comment and marks the action not reviewable', async () => {
    const fakes = createModerationHarness({
      comments: [removed],
      rules: [rule],
      moderationActions: [openRemoval],
      submissions: [submission],
    });

    const result = await moderateComment(moderator, fakes.ports, {
      commentId: 'cmt_0001',
      action: 'restore',
      reason,
    });

    expect(result).toMatchObject({
      ok: true,
      moderationAction: { action: 'restore', reviewStatus: 'not_reviewable' },
      comment: { id: 'cmt_0001', status: 'restored' },
    });
    expect(fakes.audit[0]).toMatchObject({ action: 'comment.restored' });
    expect(fakes.analytics).toEqual([]);
    expect(fakes.invalidations).toHaveLength(1);
    // The removal leaves the reviewer's queue in the same write: the comment already went back.
    expect(fakes.actions.find((row) => row.id === 'mda_0100')?.reviewStatus).toBe('not_reviewable');
  });

  it('records an invalid removal as invalid and emits EVT-024', async () => {
    const invalid = fakeModerationAction({
      id: 'mda_0100',
      commentId: 'cmt_0001',
      moderatorId: 'stf_MOD1',
      occurredAt: '2026-11-10T09:00:00Z',
    });
    const fakes = createModerationHarness({
      comments: [removed],
      moderationActions: [invalid],
    });

    const result = await moderateComment(moderator, fakes.ports, {
      commentId: 'cmt_0001',
      action: 'restore',
      reason,
    });

    expect(result).toMatchObject({
      ok: true,
      moderationAction: { action: 'restore', reviewStatus: 'invalid' },
      comment: { status: 'restored' },
    });
    expect(fakes.analytics).toEqual([
      {
        name: 'removal_invalidated',
        properties: { moderator_role: 'moderator' },
        subject: { kind: 'staff', staffId: 'stf_MOD1' },
      },
    ]);
    expect(fakes.actions.find((row) => row.id === 'mda_0100')?.reviewStatus).toBe('invalid');
  });

  it('leaves a removal under a live appeal to the external reviewer', async () => {
    const fakes = createModerationHarness({
      comments: [removed],
      rules: [rule],
      moderationActions: [openRemoval],
      appeals: [fakeAppeal({ id: 'apl_0001', commentId: 'cmt_0001', memberId: 'mbr_0001' })],
    });
    expect(
      await moderateComment(moderator, fakes.ports, {
        commentId: 'cmt_0001',
        action: 'restore',
        reason,
      }),
    ).toMatchObject({ ok: false, code: 'POLICY_VIOLATION', cause: 'APPEAL_UNDER_REVIEW' });
  });

  it('refuses a comment that is not removed', async () => {
    const fakes = createModerationHarness({ comments: [published] });
    expect(
      await moderateComment(moderator, fakes.ports, {
        commentId: 'cmt_0001',
        action: 'restore',
        reason,
      }),
    ).toMatchObject({ ok: false, code: 'CONFLICT_ALREADY_DECIDED', cause: 'COMMENT_NOT_REMOVED' });
  });
});

describe('moderateComment: legal actions', () => {
  it('holds a comment for legal review and opens the case', async () => {
    const fakes = createModerationHarness({ comments: [published], submissions: [submission] });

    const result = await moderateComment(moderator, fakes.ports, {
      commentId: 'cmt_0001',
      action: 'hold_for_legal',
      reason,
    });

    expect(result).toMatchObject({
      ok: true,
      moderationAction: { action: 'hold_for_legal', reviewStatus: 'not_reviewable' },
      comment: { status: 'held_for_legal' },
    });
    expect([...fakes.legalHolds.keys()]).toEqual(['cmt_0001']);
    expect(fakes.audit[0]).toMatchObject({ action: 'comment.held_for_legal' });
  });

  it('releases a held comment to the status it held before, and closes the case', async () => {
    const hold = fakeModerationAction({
      id: 'mda_0101',
      commentId: 'cmt_0001',
      moderatorId: 'stf_MOD1',
      action: 'hold_for_legal',
      occurredAt: '2026-11-17T09:00:00Z',
    });
    const fakes = createModerationHarness({
      comments: [{ ...published, status: 'held_for_legal' }],
      moderationActions: [openRemoval, hold],
      legalHolds: { cmt_0001: { reviewId: 'lrv_0001', reviewAt: '2026-12-17T09:00:00Z' } },
      submissions: [submission],
    });

    const result = await moderateComment(moderator, fakes.ports, {
      commentId: 'cmt_0001',
      action: 'release_from_legal',
      reason,
    });

    expect(result).toMatchObject({
      ok: true,
      moderationAction: { action: 'release_from_legal', reviewStatus: 'not_reviewable' },
      // The removal that stood before the hold is the state the comment returns to.
      comment: { id: 'cmt_0001', status: 'removed' },
    });
    expect(fakes.closedHolds.get('cmt_0001')).toBe(true);
    expect(fakes.audit[0]).toMatchObject({ action: 'legal.released' });
  });

  it('refuses a release when no legal review is open', async () => {
    const fakes = createModerationHarness({
      comments: [removed],
      moderationActions: [openRemoval],
    });
    expect(
      await moderateComment(moderator, fakes.ports, {
        commentId: 'cmt_0001',
        action: 'release_from_legal',
        reason,
      }),
    ).toMatchObject({ ok: false, code: 'CONFLICT_ALREADY_DECIDED', cause: 'COMMENT_NOT_HELD' });
  });
});

describe('moderateComment: refusals and replay', () => {
  it('needs a moderator session', async () => {
    const fakes = createModerationHarness({ comments: [published], rules: [rule] });
    expect(
      await moderateComment(
        { kind: 'staff', staffId: 'stf_0001', role: 'external_reviewer' },
        fakes.ports,
        { commentId: 'cmt_0001', action: 'remove', ruleId: 'rul_0001', reason },
      ),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN_ROLE' });
    expect(
      await moderateComment({ kind: 'public' }, fakes.ports, {
        commentId: 'cmt_0001',
        action: 'remove',
        ruleId: 'rul_0001',
        reason,
      }),
    ).toMatchObject({ ok: false, code: 'UNAUTHENTICATED' });
    expect(
      await moderateComment({ kind: 'member', memberId: 'mbr_0001' }, fakes.ports, {
        commentId: 'cmt_0001',
        action: 'remove',
        ruleId: 'rul_0001',
        reason,
      }),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN_ROLE' });
  });

  it('refuses an unknown action and a malformed comment identifier', async () => {
    const fakes = createModerationHarness({ comments: [published], rules: [rule] });
    expect(
      await moderateComment(moderator, fakes.ports, {
        commentId: 'nonsense',
        action: 'hide',
        reason,
      }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { commentId: 'PATTERN_MISMATCH', action: 'ENUM_MISMATCH' },
    });
  });

  it('answers NOT_FOUND for a comment that does not exist', async () => {
    const fakes = createModerationHarness({ rules: [rule] });
    expect(
      await moderateComment(moderator, fakes.ports, {
        commentId: 'cmt_9999',
        action: 'remove',
        ruleId: 'rul_0001',
        reason,
      }),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND', cause: 'COMMENT_NOT_FOUND' });
  });

  it('fails the write when the audit append fails', async () => {
    const fakes = createModerationHarness({
      comments: [published],
      rules: [rule],
      auditUnavailable: true,
    });
    expect(
      await moderateComment(moderator, fakes.ports, {
        commentId: 'cmt_0001',
        action: 'remove',
        ruleId: 'rul_0001',
        reason,
      }),
    ).toMatchObject({ ok: false, code: 'SERVICE_DEGRADED', cause: 'AUDIT_APPEND_FAILED' });
  });

  it('replays the recorded answer for the same key', async () => {
    const fakes = createModerationHarness({ comments: [published], rules: [rule] });
    const key = 'c1a2b3c4-d5e6-4f70-8a9b-0c1d2e3f4a5b';
    const first = await moderateComment(moderator, fakes.ports, {
      commentId: 'cmt_0001',
      action: 'remove',
      ruleId: 'rul_0001',
      reason,
      idempotencyKey: key,
    });
    const replay = await moderateComment(moderator, fakes.ports, {
      commentId: 'cmt_0001',
      action: 'remove',
      ruleId: 'rul_0001',
      reason,
      idempotencyKey: key,
    });
    expect(replay).toEqual(first);
    expect(fakes.actions).toHaveLength(1);
    expect(fakes.audit).toHaveLength(1);
  });
});
