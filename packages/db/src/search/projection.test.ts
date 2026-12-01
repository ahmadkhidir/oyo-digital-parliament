/**
 * Refreshing one projection row from the authoritative record (`C-038`, `C-043`, `C-044`).
 *
 * A decision publishing is not a submission publication or a withdrawal, so nothing else rewrites the
 * projection row it makes stale. These suites prove the refresh reads the record rather than a
 * caller's copy of it, is safe to replay, and removes a row the record no longer makes public.
 */
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { searchDocument } from '../schema/search-document.ts';
import { submission } from '../schema/submission.ts';
import {
  createMember,
  createSubmission,
  createTestDatabase,
  createWard,
} from '../testing/index.ts';
import { refreshSubmissionSearchProjection } from './projection.ts';

const REFRESHED_AT = '2026-01-06T00:00:00Z';
const LATER = '2026-01-07T10:00:00Z';

/** The row the projection holds for one submission, if any. */
async function projectionRow(
  database: Awaited<ReturnType<typeof createTestDatabase>>,
  submissionId: string,
) {
  const rows = await database.db
    .select({
      submissionId: searchDocument.submissionId,
      reference: searchDocument.reference,
      status: searchDocument.status,
      body: searchDocument.body,
      refreshedAt: searchDocument.refreshedAt,
    })
    .from(searchDocument)
    .where(eq(searchDocument.submissionId, submissionId));
  return rows;
}

describe('refreshSubmissionSearchProjection', () => {
  it('moves a decided submission out of awaiting_decision without a rebuild', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db);
      const authorId = await createMember(database.db, { wardId });
      const submissionId = await createSubmission(database.db, {
        authorId,
        wardId,
        status: 'awaiting_decision',
        body: 'The reservoir behind the grammar school has silted up and the taps are dry.',
      });

      // The publication path indexed the row while the submission still awaited its answer.
      await refreshSubmissionSearchProjection(database.db, submissionId, REFRESHED_AT);
      expect(await projectionRow(database, submissionId)).toMatchObject([
        { status: 'awaiting_decision', refreshedAt: REFRESHED_AT },
      ]);

      await database.db
        .update(submission)
        .set({ status: 'decided' })
        .where(eq(submission.id, submissionId));
      await refreshSubmissionSearchProjection(database.db, submissionId, LATER);

      expect(await projectionRow(database, submissionId)).toMatchObject([
        {
          submissionId,
          status: 'decided',
          body: 'The reservoir behind the grammar school has silted up and the taps are dry.',
          refreshedAt: LATER,
        },
      ]);
    } finally {
      await database.dispose();
    }
  });

  it('is idempotent and never duplicates the document', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db);
      const authorId = await createMember(database.db, { wardId });
      const submissionId = await createSubmission(database.db, { authorId, wardId });

      await refreshSubmissionSearchProjection(database.db, submissionId, REFRESHED_AT);
      await refreshSubmissionSearchProjection(database.db, submissionId, REFRESHED_AT);
      await refreshSubmissionSearchProjection(database.db, submissionId, LATER);

      const rows = await database.db.select().from(searchDocument);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ submissionId, refreshedAt: LATER });
    } finally {
      await database.dispose();
    }
  });

  it('removes the row when the record no longer makes the submission public', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db);
      const authorId = await createMember(database.db, { wardId });
      const submissionId = await createSubmission(database.db, { authorId, wardId });
      await refreshSubmissionSearchProjection(database.db, submissionId, REFRESHED_AT);
      expect(await projectionRow(database, submissionId)).toHaveLength(1);

      await database.db
        .update(submission)
        .set({ status: 'withheld' })
        .where(eq(submission.id, submissionId));
      await refreshSubmissionSearchProjection(database.db, submissionId, LATER);

      expect(await projectionRow(database, submissionId)).toEqual([]);
    } finally {
      await database.dispose();
    }
  });

  it('writes nothing for a submission the record does not hold', async () => {
    const database = await createTestDatabase();
    try {
      await refreshSubmissionSearchProjection(database.db, 'sub_0001', REFRESHED_AT);
      expect(await database.db.select().from(searchDocument)).toEqual([]);
    } finally {
      await database.dispose();
    }
  });
});
