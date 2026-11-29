/**
 * The submission list's page and the address it lives at (`C-032`, `screens/13-my-record.md`).
 *
 * `C-032` pages the member's submissions: `submissionCursor` names the last row of the page already
 * read, `submissionLimit` caps the page at 50, and the response carries `page.nextCursor`. The screen
 * reads the contract's own default rather than a number of its own, so a member with more
 * submissions than one page can still reach the older ones instead of the record silently ending.
 *
 * The cursor is opaque and belongs to the record: it is a `cur_` value carrying a submission
 * identifier, never the member's identifier, telephone number or a word they wrote, which is why it
 * may sit in the address at all (`apps/web/AGENTS.md` Discipline). A value outside the `C-001`
 * cursor form is dropped rather than forwarded, so a hand-edited address asks for the first page
 * instead of reaching the read with a value it would have to refuse.
 */

/** The page size this screen reads; `C-032` answers 20 when a request names none. */
export const SUBMISSION_PAGE_SIZE = 20;

/** The `C-001` pagination cursor, as the records read issues it. */
const SUBMISSION_CURSOR = /^cur_[0-9A-Z]{4,26}$/;

/**
 * The cursor an address names, or `null` when it names the first page.
 *
 * @param raw - The `after` query value, already read as a single string or `null`.
 */
export function readSubmissionCursor(raw: string | null): string | null {
  return raw !== null && SUBMISSION_CURSOR.test(raw) ? raw : null;
}

/**
 * The address of the next page of older submissions.
 *
 * @param cursor - The `page.nextCursor` the read answered with.
 */
export function olderSubmissionsHref(cursor: string): string {
  return `/me?after=${encodeURIComponent(cursor)}`;
}

/**
 * The member's latest page, offered to a reader who is looking at an older one.
 *
 * The notices a write left behind are not carried: they describe a moment, and a page the reader
 * navigates to later is not that moment.
 */
export const LATEST_SUBMISSIONS_HREF = '/me';
