/**
 * `C-051` appeal queue read (`FEAT-011`, `screens/17-moderation-log.md`).
 */
import { describe, expect, it } from 'vitest';
import { readAppealQueue } from './read-appeal-queue.ts';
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

const rule = fakeRule({ id: 'rul_0001', code: 'R-02', title: 'Unverified allegations' });
const comment = fakeComment({
  id: 'cmt_0001',
  submissionId: 'sub_0001',
  authorId: 'mbr_0001',
  status: 'removed',
});
const second = fakeComment({
  id: 'cmt_0002',
  submissionId: 'sub_0001',
  authorId: 'mbr_0002',
  status: 'removed',
  createdAt: '2026-11-17T09:00:00Z',
});
const removal = fakeModerationAction({
  id: 'mda_0001',
  commentId: 'cmt_0001',
  moderatorId: 'stf_MOD1',
  ruleId: 'rul_0001',
  occurredAt: '2026-11-10T09:00:00Z',
});
const invalidRemoval = fakeModerationAction({
  id: 'mda_0002',
  commentId: 'cmt_0002',
  moderatorId: 'stf_MOD1',
  occurredAt: '2026-11-17T09:30:00Z',
});
const oldAppeal = fakeAppeal({
  id: 'apl_0001',
  commentId: 'cmt_0001',
  memberId: 'mbr_0001',
  createdAt: '2026-11-11T09:00:00Z',
});
const newAppeal = fakeAppeal({
  id: 'apl_0002',
  commentId: 'cmt_0002',
  memberId: 'mbr_0002',
  createdAt: '2026-11-17T10:00:00Z',
});

describe('readAppealQueue', () => {
  it('orders appeals by the five-day window and prints the deadline and overdue count', async () => {
    const fakes = createModerationHarness({
      comments: [comment, second],
      rules: [rule],
      moderationActions: [removal, invalidRemoval],
      appeals: [newAppeal, oldAppeal],
    });

    const result = await readAppealQueue(reviewer, fakes.ports);

    expect(result).toMatchObject({ ok: true, overdueCount: 1 });
    if (!result.ok) throw new Error('expected the queue');
    expect(result.appeals.map((row) => row.id)).toEqual(['apl_0001', 'apl_0002']);
    expect(result.appeals[0]).toMatchObject({
      commentId: 'cmt_0001',
      status: 'open',
      assignedReviewerId: null,
      decideBy: '2026-11-16T09:00:00Z',
      moderationAction: { ruleCode: 'R-02', occurredAt: '2026-11-10T09:00:00Z' },
    });
    // An appeal on a removal that cited no rule says so rather than inventing a code.
    expect(result.appeals[1]).toMatchObject({
      moderationAction: { ruleCode: null, occurredAt: '2026-11-17T09:30:00Z' },
    });
  });

  it('filters by appeal status', async () => {
    const fakes = createModerationHarness({
      comments: [comment, second],
      moderationActions: [removal, invalidRemoval],
      appeals: [
        oldAppeal,
        {
          ...newAppeal,
          status: 'reversed',
          reviewerId: 'stf_REV1',
          decidedAt: '2026-11-18T08:00:00Z',
        },
      ],
    });

    const result = await readAppealQueue(reviewer, fakes.ports, { status: 'reversed' });
    if (!result.ok) throw new Error('expected the queue');
    expect(result.appeals.map((row) => row.id)).toEqual(['apl_0002']);
  });

  it('refuses every role except the external reviewer', async () => {
    const fakes = createModerationHarness({ comments: [comment], appeals: [oldAppeal] });
    expect(
      await readAppealQueue({ kind: 'staff', staffId: 'stf_0001', role: 'moderator' }, fakes.ports),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN_ROLE' });
    expect(await readAppealQueue({ kind: 'public' }, fakes.ports)).toMatchObject({
      ok: false,
      code: 'UNAUTHENTICATED',
    });
  });

  it('refuses a malformed filter', async () => {
    const fakes = createModerationHarness({ comments: [comment], appeals: [oldAppeal] });
    expect(await readAppealQueue(reviewer, fakes.ports, { status: 'pending' })).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { status: 'ENUM_MISMATCH' },
    });
  });

  it('answers SERVICE_DEGRADED when the appeal store cannot be read', async () => {
    const fakes = createModerationHarness({
      comments: [comment],
      appeals: [oldAppeal],
      appealStoreUnavailable: true,
    });
    expect(await readAppealQueue(reviewer, fakes.ports)).toMatchObject({
      ok: false,
      code: 'SERVICE_DEGRADED',
      cause: 'APPEAL_QUEUE_UNAVAILABLE',
    });
  });
});
