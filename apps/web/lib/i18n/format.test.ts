/**
 * Shared formatter tests (`apps/web/AGENTS.md` Discipline: dates, numbers and currency go through
 * `lib/i18n`; `NFR-044` requires both launch locales to read correctly).
 */
import { describe, expect, it } from 'vitest';
import { formatInstant, formatRecordDate } from './format';

/** A mid-morning Lagos instant, so the calendar day is unambiguous in both locales. */
const INSTANT = '2027-01-15T10:00:00Z';

describe('formatRecordDate', () => {
  it('keeps the English calendar date unchanged', () => {
    expect(formatRecordDate('en-NG', INSTANT)).toBe('15 Jan 2027');
  });

  it('names the month in Yoruba rather than writing it as a number', () => {
    const written = formatRecordDate('yo-NG', INSTANT);
    // Every Yoruba month name carries the word for month, where `dateStyle: 'medium'` wrote `15 01 2027`.
    expect(written).toContain('Oṣù');
    expect(written).not.toMatch(/\b0\d\b/);
    expect(written).toContain('15');
    expect(written).toContain('2027');
  });

  it('renders the Lagos calendar day, not the UTC one', () => {
    // 23:30 UTC is already the next day in Africa/Lagos (`C-001`).
    expect(formatRecordDate('en-NG', '2027-01-15T23:30:00Z')).toBe('16 Jan 2027');
    expect(formatRecordDate('yo-NG', '2027-01-15T23:30:00Z')).toContain('2027');
  });

  it('returns an unparseable value untouched in both locales', () => {
    expect(formatRecordDate('en-NG', 'not-a-date')).toBe('not-a-date');
    expect(formatRecordDate('yo-NG', 'not-a-date')).toBe('not-a-date');
  });
});

describe('formatInstant', () => {
  it('keeps the English date and time unchanged', () => {
    expect(formatInstant('en-NG', INSTANT)).toBe('15 Jan 2027, 11:00');
  });

  it('names the Yoruba month and writes whole minutes', () => {
    const written = formatInstant('yo-NG', INSTANT);
    expect(written).toContain('Oṣù');
    // The date half, before the time: the numeric month `01` is what the reader could not name.
    expect(written.split(',')[0]).not.toMatch(/\b0\d\b/);
    // `timeStyle: 'short'` wrote the minute as `11:5`; the explicit fields keep both digits.
    expect(written).toContain('11:00');
  });

  it('returns an unparseable value untouched in both locales', () => {
    expect(formatInstant('en-NG', 'not-a-date')).toBe('not-a-date');
    expect(formatInstant('yo-NG', 'not-a-date')).toBe('not-a-date');
  });
});
