/**
 * `C-021` appeal submission (`FEAT-011`, `EVT-025`).
 */
import { describe, expect, it } from 'vitest';
import { createAppeal } from './create-appeal.ts';
import {
  createModerationHarness,
  fakeAppeal,
  fakeComment,
  fakeModerationAction,
  fakeRule,
} from '../fakes.ts';
import type { ModerationCaller } from '../entities.ts';

const author: ModerationCaller = { kind: 'member', memberId: 'mbr_0001' };
const rule = fakeRule({ id: 'rul_0001', code: 'R-02', title: 'Unverified allegations' });
const removed = fakeComment({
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
});
const reason = 'The comment criticises the contractor selection and names no person.';

describe('createAppeal', () => {
  it('opens the appeal, queues it and records one audit and EVT-025', async () => {
    const fakes = createModerationHarness({
      comments: [removed],
      rules: [rule],
      moderationActions: [removal],
    });

    const result = await createAppeal(author, fakes.ports, {
      commentId: 'cmt_0001',
      reason,
    });

    expect(result).toMatchObject({
      ok: true,
      appeal: {
        commentId: 'cmt_0001',
        memberId: 'mbr_0001',
        reason,
        status: 'open',
        createdAt: '2026-11-18T09:00:00Z',
      },
      decisionDueAt: '2026-11-23T09:00:00Z',
    });
    expect(fakes.appeals).toHaveLength(1);
    expect(fakes.audit).toHaveLength(1);
    expect(fakes.audit[0]).toMatchObject({
      actorId: 'mbr_0001',
      actorRole: 'member',
      action: 'appeal.submitted',
      entityType: 'Appeal',
      reason: 'Removal appealed under R-02.',
    });
    expect(fakes.analytics).toEqual([
      {
        name: 'appeal_submitted',
        properties: { rule_code: 'r-02' },
        subject: { kind: 'member', memberId: 'mbr_0001' },
      },
    ]);
  });

  it('names the invalid removal rather than inventing a rule code', async () => {
    const fakes = createModerationHarness({
      comments: [removed],
      moderationActions: [
        fakeModerationAction({
          id: 'mda_0100',
          commentId: 'cmt_0001',
          moderatorId: 'stf_MOD1',
        }),
      ],
    });

    const result = await createAppeal(author, fakes.ports, { commentId: 'cmt_0001', reason });
    expect(result.ok).toBe(true);
    expect(fakes.analytics).toEqual([
      {
        name: 'appeal_submitted',
        properties: { rule_code: 'no_rule_cited' },
        subject: { kind: 'member', memberId: 'mbr_0001' },
      },
    ]);
  });

  it('refuses another member, a comment that is not removed and a duplicate appeal', async () => {
    const fakes = createModerationHarness({
      comments: [removed],
      rules: [rule],
      moderationActions: [removal],
    });
    expect(
      await createAppeal({ kind: 'member', memberId: 'mbr_0002' }, fakes.ports, {
        commentId: 'cmt_0001',
        reason,
      }),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN_ROLE', cause: 'APPEAL_BY_ANOTHER_MEMBER' });

    const published = createModerationHarness({
      comments: [{ ...removed, status: 'published' }],
    });
    expect(
      await createAppeal(author, published.ports, { commentId: 'cmt_0001', reason }),
    ).toMatchObject({ ok: false, code: 'POLICY_VIOLATION', cause: 'COMMENT_NOT_REMOVED' });

    const live = createModerationHarness({
      comments: [removed],
      moderationActions: [removal],
      appeals: [fakeAppeal({ id: 'apl_0001', commentId: 'cmt_0001', memberId: 'mbr_0001' })],
    });
    expect(await createAppeal(author, live.ports, { commentId: 'cmt_0001', reason })).toMatchObject(
      { ok: false, code: 'CONFLICT_ALREADY_DECIDED', cause: 'APPEAL_ALREADY_OPEN' },
    );

    const decided = createModerationHarness({
      comments: [removed],
      moderationActions: [removal],
      appeals: [
        fakeAppeal({
          id: 'apl_0001',
          commentId: 'cmt_0001',
          memberId: 'mbr_0001',
          status: 'reversed',
        }),
      ],
    });
    expect(
      await createAppeal(author, decided.ports, { commentId: 'cmt_0001', reason }),
    ).toMatchObject({
      ok: false,
      code: 'CONFLICT_ALREADY_DECIDED',
      cause: 'APPEAL_ALREADY_DECIDED',
    });
  });

  it('validates the identifier and the reason', async () => {
    const fakes = createModerationHarness({ comments: [removed] });
    expect(
      await createAppeal(author, fakes.ports, { commentId: 'cmt_1', reason: 'x' }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { commentId: 'PATTERN_MISMATCH' },
    });
    expect(
      await createAppeal(author, fakes.ports, { commentId: 'cmt_0001', reason: ' ' }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_FAILED', fields: { reason: 'REQUIRED' } });
    expect(
      await createAppeal(author, fakes.ports, {
        commentId: 'cmt_0001',
        reason: 'x'.repeat(1501),
      }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_FAILED', fields: { reason: 'TOO_LONG' } });
  });

  it('answers NOT_FOUND and needs a member session', async () => {
    const fakes = createModerationHarness({ comments: [removed] });
    expect(
      await createAppeal(author, fakes.ports, { commentId: 'cmt_9999', reason }),
    ).toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
      cause: 'COMMENT_NOT_FOUND',
    });
    expect(
      await createAppeal({ kind: 'staff', staffId: 'stf_0001', role: 'moderator' }, fakes.ports, {
        commentId: 'cmt_0001',
        reason,
      }),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN_ROLE' });
    expect(
      await createAppeal({ kind: 'public' }, fakes.ports, { commentId: 'cmt_0001', reason }),
    ).toMatchObject({ ok: false, code: 'UNAUTHENTICATED' });
  });

  it('fails the submission when the audit append fails', async () => {
    const fakes = createModerationHarness({
      comments: [removed],
      moderationActions: [removal],
      auditUnavailable: true,
    });
    expect(
      await createAppeal(author, fakes.ports, { commentId: 'cmt_0001', reason }),
    ).toMatchObject({
      ok: false,
      code: 'SERVICE_DEGRADED',
      cause: 'AUDIT_APPEND_FAILED',
    });
  });

  it('replays the recorded answer for the same key', async () => {
    const fakes = createModerationHarness({
      comments: [removed],
      rules: [rule],
      moderationActions: [removal],
    });
    const key = 'c1a2b3c4-d5e6-4f70-8a9b-0c1d2e3f4a5b';
    const first = await createAppeal(author, fakes.ports, {
      commentId: 'cmt_0001',
      reason,
      idempotencyKey: key,
    });
    const replay = await createAppeal(author, fakes.ports, {
      commentId: 'cmt_0001',
      reason,
      idempotencyKey: key,
    });
    expect(replay).toEqual(first);
    expect(fakes.appeals).toHaveLength(1);
    expect(fakes.audit).toHaveLength(1);
  });
});
