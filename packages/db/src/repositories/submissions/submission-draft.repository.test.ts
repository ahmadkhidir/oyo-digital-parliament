/**
 * The submission draft repository (`C-012`, `C-013`).
 *
 * Proves the create/find/update round trip, a partial draft's nullable fields, and the one removal the
 * submission surface performs: a discarded draft is gone.
 */
import { describe, expect, it } from 'vitest';
import { createSubmissionDraftRepository } from './submission-draft.repository.ts';
import { createMember, createTestDatabase, createWard, T0 } from '../../testing/index.ts';
import type { SubmissionDraft } from '@odp/domain';

function draft(
  overrides: Partial<SubmissionDraft> & Pick<SubmissionDraft, 'id'>,
): SubmissionDraft {
  return {
    wardStatus: 'resolved',
    status: 'draft',
    createdAt: T0,
    updatedAt: T0,
    expiresAt: '2026-02-04T09:00:00Z',
    ...overrides,
  };
}

describe('submission draft repository', () => {
  it('creates, reads and updates a draft without losing what was typed', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, { name: 'Ward IV, Agbowo' });
      const memberId = await createMember(database.db, { wardId });
      const repository = createSubmissionDraftRepository(database.db);

      await repository.create(
        draft({
          id: 'sdr_0001',
          authorId: memberId,
          wardId,
          type: 'proposal',
          body: 'The borehole at Agbowo market has been dry since March.',
          pillar: 'infrastructure',
        }),
      );

      const read = await repository.findById('sdr_0001');
      expect(read).toMatchObject({
        id: 'sdr_0001',
        authorId: memberId,
        wardId,
        type: 'proposal',
        pillar: 'infrastructure',
        status: 'draft',
      });
      expect(read?.costBand).toBeUndefined();

      await repository.update({
        ...draft({ id: 'sdr_0001', authorId: memberId, wardId }),
        costBand: '5m_to_20m',
        responsibleAuthority: 'Ibadan North Local Government',
        updatedAt: '2026-01-05T10:00:00Z',
      });

      const updated = await repository.findById('sdr_0001');
      expect(updated).toMatchObject({
        costBand: '5m_to_20m',
        responsibleAuthority: 'Ibadan North Local Government',
        updatedAt: '2026-01-05T10:00:00Z',
      });
      // An update that omits a field clears it; the use case merges before it writes.
      expect(updated?.body).toBeUndefined();
    } finally {
      await database.dispose();
    }
  });

  it('discards a draft and reports a missing row', async () => {
    const database = await createTestDatabase();
    try {
      const memberId = await createMember(database.db, {});
      const repository = createSubmissionDraftRepository(database.db);
      await repository.create(
        draft({
          id: 'sdr_0001',
          authorId: memberId,
          wardStatus: 'unresolved',
          body: 'Half a sentence',
        }),
      );

      expect(await repository.discard('sdr_0001')).toBe(true);
      expect(await repository.findById('sdr_0001')).toBeNull();
      expect(await repository.discard('sdr_0001')).toBe(false);
    } finally {
      await database.dispose();
    }
  });

  it('keeps a member-less assisted-intake draft not linked to a member (schema.md, FEAT-004, C-095)', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, { name: 'Ward IV, Agbowo' });
      const repository = createSubmissionDraftRepository(database.db);

      await repository.create(
        draft({
          id: 'sdr_0002',
          wardId,
          body: 'The drain behind the school floods every rainy season and the classrooms take water.',
          pillar: 'infrastructure',
          locationText: 'Behind Anglican Primary School, Agbowo',
          locationScope: 'in_state',
        }),
      );

      const read = await repository.findById('sdr_0002');
      expect(read).toMatchObject({ id: 'sdr_0002', wardId, status: 'draft' });
      expect(read?.authorId).toBeUndefined();
      expect(read?.body).toContain('drain behind the school');
    } finally {
      await database.dispose();
    }
  });
});
