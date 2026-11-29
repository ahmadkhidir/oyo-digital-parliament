/**
 * The commitment repository (`C-045`, `C-074`).
 *
 * Proves the register keeps one commitment per submission, that a status change is a conditional write
 * followed by the recorded move, and that the reads a standalone creation needs resolve the live
 * decision and the case.
 */
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createCommitmentRepository } from './commitment.repository.ts';
import { commitment } from '../../schema/commitment.ts';
import {
  createDecision,
  createMember,
  createStaffUser,
  createSubmission,
  createTestDatabase,
  createWard,
  T0,
} from '../../testing/index.ts';

const NOW = '2026-01-26T09:00:00Z';

async function fixture() {
  const database = await createTestDatabase();
  const wardId = await createWard(database.db, {});
  const authorId = await createMember(database.db, { wardId });
  const staffId = await createStaffUser(database.db, {});
  const submissionId = await createSubmission(database.db, { authorId, wardId });
  const decisionId = await createDecision(database.db, {
    submissionId,
    signatoryId: staffId,
    type: 'commit',
  });
  await database.db.insert(commitment).values({
    id: 'com_0001',
    decisionId,
    submissionId,
    wardId,
    owner: 'Director, Water Resources',
    costBand: '5m_to_20m',
    targetDate: '2027-03-31',
    status: 'committed',
    withdrawnByAuthor: false,
    pillar: 'infrastructure',
    updatedAt: T0,
  });
  return { database, wardId, submissionId, decisionId, staffId };
}

describe('commitment repository', () => {
  it('reads one commitment by id and by submission', async () => {
    const { database, submissionId } = await fixture();
    try {
      const repository = createCommitmentRepository(database.db);
      expect(await repository.findById('com_0001')).toMatchObject({
        id: 'com_0001',
        status: 'committed',
        withdrawnByAuthor: false,
      });
      expect(await repository.findBySubmission(submissionId)).toMatchObject({ id: 'com_0001' });
      expect(await repository.findById('com_9999')).toBeNull();
    } finally {
      await database.dispose();
    }
  });

  it('keeps at most one commitment per submission', async () => {
    const { database, wardId, submissionId, decisionId } = await fixture();
    try {
      const repository = createCommitmentRepository(database.db);
      const duplicate = await repository.create({
        id: 'com_0002',
        decisionId,
        submissionId,
        wardId,
        owner: 'Another owner',
        costBand: 'under_5m',
        targetDate: '2027-06-30',
        status: 'committed',
        withdrawnByAuthor: false,
        pillar: 'health',
        updatedAt: NOW,
      });
      expect(duplicate).toBeNull();
    } finally {
      await database.dispose();
    }
  });

  it('moves the status and records the change in one step', async () => {
    const { database, staffId } = await fixture();
    try {
      const repository = createCommitmentRepository(database.db);
      const outcome = await repository.changeStatus({
        changeId: 'csc_0001',
        commitmentId: 'com_0001',
        fromStatus: 'committed',
        toStatus: 'slipped',
        reason: 'The appropriation line was not released in the first quarter.',
        changedById: staffId,
        changedAt: NOW,
      });

      expect(outcome).toMatchObject({
        kind: 'changed',
        commitment: {
          id: 'com_0001',
          status: 'slipped',
          statusReason: 'The appropriation line was not released in the first quarter.',
        },
        statusChange: {
          id: 'csc_0001',
          fromStatus: 'committed',
          toStatus: 'slipped',
          changedById: staffId,
        },
      });

      expect(
        await repository.changeStatus({
          changeId: 'csc_0002',
          commitmentId: 'com_0001',
          fromStatus: 'committed',
          toStatus: 'delivered',
          reason: '',
          changedById: staffId,
          changedAt: NOW,
        }),
      ).toMatchObject({ kind: 'moved', commitment: { status: 'slipped' } });

      expect(
        await repository.changeStatus({
          changeId: 'csc_0003',
          commitmentId: 'com_9999',
          fromStatus: 'committed',
          toStatus: 'delivered',
          reason: '',
          changedById: staffId,
          changedAt: NOW,
        }),
      ).toEqual({ kind: 'missing' });
    } finally {
      await database.dispose();
    }
  });

  it('resolves the live decision and the case a standalone commitment attaches to', async () => {
    const { database, submissionId, decisionId } = await fixture();
    try {
      const repository = createCommitmentRepository(database.db);
      expect(await repository.findLive(submissionId)).toMatchObject({
        id: decisionId,
        type: 'commit',
      });
      expect(await repository.findCaseById(submissionId)).toMatchObject({
        submissionId,
        status: 'awaiting_decision',
      });
      const rows = await database.db
        .select({ status: commitment.status })
        .from(commitment)
        .where(eq(commitment.id, 'com_0001'));
      expect(rows[0]?.status).toBe('committed');
    } finally {
      await database.dispose();
    }
  });
});
