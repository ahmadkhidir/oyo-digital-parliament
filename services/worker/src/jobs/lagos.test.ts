/**
 * The Lagos calendar conversion the run keys rest on (`services/worker/AGENTS.md`: "Calendar in
 * Lagos, timestamps in UTC").
 *
 * Lagos is UTC+01:00 with no seasonal change, so the assertions are the four cases a run key can get
 * wrong: an ordinary instant, the hour either side of a UTC midnight, and a value that is not an
 * instant at all.
 */
import { describe, expect, it } from 'vitest';
import { LAGOS_OFFSET_MINUTES, lagosDateKeyOf, lagosMinuteKeyOf } from './lagos.ts';

describe('the Lagos calendar (Africa/Lagos)', () => {
  it('carries the one-hour offset the platform’s calendar declares', () => {
    expect(LAGOS_OFFSET_MINUTES).toBe(60);
  });

  it('names the Lagos date of an ordinary UTC instant', () => {
    expect(lagosDateKeyOf('2026-11-19T06:00:00Z')).toBe('2026-11-19');
    expect(lagosDateKeyOf('2026-11-19T00:30:00Z')).toBe('2026-11-19');
  });

  it('rolls the date at 23:00Z, not at midnight', () => {
    expect(lagosDateKeyOf('2026-11-18T22:59:59Z')).toBe('2026-11-18');
    expect(lagosDateKeyOf('2026-11-18T23:00:00Z')).toBe('2026-11-19');
    expect(lagosDateKeyOf('2026-12-31T23:00:00Z')).toBe('2027-01-01');
  });

  it('names the Lagos minute', () => {
    expect(lagosMinuteKeyOf('2026-11-18T23:30:00Z')).toBe('2026-11-19T00:30');
    expect(lagosMinuteKeyOf('2026-11-19T10:10:04Z')).toBe('2026-11-19T11:10');
  });

  it('answers null for a value that is not an instant', () => {
    expect(lagosDateKeyOf('')).toBeNull();
    expect(lagosDateKeyOf('not-a-date')).toBeNull();
    expect(lagosMinuteKeyOf('yesterday')).toBeNull();
  });
});
