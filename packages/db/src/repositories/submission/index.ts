/**
 * The submission module's repositories (`C-012` to `C-015`, `C-023`, `C-072`).
 *
 * Every constructor takes the executor the calling use case already holds, so a draft save, its audit
 * record and its idempotency answer commit together, and a publication, its legal case, its search row
 * and its audit record do too.
 */
export {
  createSubmissionDraftRepository,
  type SubmissionDraftRepository,
} from './submission-draft.repository.ts';
export { createSubmissionRepository, type SubmissionRepository } from './submission.repository.ts';
export {
  createSubmissionSearchRepository,
  type SubmissionSearchRepository,
} from './submission-search.repository.ts';
export {
  createSubmissionIdempotencyRepository,
  type SubmissionIdempotencyRepository,
} from './submission-idempotency.repository.ts';
