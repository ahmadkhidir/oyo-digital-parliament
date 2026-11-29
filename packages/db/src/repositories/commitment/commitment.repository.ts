/**
 * Commitment persistence (`schema.md` Commitment, CommitmentStatusChange; `C-045`, `C-074`).
 *
 * One repository implements the register's port. A status change is a conditional update on the status
 * the caller saw, followed by the recorded move in the same transaction, so two staff cannot each
 * record a different transition from the same starting point, and the movement history a quarterly card
 * reads is written with the row it describes.
 *
 * Nothing here deletes: a dropped commitment stays in the register with its reason, and the withdrawal
 * marker on a commitment belongs to the submission withdrawal (`C-015`), not to this file.
 */
import { and, eq, sql } from 'drizzle-orm';
import type {
  Commitment,
  CommitmentCase,
  CommitmentDecision,
  CommitmentPort,
  CommitmentStatusChange,
  CommitmentStatusChangeOutcome,
} from '@odp/domain';
import { executorOf, isTransactionScope, withTransaction, type Executor } from '../../client.ts';
import { commitment } from '../../schema/commitment.ts';
import { commitmentStatusChange } from '../../schema/commitment-status-change.ts';
import { decision } from '../../schema/decision.ts';
import { submission } from '../../schema/submission.ts';

/** One repository implements the commitment port and the reads a standalone creation needs. */
export type CommitmentRepository = CommitmentPort & {
  findLive(submissionId: string): Promise<CommitmentDecision | null>;
  findCaseById(submissionId: string): Promise<CommitmentCase | null>;
};

function toCommitment(row: typeof commitment.$inferSelect): Commitment {
  return {
    id: row.id,
    decisionId: row.decisionId,
    submissionId: row.submissionId,
    wardId: row.wardId,
    owner: row.owner,
    costBand: row.costBand,
    targetDate: row.targetDate,
    status: row.status,
    ...(row.statusReason === null ? {} : { statusReason: row.statusReason }),
    withdrawnByAuthor: row.withdrawnByAuthor,
    ...(row.authorWithdrawnAt === null ? {} : { authorWithdrawnAt: row.authorWithdrawnAt }),
    pillar: row.pillar,
    updatedAt: row.updatedAt,
  };
}

function toStatusChange(row: typeof commitmentStatusChange.$inferSelect): CommitmentStatusChange {
  return {
    id: row.id,
    commitmentId: row.commitmentId,
    fromStatus: row.fromStatus,
    toStatus: row.toStatus,
    reason: row.reason,
    changedById: row.changedById,
    changedAt: row.changedAt,
  };
}

/**
 * Builds the commitment repository bound to an executor.
 *
 * @param executor - The client, or the transaction the calling use case already holds.
 */
export function createCommitmentRepository(executor: Executor): CommitmentRepository {
  const db = executorOf(executor);

  return {
    async findById(commitmentId) {
      const rows = await db
        .select()
        .from(commitment)
        .where(eq(commitment.id, commitmentId))
        .limit(1);
      const row = rows[0];
      return row === undefined ? null : toCommitment(row);
    },

    async findBySubmission(submissionId) {
      const rows = await db
        .select()
        .from(commitment)
        .where(eq(commitment.submissionId, submissionId))
        .limit(1);
      const row = rows[0];
      return row === undefined ? null : toCommitment(row);
    },

    async create(record) {
      const inserted = await db
        .insert(commitment)
        .values({
          id: record.id,
          decisionId: record.decisionId,
          submissionId: record.submissionId,
          wardId: record.wardId,
          owner: record.owner,
          costBand: record.costBand,
          targetDate: record.targetDate,
          status: record.status,
          statusReason: record.statusReason ?? null,
          withdrawnByAuthor: record.withdrawnByAuthor,
          authorWithdrawnAt: record.authorWithdrawnAt ?? null,
          pillar: record.pillar,
          updatedAt: record.updatedAt,
        })
        // `schema.md`: at most one commitment per decision and per submission; a second is a conflict
        // answered by the caller, never an overwrite of the promise already in the register.
        .onConflictDoNothing()
        .returning();
      const row = inserted[0];
      return row === undefined ? null : toCommitment(row);
    },

    async changeStatus(input): Promise<CommitmentStatusChangeOutcome> {
      const run = async (scope: Executor): Promise<CommitmentStatusChangeOutcome> => {
        const tx = executorOf(scope);
        const updated = await tx
          .update(commitment)
          .set({
            status: input.toStatus,
            statusReason: input.reason === '' ? null : input.reason,
            updatedAt: input.changedAt,
          })
          .where(
            and(eq(commitment.id, input.commitmentId), eq(commitment.status, input.fromStatus)),
          )
          .returning();
        const row = updated[0];
        if (row === undefined) {
          const current = await tx
            .select()
            .from(commitment)
            .where(eq(commitment.id, input.commitmentId))
            .limit(1);
          const existing = current[0];
          return existing === undefined
            ? { kind: 'missing' }
            : { kind: 'moved', commitment: toCommitment(existing) };
        }

        const changeRows = await tx
          .insert(commitmentStatusChange)
          .values({
            id: input.changeId,
            commitmentId: input.commitmentId,
            fromStatus: input.fromStatus,
            toStatus: input.toStatus,
            reason: input.reason,
            changedById: input.changedById,
            changedAt: input.changedAt,
          })
          .returning();
        const change = changeRows[0];
        if (change === undefined) throw new Error('the commitment status change returned no row');
        return {
          kind: 'changed',
          commitment: toCommitment(row),
          statusChange: toStatusChange(change),
        };
      };

      return isTransactionScope(executor) ? run(executor) : withTransaction(run, executor);
    },

    async findLive(submissionId) {
      const rows = await db
        .select({ id: decision.id, submissionId: decision.submissionId, type: decision.type })
        .from(decision)
        .where(
          and(
            eq(decision.submissionId, submissionId),
            // Explicit table names: inside a subquery a Drizzle column loses its qualification.
            sql`not exists (
              select 1 from decision as successor
              where successor.supersedes_decision_id = decision.id
            )`,
          ),
        )
        .limit(1);
      const row = rows[0];
      return row === undefined ? null : row;
    },

    async findCaseById(submissionId): Promise<CommitmentCase | null> {
      const rows = await db
        .select({
          id: submission.id,
          reference: submission.reference,
          wardId: submission.wardId,
          status: submission.status,
          submittedAt: submission.submittedAt,
        })
        .from(submission)
        .where(eq(submission.id, submissionId))
        .limit(1);
      const row = rows[0];
      if (row === undefined) return null;
      return {
        submissionId: row.id,
        reference: row.reference,
        ...(row.wardId === null ? {} : { wardId: row.wardId }),
        status: row.status,
        submittedAt: row.submittedAt,
      };
    },
  } satisfies CommitmentRepository;
}
