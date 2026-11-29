/**
 * The submission projection adapter (`C-014`, `C-015`, `C-038`).
 *
 * Publication indexes one published submission; a held or out-of-area record has no row; a withdrawal
 * removes the row it had. The projection is derived, so these tests read `search_document` directly.
 */
import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createSubmissionRepository } from './submission.repository.ts';
import { createSubmissionSearchRepository } from './submission-search.repository.ts';
import { searchDocument } from '../../schema/search-document.ts';
import { createMember, createTestDatabase, createWard } from '../../testing/index.ts';
import { rebuildSearchProjection } from '../../search/projection.ts';
import type { NewSubmission } from '@odp/domain';

const T0 = '2026-01-05T09:00:00Z';

function candidate(
  overrides: Partial<NewSubmission> & Pick<NewSubmission, 'id' | 'authorId'>,
): NewSubmission {
  return {
    wardStatus: 'resolved',
    type: 'proposal',
    body: 'The borehole at Agbowo market has been dry since March and the women selling there buy water from vendors.',
    pillar: 'infrastructure',
    locationText: 'Agbowo market, behind the express',
    locationScope: 'in_state',
    costBand: '5m_to_20m',
    responsibleAuthority: 'Ibadan North Local Government',
    status: 'awaiting_decision',
    containsNamedEntity: false,
    source: 'web',
    submittedAt: T0,
    ...overrides,
  };
}

describe('submission search adapter', () => {
  it('indexes a published submission and removes it again', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const created = await createSubmissionRepository(database.db).create(
        candidate({ id: 'sub_0001', authorId, wardId }),
      );
      const search = createSubmissionSearchRepository(database.db);

      await search.indexPublished(created, '2026-01-05T09:05:00Z');
      const indexed = await database.db
        .select()
        .from(searchDocument)
        .where(eq(searchDocument.submissionId, created.id));
      expect(indexed).toHaveLength(1);
      expect(indexed[0]?.body).toBe(created.body);

      await search.remove(created.id);
      expect(
        await database.db
          .select()
          .from(searchDocument)
          .where(eq(searchDocument.submissionId, created.id)),
      ).toEqual([]);
    } finally {
      await database.dispose();
    }
  });

  it('never indexes a held or out-of-area submission, and clears a row that stops being searchable', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const repository = createSubmissionRepository(database.db);
      const search = createSubmissionSearchRepository(database.db);

      const withheld = await repository.create(
        candidate({
          id: 'sub_0001',
          authorId,
          wardId,
          status: 'withheld',
          containsNamedEntity: true,
        }),
      );
      const outOfArea = await repository.create(
        candidate({
          id: 'sub_0002',
          authorId,
          wardId,
          status: 'out_of_area',
          locationScope: 'out_of_state',
        }),
      );
      await search.indexPublished(withheld, T0);
      await search.indexPublished(outOfArea, T0);
      expect(await database.db.select().from(searchDocument)).toEqual([]);

      const published = await repository.create(candidate({ id: 'sub_0003', authorId, wardId }));
      await search.indexPublished(published, T0);
      expect(await database.db.select().from(searchDocument)).toHaveLength(1);

      await search.indexPublished({ ...published, status: 'withdrawn' }, T0);
      expect(await database.db.select().from(searchDocument)).toEqual([]);
    } finally {
      await database.dispose();
    }
  });

  it('agrees with the full rebuild for the published record', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const repository = createSubmissionRepository(database.db);
      const search = createSubmissionSearchRepository(database.db);

      const published = await repository.create(candidate({ id: 'sub_0001', authorId, wardId }));
      await repository.create(
        candidate({ id: 'sub_0002', authorId, wardId, status: 'withdrawn', withdrawnAt: T0 }),
      );

      await search.indexPublished(published, '2026-01-05T09:05:00Z');
      const incremental = await database.db
        .select({ id: searchDocument.submissionId, body: searchDocument.body })
        .from(searchDocument);

      await rebuildSearchProjection(database.db, '2026-01-05T09:05:00Z');
      const rebuilt = await database.db
        .select({ id: searchDocument.submissionId, body: searchDocument.body })
        .from(searchDocument);

      expect(incremental).toEqual(rebuilt);
    } finally {
      await database.dispose();
    }
  });
});
