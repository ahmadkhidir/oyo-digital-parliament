/**
 * The legal use cases (`C-022`, `C-053`, `C-054`).
 *
 * One exported function per command or query. They share the audit, analytics, replay and cache
 * helpers in `support.ts` and never call each other (`packages/domain/AGENTS.md` Structure).
 */
export { decideLegalReview, type DecideLegalReviewInput } from './decide-legal-review.ts';
export { readLegalReviewQueue, type ReadLegalReviewQueueInput } from './read-legal-review-queue.ts';
export { reportContent, type ReportContentInput } from './report-content.ts';
export { setLegalReviewDate, type SetLegalReviewDateInput } from './set-legal-review-date.ts';
