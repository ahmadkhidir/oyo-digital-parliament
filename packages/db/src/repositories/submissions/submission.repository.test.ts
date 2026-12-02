/**
 * The submission repository and public record (`C-014`, `C-015`, `C-023`, `C-072`).
 *
 * Proves reference allocation, the withdrawal state, the ward list and the record read: ward, author
 * display name, live and superseded decisions, commitment, the active backing summary and its held or
 * published count, published comments and the legal note. No member identifier, real name or telephone
 * number appears in the read.
 */
import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createSubmissionRepository } from './submission.repository.ts';
import { backing } from '../../schema/backing.ts';
import { comment } from '../../schema/comment.ts';
import { commitment } from '../../schema/commitment.ts';
import { legalReview } from '../../schema/legal-review.ts';
import {
  createDecision,
  createMember,
  createStaffUser,
  createTestDatabase,
  createWard,
  T0,
} from '../../testing/index.ts';
import type { NewSubmission } from '@odp/domain';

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

/** The instant `hours` from now, in `C-001` form; the anomaly rule reads the trailing day from now. */
function hoursFromNow(hours: number): string {
  return new Date(Date.now() + hours * 60 * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Records `count` active backings on one submission, each from its own member.
 *
 * The member's own creation time is what the daily volume rule counts (`FEAT-005`, `C-085`), so a
 * caller places both instants inside or outside the trailing day deliberately.
 */
async function insertBackings(
  database: Awaited<ReturnType<typeof createTestDatabase>>,
  input: {
    readonly submissionId: string;
    readonly wardId: string;
    readonly count: number;
    readonly backedAt: string;
    readonly memberCreatedAt: string;
    readonly offset?: number;
  },
): Promise<void> {
  const rows = [];
  for (let index = 0; index < input.count; index += 1) {
    const memberId = await createMember(database.db, {
      wardId: input.wardId,
      createdAt: input.memberCreatedAt,
    });
    rows.push({
      id: `bkg_${String((input.offset ?? 0) + index + 1).padStart(4, '0')}`,
      submissionId: input.submissionId,
      memberId,
      identityStateAtBacking: 'registered' as const,
      wardIdAtBacking: input.wardId,
      state: 'active' as const,
      createdAt: input.backedAt,
    });
  }
  await database.db.insert(backing).values(rows);
}

describe('submission repository', () => {
  it('allocates a unique sequential public reference under concurrent publications', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const repository = createSubmissionRepository(database.db);

      const [first, second] = await Promise.all([
        repository.create(candidate({ id: 'sub_0001', authorId, wardId })),
        repository.create(candidate({ id: 'sub_0002', authorId, wardId })),
      ]);

      expect(first.reference).toMatch(/^ODP-[0-9]{6}$/);
      expect(second.reference).toMatch(/^ODP-[0-9]{6}$/);
      expect(new Set([first.reference, second.reference])).toEqual(
        new Set(['ODP-000001', 'ODP-000002']),
      );
    } finally {
      await database.dispose();
    }
  });

  it('withdraws once and refuses a second withdrawal', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const repository = createSubmissionRepository(database.db);
      const created = await repository.create(
        candidate({ id: 'sub_0001', authorId, wardId, status: 'decided' }),
      );

      expect(
        await repository.markWithdrawn({
          submissionId: created.id,
          withdrawnAt: '2026-01-06T00:00:00Z',
        }),
      ).toBe(true);
      expect(await repository.findByReference(created.reference)).toMatchObject({
        status: 'withdrawn',
        withdrawnAt: '2026-01-06T00:00:00Z',
      });
      expect(
        await repository.markWithdrawn({
          submissionId: created.id,
          withdrawnAt: '2026-01-07T00:00:00Z',
        }),
      ).toBe(false);
    } finally {
      await database.dispose();
    }
  });

  it('counts every backing row the submission ever gathered', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const supporter = await createMember(database.db, { wardId });
      const repository = createSubmissionRepository(database.db);
      const created = await repository.create(candidate({ id: 'sub_0001', authorId, wardId }));

      await database.db.insert(backing).values([
        {
          id: 'bkg_0001',
          submissionId: created.id,
          memberId: supporter,
          identityStateAtBacking: 'checked',
          wardIdAtBacking: wardId,
          state: 'active',
          createdAt: T0,
        },
        {
          id: 'bkg_0002',
          submissionId: created.id,
          memberId: authorId,
          identityStateAtBacking: 'registered',
          wardIdAtBacking: wardId,
          state: 'withdrawn',
          createdAt: T0,
        },
      ]);

      expect(await repository.countBackings(created.id)).toBe(2);
    } finally {
      await database.dispose();
    }
  });

  it('lists a ward’s published submissions only, newest first, with a cursor', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const repository = createSubmissionRepository(database.db);

      const older = await repository.create(
        candidate({ id: 'sub_0001', authorId, wardId, submittedAt: '2026-01-01T00:00:00Z' }),
      );
      const newer = await repository.create(
        candidate({ id: 'sub_0002', authorId, wardId, submittedAt: '2026-01-02T00:00:00Z' }),
      );
      await repository.create(candidate({ id: 'sub_0003', authorId, wardId, status: 'withheld' }));
      await repository.create(
        candidate({ id: 'sub_0004', authorId, wardId, status: 'withdrawn', withdrawnAt: T0 }),
      );
      await repository.create(
        candidate({ id: 'sub_0005', authorId, wardId, status: 'out_of_area' }),
      );

      const first = await repository.listByWard({ wardId, limit: 1 });
      expect(first.submissions.map((row) => row.id)).toEqual([newer.id]);
      expect(first.nextCursor).not.toBeNull();

      const second = await repository.listByWard({
        wardId,
        limit: 1,
        ...(first.nextCursor === null ? {} : { cursor: first.nextCursor }),
      });
      expect(second.submissions.map((row) => row.id)).toEqual([older.id]);
      expect(second.nextCursor).toBeNull();
    } finally {
      await database.dispose();
    }
  });

  it('excludes the member’s own submissions from the similarity corpus', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const memberId = await createMember(database.db, { wardId });
      const otherId = await createMember(database.db, { wardId });
      const repository = createSubmissionRepository(database.db);
      const own = await repository.create(
        candidate({ id: 'sub_0001', authorId: memberId, wardId }),
      );
      const other = await repository.create(
        candidate({ id: 'sub_0002', authorId: otherId, wardId }),
      );

      const rows = await repository.listForSimilarity({
        wardId,
        excludeAuthorId: memberId,
        limit: 10,
      });
      expect(rows.map((row) => row.id)).toEqual([other.id]);
      expect(rows.map((row) => row.id)).not.toContain(own.id);
    } finally {
      await database.dispose();
    }
  });

  it('assembles the public record with its decision, commitment, backing summary and comments', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, { name: 'Ward IV, Agbowo' });
      const authorId = await createMember(database.db, { wardId, displayName: 'Seun A.' });
      const supporter = await createMember(database.db, { wardId, displayName: 'Bola' });
      const signatoryId = await createStaffUser(database.db, { fullName: 'A. Balogun' });
      const repository = createSubmissionRepository(database.db);
      const created = await repository.create(
        candidate({ id: 'sub_0001', authorId, wardId, status: 'decided' }),
      );
      const rootDecisionId = await createDecision(database.db, {
        submissionId: created.id,
        signatoryId,
        type: 'decline',
        reason: 'An earlier answer.',
        version: 1,
        publishedAt: '2026-01-05T00:00:00Z',
      });
      const decisionId = await createDecision(database.db, {
        submissionId: created.id,
        signatoryId,
        type: 'commit',
        reason: 'The borehole is on the 2027 water programme.',
        version: 2,
        supersedesDecisionId: rootDecisionId,
        publishedAt: '2026-01-06T00:00:00Z',
      });
      await database.db.insert(commitment).values({
        id: 'com_0001',
        decisionId,
        submissionId: created.id,
        wardId,
        owner: 'Director, Water Resources',
        costBand: '5m_to_20m',
        targetDate: '2027-03-31',
        status: 'committed',
        statusReason: null,
        budgetLineReference: null,
        budgetLineDescription: null,
        budgetLineAmount: null,
        budgetLineConfirmedById: null,
        budgetLineConfirmedAt: null,
        withdrawnByAuthor: false,
        authorWithdrawnAt: null,
        pillar: 'infrastructure',
        updatedAt: T0,
      });
      await database.db.insert(backing).values([
        {
          id: 'bkg_0001',
          submissionId: created.id,
          memberId: supporter,
          identityStateAtBacking: 'checked',
          wardIdAtBacking: wardId,
          state: 'active',
          createdAt: T0,
        },
      ]);
      await database.db.insert(comment).values([
        {
          id: 'cmt_0001',
          submissionId: created.id,
          authorId: supporter,
          body: 'Same at the next street.',
          status: 'published',
          routingFlag: 'ordinary',
          createdAt: '2026-01-06T00:00:00Z',
        },
        {
          id: 'cmt_0002',
          submissionId: created.id,
          authorId: supporter,
          body: 'Removed text.',
          status: 'removed',
          routingFlag: 'abuse_or_threat',
          createdAt: '2026-01-07T00:00:00Z',
        },
      ]);

      const record = await repository.read({ reference: created.reference, commentLimit: 20 });
      expect(record).not.toBeNull();
      if (record === null) return;

      expect(record.submission).toMatchObject({
        reference: created.reference,
        authorDisplayName: 'Seun A.',
        ward: { id: wardId, name: 'Ward IV, Agbowo' },
        status: 'decided',
        backing: {
          backingCount: 1,
          checkedBackingCount: 1,
          countState: 'published',
          wardSpread: [{ wardId, count: 1 }],
        },
      });
      // No member identifier is published by the read.
      expect(JSON.stringify(record.submission)).not.toContain(authorId);
      expect(record.decision).toMatchObject({
        version: 2,
        type: 'commit',
        signatoryDisplayName: 'A. Balogun',
      });
      expect(record.commitment).toMatchObject({ id: 'com_0001', status: 'committed' });
      expect(record.discussion.comments.map((row) => row.id)).toEqual(['cmt_0001']);
      expect(record.legalNote).toBeNull();
    } finally {
      await database.dispose();
    }
  });

  it('holds the public count when the daily volume rule flags the backing', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const repository = createSubmissionRepository(database.db);
      const created = await repository.create(candidate({ id: 'sub_0001', authorId, wardId }));

      // 51 backings today from accounts created in the last seven days: the first count above the
      // limit, so the record must state the count is under review rather than publish it as settled.
      await insertBackings(database, {
        submissionId: created.id,
        wardId,
        count: 51,
        backedAt: hoursFromNow(-1),
        memberCreatedAt: hoursFromNow(-2),
      });

      const record = await repository.read({ reference: created.reference, commentLimit: 20 });
      expect(record?.submission.backing).toMatchObject({
        backingCount: 51,
        countState: 'under_review',
      });
    } finally {
      await database.dispose();
    }
  });

  it('publishes a count at the limit and one whose concentration has left the trailing day', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const repository = createSubmissionRepository(database.db);
      const created = await repository.create(candidate({ id: 'sub_0001', authorId, wardId }));

      // 50 backings is the ceiling the rule fixes, so the count is published at the boundary.
      await insertBackings(database, {
        submissionId: created.id,
        wardId,
        count: 50,
        backedAt: hoursFromNow(-1),
        memberCreatedAt: hoursFromNow(-2),
      });
      const atLimit = await repository.read({ reference: created.reference, commentLimit: 20 });
      expect(atLimit?.submission.backing).toMatchObject({
        backingCount: 50,
        countState: 'published',
      });

      // A 51st backing from outside the trailing day is still counted, and does not hold the count:
      // the rule reads the day at the instant of the read, not the submission's whole history.
      await insertBackings(database, {
        submissionId: created.id,
        wardId,
        count: 1,
        backedAt: hoursFromNow(-30),
        memberCreatedAt: hoursFromNow(-31),
        offset: 50,
      });
      const after = await repository.read({ reference: created.reference, commentLimit: 20 });
      expect(after?.submission.backing).toMatchObject({
        backingCount: 51,
        countState: 'published',
      });
    } finally {
      await database.dispose();
    }
  });

  it('marks the live decision and keeps the superseded one readable', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const signatoryId = await createStaffUser(database.db, {});
      const repository = createSubmissionRepository(database.db);
      const created = await repository.create(
        candidate({ id: 'sub_0001', authorId, wardId, status: 'decided' }),
      );
      const root = await createDecision(database.db, {
        submissionId: created.id,
        signatoryId,
        type: 'decline',
        version: 1,
      });
      const revision = await createDecision(database.db, {
        submissionId: created.id,
        signatoryId,
        type: 'commit',
        version: 2,
        supersedesDecisionId: root,
      });

      const record = await repository.read({ reference: created.reference, commentLimit: 20 });
      expect(record?.decision?.id).toBe(revision);
      expect(record?.supersededDecisions.map((row) => row.id)).toEqual([root]);
    } finally {
      await database.dispose();
    }
  });

  it('opens a legal case on declaration and derives its review date', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const repository = createSubmissionRepository(database.db);
      const created = await repository.create(
        candidate({
          id: 'sub_0001',
          authorId,
          wardId,
          status: 'withheld',
          containsNamedEntity: true,
        }),
      );

      const reviewId = await repository.openForDeclaration({
        reviewId: 'lrv_0001',
        submissionId: created.id,
        requestedById: authorId,
        reason: 'AUTHOR_DECLARED_NAMED_ENTITY',
        publicNote: 'This submission is held for legal review before it is published.',
        requestedAt: '2026-01-05T09:00:00Z',
      });
      expect(reviewId).toBe('lrv_0001');

      expect(await repository.findOpenForSubmission(created.id)).toEqual({
        reviewId: 'lrv_0001',
        reviewAt: '2026-02-04T09:00:00Z',
      });

      // A date the reviewer recorded is what a withdrawal reports (`#226`).
      await database.db
        .update(legalReview)
        .set({ reviewAt: '2026-01-20T09:00:00Z' })
        .where(eq(legalReview.id, 'lrv_0001'));
      expect(await repository.findOpenForSubmission(created.id)).toEqual({
        reviewId: 'lrv_0001',
        reviewAt: '2026-01-20T09:00:00Z',
      });

      const record = await repository.read({ reference: created.reference, commentLimit: 20 });
      // The declaration holds the record: its status stays withheld for My Record, and the note is
      // the only published reason until a reviewer decides the case.
      expect(record?.submission.status).toBe('withheld');
      expect(record?.legalNote).toBe(
        'This submission is held for legal review before it is published.',
      );
    } finally {
      await database.dispose();
    }
  });

  it('marks the commitment when the author withdraws', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const signatoryId = await createStaffUser(database.db, {});
      const repository = createSubmissionRepository(database.db);
      const created = await repository.create(
        candidate({ id: 'sub_0001', authorId, wardId, status: 'decided' }),
      );
      const decisionId = await createDecision(database.db, {
        submissionId: created.id,
        signatoryId,
        type: 'commit',
      });
      await database.db.insert(commitment).values({
        id: 'com_0001',
        decisionId,
        submissionId: created.id,
        wardId,
        owner: 'Director',
        costBand: '5m_to_20m',
        targetDate: '2027-03-31',
        status: 'committed',
        statusReason: null,
        budgetLineReference: null,
        budgetLineDescription: null,
        budgetLineAmount: null,
        budgetLineConfirmedById: null,
        budgetLineConfirmedAt: null,
        withdrawnByAuthor: false,
        authorWithdrawnAt: null,
        pillar: 'infrastructure',
        updatedAt: T0,
      });

      expect(
        await repository.markWithdrawnByAuthor({
          submissionId: created.id,
          withdrawnAt: '2026-01-06T00:00:00Z',
        }),
      ).toEqual({
        id: 'com_0001',
        withdrawnByAuthor: true,
        authorWithdrawnAt: '2026-01-06T00:00:00Z',
      });

      const record = await repository.read({ reference: created.reference, commentLimit: 20 });
      expect(record?.commitment).toMatchObject({ withdrawnByAuthor: true });
    } finally {
      await database.dispose();
    }
  });

  it('returns null for an unknown reference', async () => {
    const database = await createTestDatabase();
    try {
      const repository = createSubmissionRepository(database.db);
      expect(await repository.read({ reference: 'ODP-999999', commentLimit: 20 })).toBeNull();
      expect(await repository.findByReference('ODP-999999')).toBeNull();
    } finally {
      await database.dispose();
    }
  });
});
