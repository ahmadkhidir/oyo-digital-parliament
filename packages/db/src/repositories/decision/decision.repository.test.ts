/**
 * The decision repository (`C-040`, `C-041`, `C-043`, `C-044`, `C-074`).
 *
 * Proves the database half of the decision rules: one live decision per submission, a revision that
 * supersedes without erasing, the reservation that another staff member cannot take, the queue ordered
 * by its deadline with the excluded rows left out, and the answer rate computed from the record.
 */
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDecisionRepository } from './decision.repository.ts';
import { decisionDraft } from '../../schema/decision-draft.ts';
import { searchDocument } from '../../schema/search-document.ts';
import { submission } from '../../schema/submission.ts';
import {
  createDecision,
  createMember,
  createStaffUser,
  createSubmission,
  createTestDatabase,
  createWard,
  T0,
} from '../../testing/index.ts';

const DAY = 24 * 60 * 60 * 1000;

function at(offsetDays: number, base = T0): string {
  return new Date(Date.parse(base) + offsetDays * DAY).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

const NOW = '2026-01-26T09:00:00Z';

describe('decision repository', () => {
  it('holds one reservation at a time and lets the holder extend it', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const staffId = await createStaffUser(database.db, {});
      const otherStaffId = await createStaffUser(database.db, { fullName: 'A. Balogun' });
      const submissionId = await createSubmission(database.db, { authorId, wardId });
      const repository = createDecisionRepository(database.db);

      const draft = {
        id: 'ddr_0001',
        submissionId,
        staffId,
        type: 'commit' as const,
        reservedUntil: '2026-01-27T09:00:00Z',
        createdAt: NOW,
        updatedAt: NOW,
      };
      expect(await repository.save({ draft, at: NOW })).toMatchObject({ kind: 'saved' });

      const held = await repository.save({
        draft: { ...draft, id: 'ddr_0002', staffId: otherStaffId },
        at: NOW,
      });
      expect(held).toMatchObject({
        kind: 'held',
        holder: { draftId: 'ddr_0001', staffId, staffDisplayName: expect.any(String) },
      });

      const extended = await repository.save({
        draft: { ...draft, reservedUntil: '2026-01-27T12:00:00Z' },
        at: NOW,
      });
      expect(extended).toMatchObject({
        kind: 'saved',
        draft: { id: 'ddr_0001', reservedUntil: '2026-01-27T12:00:00Z' },
      });
      expect(await repository.findLiveForSubmission({ submissionId, at: NOW })).toMatchObject({
        draftId: 'ddr_0001',
      });
    } finally {
      await database.dispose();
    }
  });

  it('publishes one decision with its commitment and marks the submission decided', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const staffId = await createStaffUser(database.db, {});
      const submissionId = await createSubmission(database.db, { authorId, wardId });
      const repository = createDecisionRepository(database.db);
      await database.db.insert(decisionDraft).values({
        id: 'ddr_0001',
        submissionId,
        staffId,
        type: 'commit',
        reservedUntil: '2026-01-27T09:00:00Z',
        createdAt: NOW,
        updatedAt: NOW,
      });

      const outcome = await repository.publish({
        decision: {
          id: 'dec_0001',
          submissionId,
          version: 1,
          type: 'commit',
          reason: 'The borehole is on the 2027 water programme.',
          signatoryId: staffId,
          publishedAt: NOW,
        },
        commitment: {
          id: 'com_0001',
          decisionId: 'dec_0001',
          submissionId,
          wardId,
          owner: 'Director, Water Resources',
          costBand: '5m_to_20m',
          targetDate: '2027-03-31',
          status: 'committed',
          withdrawnByAuthor: false,
          pillar: 'infrastructure',
          updatedAt: NOW,
        },
        decidedAt: NOW,
        discardDraftId: 'ddr_0001',
      });

      expect(outcome).toMatchObject({
        kind: 'published',
        decision: { id: 'dec_0001', version: 1 },
        commitment: { id: 'com_0001', status: 'committed' },
      });
      expect(await repository.findLive(submissionId)).toMatchObject({ id: 'dec_0001' });
      expect(await repository.findForSubmission(submissionId)).toMatchObject({ id: 'com_0001' });
      const stored = await database.db
        .select({ status: submission.status })
        .from(submission)
        .where(eq(submission.id, submissionId));
      expect(stored[0]?.status).toBe('decided');
      expect(await database.db.select().from(decisionDraft)).toHaveLength(0);

      // `C-038`: the projection follows the publication inside the same unit of work, so a search
      // run straight after it returns the answered status rather than `awaiting_decision`.
      const projected = await database.db
        .select({ status: searchDocument.status, refreshedAt: searchDocument.refreshedAt })
        .from(searchDocument)
        .where(eq(searchDocument.submissionId, submissionId));
      expect(projected).toEqual([{ status: 'decided', refreshedAt: NOW }]);

      expect(
        await repository.publish({
          decision: {
            id: 'dec_0002',
            submissionId,
            version: 1,
            type: 'decline',
            reason: 'No.',
            signatoryId: staffId,
            publishedAt: NOW,
          },
          commitment: null,
          decidedAt: NOW,
        }),
      ).toMatchObject({ kind: 'live_exists', decision: { id: 'dec_0001' } });
    } finally {
      await database.dispose();
    }
  });

  it('revises into a new version and updates the existing commitment in place', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const staffId = await createStaffUser(database.db, {});
      const submissionId = await createSubmission(database.db, { authorId, wardId });
      const repository = createDecisionRepository(database.db);
      await repository.publish({
        decision: {
          id: 'dec_0001',
          submissionId,
          version: 1,
          type: 'commit',
          reason: 'The borehole is on the 2027 water programme.',
          signatoryId: staffId,
          publishedAt: NOW,
        },
        commitment: {
          id: 'com_0001',
          decisionId: 'dec_0001',
          submissionId,
          wardId,
          owner: 'Director, Water Resources',
          costBand: '5m_to_20m',
          targetDate: '2027-03-31',
          status: 'committed',
          withdrawnByAuthor: false,
          pillar: 'infrastructure',
          updatedAt: NOW,
        },
        decidedAt: NOW,
      });

      const outcome = await repository.revise({
        decision: {
          id: 'dec_0002',
          submissionId,
          version: 2,
          type: 'commit',
          reason: 'The programme slipped to the second quarter.',
          signatoryId: staffId,
          supersedesDecisionId: 'dec_0001',
          publishedAt: at(7),
        },
        commitment: {
          id: 'com_0001',
          decisionId: 'dec_0002',
          submissionId,
          wardId,
          owner: 'Director, Water Resources',
          costBand: '5m_to_20m',
          targetDate: '2027-06-30',
          status: 'committed',
          withdrawnByAuthor: false,
          pillar: 'infrastructure',
          updatedAt: at(7),
        },
        at: at(7),
      });

      expect(outcome).toMatchObject({
        kind: 'published',
        decision: { id: 'dec_0002', version: 2 },
        commitment: { id: 'com_0001', targetDate: '2027-06-30' },
      });
      expect(await repository.findLive(submissionId)).toMatchObject({ id: 'dec_0002' });
      expect(await repository.listVersions(submissionId)).toHaveLength(2);

      // `C-044`: a revision keeps the answer decided and refreshes the projection row rather than
      // adding a second document for the same submission.
      const projected = await database.db
        .select({ status: searchDocument.status, refreshedAt: searchDocument.refreshedAt })
        .from(searchDocument)
        .where(eq(searchDocument.submissionId, submissionId));
      expect(projected).toEqual([{ status: 'decided', refreshedAt: at(7) }]);

      expect(
        await repository.revise({
          decision: {
            id: 'dec_0003',
            submissionId,
            version: 3,
            type: 'decline',
            reason: 'No.',
            signatoryId: staffId,
            supersedesDecisionId: 'dec_0001',
            publishedAt: at(8),
          },
          commitment: null,
          at: at(8),
        }),
      ).toMatchObject({ kind: 'stale' });
    } finally {
      await database.dispose();
    }
  });

  it('reads the queue by deadline and leaves excluded rows out', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, { name: 'Ward IV, Agbowo' });
      const otherWardId = await createWard(database.db, { name: 'Ward V, Bodija' });
      const authorId = await createMember(database.db, { wardId });
      const repository = createDecisionRepository(database.db);

      const overdueId = await createSubmission(database.db, {
        authorId,
        wardId,
        reference: 'ODP-000001',
        submittedAt: at(-30),
      });
      const dueId = await createSubmission(database.db, {
        authorId,
        wardId: otherWardId,
        reference: 'ODP-000002',
        submittedAt: at(-7, NOW),
      });
      await createSubmission(database.db, {
        authorId,
        wardId,
        reference: 'ODP-000003',
        status: 'withheld',
        submittedAt: at(-3),
      });
      const outOfAreaId = await createSubmission(database.db, {
        authorId,
        wardId,
        reference: 'ODP-000004',
        submittedAt: at(-3),
      });
      await database.db
        .update(submission)
        .set({ locationScope: 'out_of_state' })
        .where(eq(submission.id, outOfAreaId));
      const decidedId = await createSubmission(database.db, {
        authorId,
        wardId,
        reference: 'ODP-000005',
        status: 'decided',
        submittedAt: at(-10),
      });
      const staffId = await createStaffUser(database.db, {});
      await createDecision(database.db, {
        submissionId: decidedId,
        signatoryId: staffId,
        publishedAt: at(-5),
      });

      const page = await repository.readQueue({ state: 'all', limit: 20, at: NOW });
      expect(page.rows.map((row) => row.submissionId)).toEqual([overdueId, decidedId, dueId]);
      expect(page.rows[0]).toMatchObject({ reference: 'ODP-000001', daysOverdue: 30 });
      expect(page.rows[2]).toMatchObject({ reference: 'ODP-000002', daysOverdue: null });
      expect(page.rows[2]?.ward).toMatchObject({ name: 'Ward V, Bodija' });
      expect(page.overdueCount).toBe(1);

      const overdue = await repository.readQueue({ state: 'overdue', limit: 20, at: NOW });
      expect(overdue.rows.map((row) => row.reference)).toEqual(['ODP-000001']);

      // `C-040`: the queue's own state is the work still owed, so the decided row stays out of it.
      const awaiting = await repository.readQueue({ state: 'awaiting', limit: 20, at: NOW });
      expect(awaiting.rows.map((row) => row.reference)).toEqual(['ODP-000001', 'ODP-000002']);
      expect(awaiting.overdueCount).toBe(1);

      const due = await repository.readQueue({ state: 'due', limit: 20, at: NOW });
      expect(due.rows.map((row) => row.reference)).toEqual(['ODP-000002']);

      const page1 = await repository.readQueue({ state: 'all', limit: 2, at: NOW });
      expect(page1.rows).toHaveLength(2);
      expect(page1.nextCursor).not.toBeNull();
      const page2 = await repository.readQueue({
        state: 'all',
        limit: 2,
        at: NOW,
        ...(page1.nextCursor === null ? {} : { cursor: page1.nextCursor }),
      });
      expect(page2.rows.map((row) => row.reference)).toEqual(['ODP-000002']);
    } finally {
      await database.dispose();
    }
  });

  it('computes the answer rate and lists the overdue set from the record', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const staffId = await createStaffUser(database.db, {});
      const repository = createDecisionRepository(database.db);

      const answeredId = await createSubmission(database.db, {
        authorId,
        wardId,
        reference: 'ODP-000001',
        submittedAt: at(-20, NOW),
        status: 'decided',
      });
      await createDecision(database.db, {
        submissionId: answeredId,
        signatoryId: staffId,
        publishedAt: at(-10, NOW),
      });
      const lateId = await createSubmission(database.db, {
        authorId,
        wardId,
        reference: 'ODP-000002',
        submittedAt: at(-20, NOW),
        status: 'decided',
      });
      await createDecision(database.db, {
        submissionId: lateId,
        signatoryId: staffId,
        publishedAt: at(3, NOW),
      });
      await createSubmission(database.db, {
        authorId,
        wardId,
        reference: 'ODP-000003',
        submittedAt: at(-5, NOW),
        status: 'withheld',
      });
      await createSubmission(database.db, {
        authorId,
        wardId,
        reference: 'ODP-000004',
        submittedAt: at(-5, NOW),
        status: 'withdrawn',
        withdrawnAt: at(-4, NOW),
      });
      await createSubmission(database.db, {
        authorId,
        wardId,
        reference: 'ODP-000006',
        submittedAt: at(-40, NOW),
      });
      const outOfAreaId = await createSubmission(database.db, {
        authorId,
        wardId,
        reference: 'ODP-000005',
        submittedAt: at(-5, NOW),
      });
      await database.db
        .update(submission)
        .set({ locationScope: 'out_of_state' })
        .where(eq(submission.id, outOfAreaId));

      const counts = await repository.readAnswerRate({
        periodStart: at(-30, NOW),
        periodEnd: NOW,
        at: NOW,
      });
      expect(counts).toMatchObject({
        answeredWithin21Days: 1,
        eligible: 3,
        excludedOutOfArea: 1,
        excludedWithdrawnBeforeDecision: 1,
        withheldInDenominator: 1,
      });

      const overdue = await repository.listOverdue({ at: NOW, limit: 50 });
      expect(overdue.map((row) => row.reference)).toEqual(['ODP-000006']);
    } finally {
      await database.dispose();
    }
  });

  it('replays an idempotent answer from the durable store', async () => {
    const database = await createTestDatabase();
    try {
      const repository = createDecisionRepository(database.db);
      expect(await repository.read('key-1')).toBeNull();
      await repository.record('key-1', { fingerprint: 'abc', result: { ok: true } }, NOW);
      expect(await repository.read('key-1')).toEqual({
        fingerprint: 'abc',
        result: { ok: true },
      });
    } finally {
      await database.dispose();
    }
  });
});
