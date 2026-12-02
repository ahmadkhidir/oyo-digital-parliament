/**
 * The legal invariants (`FEAT-014`, `C-022`, `C-054`).
 *
 * Each test fails when the rule it names is removed, not merely when a happy path returns.
 */
import { describe, expect, it } from 'vitest';
import {
  caseTypeOf,
  commentStatusForDecision,
  daysBetween,
  daysOpenOf,
  daysWithheldOf,
  isReviewDateAllowed,
  legalReviewDateOf,
  publicNoteForDecision,
  publicNoteRepeatsAllegation,
  readDateTime,
  restoredFromOf,
  submissionStatusForDecision,
} from './policies.ts';

const held =
  'The contractor Alao Construction Ltd paid a council official before the tender was advertised.';

describe('review window', () => {
  it('sets the next review thirty days after the case is raised', () => {
    expect(legalReviewDateOf('2026-11-18T10:40:00Z')).toBe('2026-12-18T10:40:00Z');
  });

  it('counts whole days, and never a negative number', () => {
    expect(daysBetween('2026-11-18T09:00:00Z', '2026-11-19T09:00:00Z')).toBe(1);
    expect(daysBetween('2026-11-19T09:00:00Z', '2026-11-18T09:00:00Z')).toBe(0);
    expect(daysOpenOf({ requestedAt: '2026-11-10T09:00:00Z' }, '2026-11-18T09:00:00Z')).toBe(8);
  });

  it('measures a decided case to its decision, not to the read', () => {
    expect(
      daysOpenOf(
        { requestedAt: '2026-11-10T09:00:00Z', decidedAt: '2026-11-12T09:00:00Z' },
        '2026-11-18T09:00:00Z',
      ),
    ).toBe(2);
  });

  it('measures a restore from the decision that withheld the item (`EVT-052`)', () => {
    expect(
      daysWithheldOf(
        { requestedAt: '2026-11-10T09:00:00Z', decidedAt: '2026-11-12T09:00:00Z' },
        '2026-11-18T09:00:00Z',
      ),
    ).toBe(6);
    // A row with no recorded decision falls back to the request time rather than reporting zero.
    expect(
      daysWithheldOf({ requestedAt: '2026-11-10T09:00:00Z' }, '2026-11-18T09:00:00Z'),
    ).toBe(8);
  });
});

describe('the item status a decision produces', () => {
  it('publishes a cleared submission and keeps a withheld or taken-down one in the ledger', () => {
    expect(submissionStatusForDecision('cleared')).toBe('awaiting_decision');
    expect(submissionStatusForDecision('cleared', 'withheld')).toBe('awaiting_decision');
    expect(submissionStatusForDecision('withheld')).toBe('withheld');
    expect(submissionStatusForDecision('takedown')).toBe('withheld');
  });

  it('does not undo a decision or a withdrawal when a later claim is cleared', () => {
    expect(submissionStatusForDecision('cleared', 'decided')).toBe('decided');
    expect(submissionStatusForDecision('cleared', 'withdrawn')).toBe('withdrawn');
    expect(commentStatusForDecision('cleared', 'withdrawn')).toBe('withdrawn');
  });

  it('publishes a cleared comment, holds a withheld one and removes a taken-down one', () => {
    expect(commentStatusForDecision('cleared')).toBe('published');
    expect(commentStatusForDecision('withheld')).toBe('held_for_legal');
    expect(commentStatusForDecision('takedown')).toBe('removed');
  });

  it('names the outcome a cleared decision reverses', () => {
    expect(restoredFromOf('withheld')).toBe('withheld');
    expect(restoredFromOf('takedown')).toBe('takedown');
    expect(restoredFromOf('open')).toBeNull();
    expect(restoredFromOf('cleared')).toBeNull();
  });

  it('reads a case type only when exactly one item is named', () => {
    expect(caseTypeOf({ submissionId: 'sub_0001' })).toBe('submission');
    expect(caseTypeOf({ commentId: 'cmt_0001' })).toBe('comment');
    expect(caseTypeOf({})).toBeNull();
    expect(caseTypeOf({ submissionId: 'sub_0001', commentId: 'cmt_0001' })).toBeNull();
  });
});

describe('the public note category rule', () => {
  it('accepts a note that states the category', () => {
    expect(
      publicNoteRepeatsAllegation(
        'Withheld for legal review: unverified allegation against a named company.',
        [held],
      ),
    ).toBe(false);
  });

  it('refuses a note that copies a run of the allegation', () => {
    expect(
      publicNoteRepeatsAllegation(
        'Withheld: the contractor Alao Construction Ltd paid a council official before the tender.',
        [held],
      ),
    ).toBe(true);
  });

  it('refuses a note that contains a short allegation whole', () => {
    expect(
      publicNoteRepeatsAllegation('Note: Alao Construction paid a bribe.', [
        'Alao Construction paid a bribe.',
      ]),
    ).toBe(true);
  });

  it('compares word by word, not punctuation or case', () => {
    expect(
      publicNoteRepeatsAllegation('ALAO Construction Ltd PAID a council official!', [held]),
    ).toBe(true);
    expect(publicNoteRepeatsAllegation('Withheld: a procurement allegation.', [held])).toBe(false);
  });

  it('records the stable reviewed note for a clear, and the reviewer note otherwise', () => {
    expect(publicNoteForDecision('cleared', undefined)).toBe('legal.note.reviewed');
    expect(publicNoteForDecision('withheld', 'Withheld: procurement allegation.')).toBe(
      'Withheld: procurement allegation.',
    );
  });
});

describe('bringing a review date forward', () => {
  const now = '2026-11-18T09:00:00Z';

  it('accepts an earlier future date', () => {
    expect(
      isReviewDateAllowed({
        current: '2026-12-18T09:00:00Z',
        next: '2026-11-25T09:00:00Z',
        now,
      }),
    ).toBe(true);
  });

  it('refuses a date later than the recorded one while it is still in the future', () => {
    expect(
      isReviewDateAllowed({
        current: '2026-12-18T09:00:00Z',
        next: '2026-12-19T09:00:00Z',
        now,
      }),
    ).toBe(false);
  });

  it('refuses a date in the past', () => {
    expect(
      isReviewDateAllowed({
        current: '2026-12-18T09:00:00Z',
        next: '2026-11-17T09:00:00Z',
        now,
      }),
    ).toBe(false);
  });

  it('reschedules an overdue case inside the thirty-day window', () => {
    expect(
      isReviewDateAllowed({
        current: '2026-11-01T09:00:00Z',
        next: '2026-12-01T09:00:00Z',
        now,
      }),
    ).toBe(true);
    expect(
      isReviewDateAllowed({
        current: '2026-11-01T09:00:00Z',
        next: '2026-12-25T09:00:00Z',
        now,
      }),
    ).toBe(false);
  });
});

describe('reading a date-time', () => {
  it('accepts the C-001 form and refuses anything else', () => {
    expect(readDateTime('2026-12-18T09:00:00Z', 'reviewAt')).toEqual({
      ok: true,
      value: '2026-12-18T09:00:00Z',
    });
    expect(readDateTime('18/12/2026', 'reviewAt')).toEqual({
      ok: false,
      field: 'reviewAt',
      reason: 'PATTERN_MISMATCH',
    });
    expect(readDateTime('', 'reviewAt')).toEqual({
      ok: false,
      field: 'reviewAt',
      reason: 'REQUIRED',
    });
  });
});
