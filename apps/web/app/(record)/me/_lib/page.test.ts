/**
 * The My Record submission page and cursor (`C-032`, `screens/13-my-record.md`).
 *
 * The read pages the member's submissions; the field tests cover the `C-001` cursor form, because a
 * value that does not match it must restart at the first page rather than travel into the read, and
 * the page size the screen asks for must stay inside the contract's band.
 */
import { describe, expect, it } from 'vitest';
import {
  LATEST_SUBMISSIONS_HREF,
  SUBMISSION_PAGE_SIZE,
  olderSubmissionsHref,
  readSubmissionCursor,
} from './page';

describe('My Record submission pages (C-032)', () => {
  it('reads the contract cursor form and nothing else', () => {
    expect(readSubmissionCursor('cur_01J9Z6Q7D2V4B8N0M3X5C1')).toBe('cur_01J9Z6Q7D2V4B8N0M3X5C1');
    expect(readSubmissionCursor(null)).toBeNull();
    expect(readSubmissionCursor('')).toBeNull();
    expect(readSubmissionCursor('mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA')).toBeNull();
    expect(readSubmissionCursor('cur_01j9z6q7')).toBeNull();
    expect(readSubmissionCursor('cur_')).toBeNull();
  });

  it('asks for the contract default page size', () => {
    // `C-032` answers 20 when no limit is named and refuses more than 50.
    expect(SUBMISSION_PAGE_SIZE).toBe(20);
    expect(SUBMISSION_PAGE_SIZE).toBeLessThanOrEqual(50);
  });

  it('builds the older page address from the cursor and the way back', () => {
    expect(olderSubmissionsHref('cur_01J9Z6Q7D2V4B8N0M3X5C1')).toBe(
      '/me?after=cur_01J9Z6Q7D2V4B8N0M3X5C1',
    );
    expect(LATEST_SUBMISSIONS_HREF).toBe('/me');
  });
});
