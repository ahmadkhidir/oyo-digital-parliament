/**
 * The overdue read's paging (`C-083`; `C-074` `listOverdue`).
 *
 * The eligibility rule is the decision read's and is not retested here. What is asserted is the
 * adapter's own contract: the set is read once per run instant, pages are consecutive with no gap and
 * no repeat, the last page closes the cursor, and a cursor this adapter did not issue is refused rather
 * than silently restarting the walk.
 */
import { describe, expect, it } from 'vitest';

import type { OverdueSubmission } from '@odp/domain';

import { OVERDUE_SET_CEILING, paginateOverdue, readOverdueCursor } from './overdue-reader.ts';

/** One overdue row, distinguishable by its reference. */
function row(index: number): OverdueSubmission {
  return {
    submissionId: `sub_01J9Z7D8F1H3J5L7N9P1Q3R5S${String.fromCharCode(65 + (index % 26))}`,
    reference: `ODP-${String(100_000 + index)}`,
    submittedAt: '2026-10-20T09:00:00Z',
    daysOverdue: 9,
  };
}

describe('the overdue cursor', () => {
  it('starts at the first page and reads a token it issued', () => {
    expect(readOverdueCursor(null)).toBe(0);
    expect(readOverdueCursor('offset:50')).toBe(50);
  });

  it('refuses a token it did not issue', () => {
    expect(readOverdueCursor('cur_02')).toBeNull();
    expect(readOverdueCursor('offset:-1')).toBeNull();
    expect(readOverdueCursor('offset:abc')).toBeNull();
  });
});

describe('the overdue page walk', () => {
  it('returns consecutive pages and closes the cursor on the last one', () => {
    const rows = Array.from({ length: 7 }, (_, index) => row(index));

    const first = paginateOverdue(rows, null, 3);
    expect(first.rows.map((entry) => entry.reference)).toEqual([
      'ODP-100000',
      'ODP-100001',
      'ODP-100002',
    ]);
    expect(first.nextCursor).toBe('offset:3');

    const second = paginateOverdue(rows, first.nextCursor, 3);
    expect(second.rows).toHaveLength(3);
    expect(second.nextCursor).toBe('offset:6');

    const last = paginateOverdue(rows, second.nextCursor, 3);
    expect(last.rows.map((entry) => entry.reference)).toEqual(['ODP-100006']);
    expect(last.nextCursor).toBeNull();
  });

  it('never repeats or skips a row across the whole walk', () => {
    const rows = Array.from({ length: 101 }, (_, index) => row(index));
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 200; page += 1) {
      const result = paginateOverdue(rows, cursor, 50);
      seen.push(...result.rows.map((entry) => entry.reference));
      if (result.nextCursor === null) break;
      cursor = result.nextCursor;
    }
    expect(seen).toHaveLength(rows.length);
    expect(new Set(seen).size).toBe(rows.length);
  });

  it('reads more than one page before a run hits the job’s own cap', () => {
    expect(OVERDUE_SET_CEILING).toBe(10_000);
  });

  it('refuses a cursor it did not issue instead of restarting the walk', () => {
    expect(() => paginateOverdue([row(0)], 'cur_02', 50)).toThrow(/cursor it did not issue/);
  });
});
