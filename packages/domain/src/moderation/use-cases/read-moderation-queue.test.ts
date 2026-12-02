/**
 * `C-049` moderation queue read (`FEAT-011`, `screens/17-moderation-log.md`).
 */
import { describe, expect, it } from 'vitest';
import { readModerationQueue } from './read-moderation-queue.ts';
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
const moderator: ModerationCaller = { kind: 'staff', staffId: 'stf_MOD1', role: 'moderator' };

const rule = fakeRule({
  id: 'rul_0001',
  code: 'R-02',
  title: 'Unverified allegations against named people',
});
const withAppeal = fakeComment({
  id: 'cmt_0001',
  submissionId: 'sub_0001',
  authorId: 'mbr_0001',
  status: 'removed',
  routingFlag: 'named_allegation',
});
const withoutAppeal = fakeComment({
  id: 'cmt_0002',
  submissionId: 'sub_0001',
  authorId: 'mbr_0002',
  status: 'removed',
  createdAt: '2026-11-17T09:00:00Z',
});
const removalOne = fakeModerationAction({
  id: 'mda_0001',
  commentId: 'cmt_0001',
  moderatorId: 'stf_MOD1',
  ruleId: 'rul_0001',
  occurredAt: '2026-11-10T09:00:00Z',
});
const removalTwo = fakeModerationAction({
  id: 'mda_0002',
  commentId: 'cmt_0002',
  moderatorId: 'stf_MOD1',
  occurredAt: '2026-11-17T09:00:00Z',
});
const appeal = fakeAppeal({
  id: 'apl_0001',
  commentId: 'cmt_0001',
  memberId: 'mbr_0001',
  createdAt: '2026-11-11T09:00:00Z',
});

describe('readModerationQueue', () => {
  it('lists every open removal with the rule in full, with and without an appeal', async () => {
    const fakes = createModerationHarness({
      comments: [withAppeal, withoutAppeal],
      rules: [rule],
      moderationActions: [removalOne, removalTwo],
      appeals: [appeal],
      moderatorNames: { stf_MOD1: 'M. Ojo' },
    });

    const result = await readModerationQueue(reviewer, fakes.ports);

    expect(result).toMatchObject({ ok: true, openCount: 2, pastFiveDaysCount: 1 });
    if (!result.ok) throw new Error('expected the queue');
    expect(result.cases.map((row) => row.moderationActionId)).toEqual(['mda_0001', 'mda_0002']);

    expect(result.cases[0]).toMatchObject({
      commentId: 'cmt_0001',
      commentBody: withAppeal.body,
      routingFlag: 'named_allegation',
      action: 'remove',
      rule: {
        id: 'rul_0001',
        code: 'R-02',
        title: 'Unverified allegations against named people',
        text: rule.text,
      },
      moderatorDisplayName: 'M. Ojo',
      reviewStatus: 'open',
      appeal: { id: 'apl_0001', reason: appeal.reason, status: 'open' },
      assignedReviewerId: null,
    });

    // A removal that cited no rule is the invalid case the log marks, never a hidden one.
    expect(result.cases[1]).toMatchObject({ rule: null, appeal: null });
  });

  it('returns no member identifier, name or telephone number in a case row', async () => {
    const fakes = createModerationHarness({
      comments: [withAppeal],
      rules: [rule],
      moderationActions: [removalOne],
      appeals: [appeal],
    });

    const result = await readModerationQueue(reviewer, fakes.ports);
    if (!result.ok) throw new Error('expected the queue');
    const row = result.cases[0];
    expect(row).toBeDefined();
    expect(Object.keys(row ?? {})).not.toContain('authorId');
    expect(Object.keys(row ?? {})).not.toContain('memberId');
  });

  it('shows a moderator only the removals they performed', async () => {
    const otherRemoval = fakeModerationAction({
      id: 'mda_0003',
      commentId: 'cmt_0002',
      moderatorId: 'stf_MOD2',
    });
    const fakes = createModerationHarness({
      comments: [withAppeal, withoutAppeal],
      rules: [rule],
      moderationActions: [removalOne, otherRemoval],
    });

    const result = await readModerationQueue(moderator, fakes.ports);
    if (!result.ok) throw new Error('expected the queue');
    expect(result.cases.map((row) => row.moderationActionId)).toEqual(['mda_0001']);
  });

  it('hides decided cases by default and shows them when asked', async () => {
    const decided = fakeModerationAction({
      id: 'mda_0009',
      commentId: 'cmt_0002',
      moderatorId: 'stf_MOD1',
      reviewStatus: 'upheld',
    });
    const fakes = createModerationHarness({
      comments: [withAppeal, withoutAppeal],
      rules: [rule],
      moderationActions: [removalOne, decided],
    });

    const openOnly = await readModerationQueue(reviewer, fakes.ports);
    if (!openOnly.ok) throw new Error('expected the queue');
    expect(openOnly.cases.map((row) => row.moderationActionId)).toEqual(['mda_0001']);

    const all = await readModerationQueue(reviewer, fakes.ports, { includeDecided: true });
    if (!all.ok) throw new Error('expected the queue');
    expect(all.cases.map((row) => row.moderationActionId).sort()).toEqual(['mda_0001', 'mda_0009']);
  });

  it('paginates the queue and reports the next cursor', async () => {
    const fakes = createModerationHarness({
      comments: [withAppeal, withoutAppeal],
      rules: [rule],
      moderationActions: [removalOne, removalTwo],
    });

    const first = await readModerationQueue(reviewer, fakes.ports, { limit: 1 });
    if (!first.ok) throw new Error('expected the queue');
    expect(first.cases).toHaveLength(1);
    expect(first.nextCursor).not.toBeNull();

    const second = await readModerationQueue(reviewer, fakes.ports, {
      limit: 1,
      ...(first.nextCursor === null ? {} : { cursor: first.nextCursor }),
    });
    if (!second.ok) throw new Error('expected the queue');
    expect(second.cases.map((row) => row.moderationActionId)).toEqual(['mda_0002']);
    expect(second.nextCursor).toBeNull();
  });

  it('does not count a comment held for legal review as a removal', async () => {
    const fakes = createModerationHarness({
      comments: [{ ...withAppeal, status: 'held_for_legal' }],
      rules: [rule],
      moderationActions: [removalOne],
      legalHolds: { cmt_0001: { reviewId: 'lrv_0001', reviewAt: '2026-12-18T09:00:00Z' } },
    });

    const result = await readModerationQueue(reviewer, fakes.ports);
    if (!result.ok) throw new Error('expected the queue');
    expect(result.openCount).toBe(0);
    expect(result.cases).toEqual([]);
  });

  it('refuses a role that may not read the log and an unauthenticated caller', async () => {
    const fakes = createModerationHarness({
      comments: [withAppeal],
      moderationActions: [removalOne],
    });
    expect(
      await readModerationQueue(
        { kind: 'staff', staffId: 'stf_0001', role: 'response_staff' },
        fakes.ports,
      ),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN_ROLE' });
    expect(await readModerationQueue({ kind: 'public' }, fakes.ports)).toMatchObject({
      ok: false,
      code: 'UNAUTHENTICATED',
    });
  });

  it('refuses a malformed filter', async () => {
    const fakes = createModerationHarness({
      comments: [withAppeal],
      moderationActions: [removalOne],
    });
    expect(
      await readModerationQueue(reviewer, fakes.ports, { reviewStatus: 'pending' }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { reviewStatus: 'ENUM_MISMATCH' },
    });
    expect(await readModerationQueue(reviewer, fakes.ports, { limit: 100 })).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { limit: 'OUT_OF_BAND' },
    });
  });

  it('answers SERVICE_DEGRADED when the log cannot be read', async () => {
    const fakes = createModerationHarness({
      comments: [withAppeal],
      moderationActions: [removalOne],
      storeUnavailable: true,
    });
    expect(await readModerationQueue(reviewer, fakes.ports)).toMatchObject({
      ok: false,
      code: 'SERVICE_DEGRADED',
      cause: 'MODERATION_QUEUE_UNAVAILABLE',
    });
  });
});
