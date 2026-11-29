/**
 * The submission module's view of the full-text projection (`C-038`, `C-014`, `C-015`).
 *
 * Publication indexes one submission; withdrawal removes it. The projection is derived and rebuildable,
 * so this adapter writes only `search_document` and never the record. It is bound to the publication's
 * transaction by the composition root, so the record and its index commit together.
 */
import type { Submission, SubmissionSearchPort } from '@odp/domain';
import type { Executor } from '../../client.ts';
import {
  indexPublishedSubmission,
  removeSubmissionFromSearchProjection,
} from '../../search/projection.ts';

/** One repository implements the submission search port. */
export type SubmissionSearchRepository = SubmissionSearchPort;

/**
 * Builds the search adapter bound to an executor.
 *
 * @param executor - The shared client, or the transaction of the publication or withdrawal.
 */
export function createSubmissionSearchRepository(executor: Executor): SubmissionSearchRepository {
  return {
    async indexPublished(submission: Submission, refreshedAt: string) {
      await indexPublishedSubmission(
        executor,
        {
          id: submission.id,
          reference: submission.reference,
          ...(submission.wardId === undefined ? {} : { wardId: submission.wardId }),
          pillar: submission.pillar,
          status: submission.status,
          body: submission.body,
          locationText: submission.locationText,
        },
        refreshedAt,
      );
    },

    async remove(submissionId: string) {
      await removeSubmissionFromSearchProjection(executor, submissionId);
    },
  };
}
