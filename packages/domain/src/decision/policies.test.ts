/**
 * The decision rules (`FEAT-007`, `FEAT-008`, `C-040`, `C-043`, `C-074`).
 *
 * Proves the invariants rather than the happy path: the twenty-four-hour reservation, the
 * twenty-one-day deadline and its derived overdue state, the target-date policy behind the director
 * gate, and the answer rate computed with the specification's exclusions.
 */
import { describe, expect, it } from 'vitest';
import {
  answerRateOf,
  daysOverdue,
  daysRemaining,
  decisionDueAt,
  isOverdue,
  isReservationLive,
  quarterEndOf,
  readTargetDate,
  reservationExpiry,
  targetDatePolicy,
} from './policies.ts';

describe('decision policies', () => {
  it('reserves a case for twenty-four hours and expires exactly then', () => {
    const savedAt = '2026-11-25T10:00:00Z';
    expect(reservationExpiry(savedAt)).toBe('2026-11-26T10:00:00Z');
    expect(isReservationLive('2026-11-26T10:00:00Z', savedAt)).toBe(true);
    expect(isReservationLive('2026-11-26T10:00:00Z', '2026-11-26T10:00:01Z')).toBe(false);
  });

  it('derives the twenty-one-day deadline and the days on either side', () => {
    const submittedAt = '2026-11-18T09:40:00Z';
    expect(decisionDueAt(submittedAt)).toBe('2026-12-09T09:40:00Z');
    expect(daysRemaining(submittedAt, '2026-11-25T10:00:00Z')).toBe(14);
    expect(daysOverdue(submittedAt, '2026-11-25T10:00:00Z')).toBeNull();
    expect(isOverdue(submittedAt, '2026-12-09T09:40:00Z')).toBe(false);
    expect(isOverdue(submittedAt, '2026-12-09T09:40:01Z')).toBe(true);
    expect(daysOverdue(submittedAt, '2026-12-10T10:00:00Z')).toBe(2);
  });

  it('refuses a target date in the past and gates one inside the submission quarter', () => {
    const submittedAt = '2026-11-18T09:40:00Z';
    expect(quarterEndOf(submittedAt)).toBe('2026-12-31');
    const at = '2026-11-25T10:00:00Z';

    expect(targetDatePolicy({ targetDate: '2026-11-20', submittedAt, at })).toEqual({
      ok: false,
      cause: 'TARGET_DATE_IN_PAST',
    });
    expect(targetDatePolicy({ targetDate: '2026-12-15', submittedAt, at })).toMatchObject({
      ok: false,
      cause: 'DIRECTOR_APPROVAL_REQUIRED',
    });
    expect(targetDatePolicy({ targetDate: '2027-03-31', submittedAt, at })).toEqual({ ok: true });
  });

  it('treats a date that names no day as malformed', () => {
    expect(readTargetDate('2026-02-31', true)).toMatchObject({
      ok: false,
      field: 'targetDate',
      reason: 'PATTERN_MISMATCH',
    });
    expect(readTargetDate('2027-03-31', true)).toEqual({ ok: true, value: '2027-03-31' });
    expect(readTargetDate(undefined, true)).toMatchObject({ ok: false, reason: 'REQUIRED' });
  });

  it('computes the answer rate and never divides by an empty denominator', () => {
    expect(answerRateOf({ answeredWithin21Days: 258, eligible: 300 })).toBe(0.86);
    expect(answerRateOf({ answeredWithin21Days: 0, eligible: 0 })).toBe(0);
    expect(answerRateOf({ answeredWithin21Days: 5, eligible: 5 })).toBe(1);
  });
});
