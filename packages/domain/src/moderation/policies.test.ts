/**
 * The moderation invariants (`FEAT-011`, `C-049` to `C-052`).
 *
 * Each test fails when the rule is removed rather than merely when the happy path changes: the five-day
 * window, the status an action produces, the invalid removal and the reversal a campaign role cannot
 * overturn are the rules this module exists to hold.
 */
import { describe, expect, it } from 'vitest';
import {
  analyticsRuleCode,
  commentStatusBeforeHold,
  commentStatusForAction,
  decideByOf,
  hasLiveAppeal,
  hasReversedRemoval,
  isAppealStatus,
  isModerationActionKind,
  isPastDecisionWindow,
  latestRemoval,
  readEnumFilter,
  readIncludeDecided,
  readQueueLimit,
  readRequiredText,
  removalWithoutRule,
  reviewStatusForAction,
} from './policies.ts';
import { fakeAppeal, fakeModerationAction } from './fakes.ts';

describe('the five-day window', () => {
  it('closes exactly five days after the recorded instant', () => {
    expect(decideByOf('2026-11-18T09:00:00Z')).toBe('2026-11-23T09:00:00Z');
  });

  it('counts a case past its window only after the deadline, never on it', () => {
    expect(isPastDecisionWindow('2026-11-23T09:00:00Z', '2026-11-23T09:00:00Z')).toBe(false);
    expect(isPastDecisionWindow('2026-11-23T09:00:00Z', '2026-11-23T09:00:01Z')).toBe(true);
  });
});

describe('the status an action produces', () => {
  it('enters review only on a removal', () => {
    expect(reviewStatusForAction('remove')).toBe('open');
    expect(reviewStatusForAction('restore')).toBe('not_reviewable');
    expect(reviewStatusForAction('hold_for_legal')).toBe('not_reviewable');
    expect(reviewStatusForAction('release_from_legal')).toBe('not_reviewable');
  });

  it('moves the comment to the state the action names', () => {
    expect(commentStatusForAction('remove')).toBe('removed');
    expect(commentStatusForAction('restore')).toBe('restored');
    expect(commentStatusForAction('hold_for_legal')).toBe('held_for_legal');
  });
});

describe('the invalid removal', () => {
  it('is a removal that cited no rule', () => {
    expect(
      removalWithoutRule(
        fakeModerationAction({
          id: 'mda_0001',
          commentId: 'cmt_0001',
          moderatorId: 'stf_0001',
          ruleId: 'rul_0001',
        }),
      ),
    ).toBe(false);
    expect(
      removalWithoutRule(
        fakeModerationAction({
          id: 'mda_0002',
          commentId: 'cmt_0001',
          moderatorId: 'stf_0001',
        }),
      ),
    ).toBe(true);
  });

  it('treats a non-removal as never invalid', () => {
    expect(
      removalWithoutRule(
        fakeModerationAction({
          id: 'mda_0003',
          commentId: 'cmt_0001',
          moderatorId: 'stf_0001',
          action: 'restore',
        }),
      ),
    ).toBe(false);
  });
});

describe('the review history', () => {
  it('finds a reversal so the campaign cannot remove the comment again', () => {
    const reversed = fakeModerationAction({
      id: 'mda_0001',
      commentId: 'cmt_0001',
      moderatorId: 'stf_0001',
      reviewStatus: 'reversed',
    });
    const open = fakeModerationAction({
      id: 'mda_0002',
      commentId: 'cmt_0002',
      moderatorId: 'stf_0001',
    });
    expect(hasReversedRemoval([reversed])).toBe(true);
    expect(hasReversedRemoval([open])).toBe(false);
  });

  it('reads the latest removal, not a later restoration', () => {
    const first = fakeModerationAction({
      id: 'mda_0001',
      commentId: 'cmt_0001',
      moderatorId: 'stf_0001',
    });
    const restore = fakeModerationAction({
      id: 'mda_0002',
      commentId: 'cmt_0001',
      moderatorId: 'stf_0001',
      action: 'restore',
      occurredAt: '2026-11-19T09:00:00Z',
    });
    expect(latestRemoval([first, restore])?.id).toBe('mda_0001');
  });

  it('returns the status a held comment had before the hold', () => {
    const removal = fakeModerationAction({
      id: 'mda_0001',
      commentId: 'cmt_0001',
      moderatorId: 'stf_0001',
    });
    expect(commentStatusBeforeHold([removal])).toBe('removed');
    expect(commentStatusBeforeHold([])).toBe('published');
    expect(commentStatusBeforeHold([restoreOf('mda_0002')])).toBe('restored');
  });
});

function restoreOf(id: string) {
  return fakeModerationAction({
    id,
    commentId: 'cmt_0001',
    moderatorId: 'stf_0001',
    action: 'restore',
  });
}

describe('the appeal state', () => {
  it('treats open and reassigned as live, and a decision as closed', () => {
    expect(
      hasLiveAppeal([fakeAppeal({ id: 'apl_0001', commentId: 'cmt_0001', memberId: 'mbr_0001' })]),
    ).toBe(true);
    expect(
      hasLiveAppeal([
        fakeAppeal({
          id: 'apl_0001',
          commentId: 'cmt_0001',
          memberId: 'mbr_0001',
          status: 'reassigned',
        }),
      ]),
    ).toBe(true);
    expect(
      hasLiveAppeal([
        fakeAppeal({
          id: 'apl_0001',
          commentId: 'cmt_0001',
          memberId: 'mbr_0001',
          status: 'upheld',
        }),
      ]),
    ).toBe(false);
  });
});

describe('the analytics rule code', () => {
  it('normalises a published code into the taxonomy’s lower-case token', () => {
    expect(analyticsRuleCode('R-02')).toBe('r-02');
    expect(analyticsRuleCode('Rule 2: naming')).toBe('rule-2-naming');
    expect(analyticsRuleCode(null)).toBe('no_rule_cited');
  });
});

describe('the readers', () => {
  it('reads a required text against its maximum', () => {
    expect(readRequiredText(undefined, 'reason', 10)).toEqual({
      ok: false,
      field: 'reason',
      reason: 'REQUIRED',
    });
    expect(readRequiredText('   ', 'reason', 10)).toMatchObject({ ok: false, reason: 'REQUIRED' });
    expect(readRequiredText('x'.repeat(11), 'reason', 10)).toMatchObject({
      ok: false,
      reason: 'TOO_LONG',
    });
    expect(readRequiredText('fine', 'reason', 10)).toEqual({ ok: true, value: 'fine' });
  });

  it('reads a closed enum filter and refuses an unknown value', () => {
    expect(readEnumFilter('open', 'status', ['open', 'closed'])).toEqual({
      ok: true,
      value: 'open',
    });
    expect(readEnumFilter('pending', 'status', ['open', 'closed'])).toMatchObject({
      ok: false,
      reason: 'ENUM_MISMATCH',
    });
    expect(readEnumFilter(undefined, 'status', ['open'])).toEqual({ ok: true, value: undefined });
  });

  it('reads the decided-case switch from a query string or a boolean', () => {
    expect(readIncludeDecided('true')).toEqual({ ok: true, value: true });
    expect(readIncludeDecided(false)).toEqual({ ok: true, value: false });
    expect(readIncludeDecided('yes')).toMatchObject({ ok: false, reason: 'OUT_OF_BAND' });
  });

  it('reads the page size the contract allows', () => {
    expect(readQueueLimit(undefined)).toEqual({ ok: true, value: 20 });
    expect(readQueueLimit(50)).toEqual({ ok: true, value: 50 });
    expect(readQueueLimit(51)).toMatchObject({ ok: false, reason: 'OUT_OF_BAND' });
    expect(readQueueLimit(0)).toMatchObject({ ok: false, reason: 'OUT_OF_BAND' });
  });

  it('recognises the closed moderation and appeal vocabularies', () => {
    expect(isModerationActionKind('release_from_legal')).toBe(true);
    expect(isModerationActionKind('hide')).toBe(false);
    expect(isAppealStatus('reassigned')).toBe(true);
    expect(isAppealStatus('invalid')).toBe(false);
  });
});
