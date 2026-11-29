/**
 * The backing repository (`C-017`, `C-018`, `C-085`).
 *
 * Proves the database half of the backing rules: one active backing per member per submission, a
 * withdrawn row that stays readable and does not block a later re-backing, the active tally with its
 * Checked share and ward spread, and the trailing-day activity the concentration rule reads.
 */
import { describe, expect, it } from 'vitest';
import { createBackingRepository } from './backing.repository.ts';
import { backing } from '../../schema/backing.ts';
import {
  createMember,
  createSubmission,
  createTestDatabase,
  createWard,
  T0,
} from '../../testing/index.ts';

const DAY = 24 * 60 * 60 * 1000;

function at(offsetDays: number): string {
  return new Date(Date.parse(T0) + offsetDays * DAY).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

describe('backing repository', () => {
  it('writes one active backing per member and lets a withdrawn row be backed again', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const memberId = await createMember(database.db, { wardId });
      const submissionId = await createSubmission(database.db, { authorId, wardId });
      const repository = createBackingRepository(database.db);

      const first = await repository.create({
        id: 'bkg_0001',
        submissionId,
        memberId,
        identityStateAtBacking: 'registered',
        wardIdAtBacking: wardId,
        createdAt: T0,
      });
      expect(first).toMatchObject({ state: 'active', memberId, wardIdAtBacking: wardId });

      expect(
        await repository.create({
          id: 'bkg_0002',
          submissionId,
          memberId,
          identityStateAtBacking: 'checked',
          wardIdAtBacking: wardId,
          createdAt: T0,
        }),
      ).toBeNull();

      expect(await repository.markWithdrawn('bkg_0001')).toMatchObject({ state: 'withdrawn' });
      expect(await repository.markWithdrawn('bkg_0001')).toBeNull();

      expect(
        await repository.create({
          id: 'bkg_0003',
          submissionId,
          memberId,
          identityStateAtBacking: 'checked',
          wardIdAtBacking: wardId,
          createdAt: at(1),
        }),
      ).toMatchObject({ state: 'active' });
      expect(await repository.findLatestForMember({ submissionId, memberId })).toMatchObject({
        id: 'bkg_0003',
        state: 'active',
      });
    } finally {
      await database.dispose();
    }
  });

  it('reports the newest row when nothing is active, so the caller can name the state', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const memberId = await createMember(database.db, { wardId });
      const submissionId = await createSubmission(database.db, { authorId, wardId });
      const repository = createBackingRepository(database.db);

      await database.db.insert(backing).values([
        {
          id: 'bkg_0001',
          submissionId,
          memberId,
          identityStateAtBacking: 'registered',
          wardIdAtBacking: wardId,
          state: 'withdrawn',
          createdAt: T0,
        },
        {
          id: 'bkg_0002',
          submissionId,
          memberId,
          identityStateAtBacking: 'checked',
          wardIdAtBacking: wardId,
          state: 'voided',
          createdAt: at(1),
        },
      ]);

      expect(await repository.findLatestForMember({ submissionId, memberId })).toMatchObject({
        id: 'bkg_0002',
        state: 'voided',
      });
      expect(await repository.findById('bkg_0001')).toMatchObject({ state: 'withdrawn' });
      expect(await repository.findById('bkg_9999')).toBeNull();
    } finally {
      await database.dispose();
    }
  });

  it('voids only an active backing', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const memberId = await createMember(database.db, { wardId });
      const submissionId = await createSubmission(database.db, { authorId, wardId });
      const repository = createBackingRepository(database.db);
      await repository.create({
        id: 'bkg_0001',
        submissionId,
        memberId,
        identityStateAtBacking: 'registered',
        wardIdAtBacking: wardId,
        createdAt: T0,
      });

      expect(await repository.markVoided('bkg_0001')).toMatchObject({ state: 'voided' });
      expect(await repository.markVoided('bkg_0001')).toBeNull();
      expect(await repository.markWithdrawn('bkg_0001')).toBeNull();
    } finally {
      await database.dispose();
    }
  });

  it('counts active backers, their Checked share and the ward spread', async () => {
    const database = await createTestDatabase();
    try {
      const firstWard = await createWard(database.db, {});
      const secondWard = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId: firstWard });
      const submissionId = await createSubmission(database.db, { authorId, wardId: firstWard });
      const repository = createBackingRepository(database.db);

      const checked = await createMember(database.db, {
        wardId: firstWard,
        identityState: 'checked',
      });
      const registered = await createMember(database.db, { wardId: firstWard });
      const elsewhere = await createMember(database.db, { wardId: secondWard });
      const withdrawn = await createMember(database.db, { wardId: secondWard });

      await repository.create({
        id: 'bkg_0001',
        submissionId,
        memberId: checked,
        identityStateAtBacking: 'checked',
        wardIdAtBacking: firstWard,
        createdAt: T0,
      });
      await repository.create({
        id: 'bkg_0002',
        submissionId,
        memberId: registered,
        identityStateAtBacking: 'registered',
        wardIdAtBacking: firstWard,
        createdAt: T0,
      });
      await repository.create({
        id: 'bkg_0003',
        submissionId,
        memberId: elsewhere,
        identityStateAtBacking: 'checked',
        wardIdAtBacking: secondWard,
        createdAt: T0,
      });
      await repository.create({
        id: 'bkg_0004',
        submissionId,
        memberId: withdrawn,
        identityStateAtBacking: 'registered',
        wardIdAtBacking: secondWard,
        createdAt: T0,
      });
      await repository.markWithdrawn('bkg_0004');

      expect(await repository.tally(submissionId)).toEqual({
        backingCount: 3,
        checkedBackingCount: 2,
        wardSpread: [
          { wardId: firstWard, count: 2 },
          { wardId: secondWard, count: 1 },
        ],
      });
    } finally {
      await database.dispose();
    }
  });

  it('reads the trailing day, counts new accounts and excludes voided rows', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const otherWard = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const submissionId = await createSubmission(database.db, { authorId, wardId });
      const repository = createBackingRepository(database.db);

      const recent = await createMember(database.db, { wardId, createdAt: at(-1) });
      const old = await createMember(database.db, { wardId: otherWard, createdAt: at(-30) });

      await repository.create({
        id: 'bkg_0001',
        submissionId,
        memberId: recent,
        identityStateAtBacking: 'registered',
        wardIdAtBacking: wardId,
        createdAt: at(-0.5),
      });
      await repository.create({
        id: 'bkg_0002',
        submissionId,
        memberId: old,
        identityStateAtBacking: 'checked',
        wardIdAtBacking: otherWard,
        createdAt: at(-0.4),
      });
      // Outside the trailing day: neither the window nor the new-account count sees it.
      await repository.create({
        id: 'bkg_0003',
        submissionId,
        memberId: recent,
        identityStateAtBacking: 'registered',
        wardIdAtBacking: wardId,
        createdAt: at(-2),
      });
      // Voided rows are corrections, not support, so the window ignores them.
      await repository.create({
        id: 'bkg_0004',
        submissionId,
        memberId: old,
        identityStateAtBacking: 'registered',
        wardIdAtBacking: wardId,
        createdAt: at(-0.3),
      });
      await repository.markVoided('bkg_0004');

      expect(
        await repository.readDayActivity({
          submissionId,
          from: at(-1),
          to: T0,
          newAccountSince: at(-7),
        }),
      ).toEqual({
        windowBackings: 2,
        newAccountBackings: 1,
        wardBackings: [
          { wardId, count: 1 },
          { wardId: otherWard, count: 1 },
        ],
      });
    } finally {
      await database.dispose();
    }
  });
});
