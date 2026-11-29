/**
 * Backing persistence (`schema.md` Backing; `C-017`, `C-018`, `C-085`).
 *
 * One repository implements the backing port, and nothing else writes this table. The write half records
 * one active backing per member per submission and turns a withdrawal or an anomaly void into a state
 * change; the read half answers the two questions the domain asks: the active tally with its ward
 * spread, and the trailing day's activity the concentration rule evaluates.
 *
 * The partial unique index on `(submission_id, member_id) where state = 'active'` is the database half
 * of `C-017`'s `CONFLICT_DUPLICATE_BACKING`, so the insert asks the database to drop a second active row
 * rather than checking and then racing. A withdrawn or voided row stays readable and does not block a
 * later re-backing, which is why the index is partial rather than plain.
 */
import { and, asc, desc, eq, gte, lte, ne, sql } from 'drizzle-orm';
import type {
  Backing,
  BackingActivityQuery,
  BackingDayActivity,
  BackingPort,
  BackingTally,
  NewBacking,
} from '@odp/domain';
import { executorOf, type Executor } from '../../client.ts';
import { backing } from '../../schema/backing.ts';
import { member } from '../../schema/member.ts';

/** One repository implements the backing port; nothing else writes the table. */
export type BackingRepository = BackingPort;

/** Maps a stored row to the domain type. */
function toBacking(row: typeof backing.$inferSelect): Backing {
  return {
    id: row.id,
    submissionId: row.submissionId,
    memberId: row.memberId,
    identityStateAtBacking: row.identityStateAtBacking,
    wardIdAtBacking: row.wardIdAtBacking,
    state: row.state,
    createdAt: row.createdAt,
  };
}

/**
 * Builds the backing repository bound to an executor.
 *
 * @param executor - The client, or the transaction the calling use case already holds.
 */
export function createBackingRepository(executor: Executor): BackingRepository {
  const db = executorOf(executor);

  /** The predicate the anomaly window and the ward spread share: one submission, one trailing day. */
  const inWindow = (input: BackingActivityQuery) =>
    and(
      eq(backing.submissionId, input.submissionId),
      ne(backing.state, 'voided'),
      gte(backing.createdAt, input.from),
      lte(backing.createdAt, input.to),
    );

  return {
    async create(input: NewBacking) {
      const inserted = await db
        .insert(backing)
        .values({
          id: input.id,
          submissionId: input.submissionId,
          memberId: input.memberId,
          identityStateAtBacking: input.identityStateAtBacking,
          wardIdAtBacking: input.wardIdAtBacking,
          state: 'active',
          createdAt: input.createdAt,
        })
        // `C-017`: at most one active backing per member per submission; a duplicate is answered by the
        // caller as a conflict rather than by overwriting the row that already holds the support.
        .onConflictDoNothing({
          target: [backing.submissionId, backing.memberId],
          where: sql`${backing.state} = 'active'`,
        })
        .returning();
      const row = inserted[0];
      return row === undefined ? null : toBacking(row);
    },

    async findById(backingId) {
      const rows = await db.select().from(backing).where(eq(backing.id, backingId)).limit(1);
      const row = rows[0];
      return row === undefined ? null : toBacking(row);
    },

    async findLatestForMember(input) {
      // An active row is the one the member's own action addresses. When none is active, the newest
      // row decides whether the answer is a conflict (withdrawn) or a not-found (voided).
      const rows = await db
        .select()
        .from(backing)
        .where(
          and(eq(backing.submissionId, input.submissionId), eq(backing.memberId, input.memberId)),
        )
        .orderBy(
          desc(sql`case when ${backing.state} = 'active' then 1 else 0 end`),
          desc(backing.createdAt),
          desc(backing.id),
        )
        .limit(1);
      const row = rows[0];
      return row === undefined ? null : toBacking(row);
    },

    async markWithdrawn(backingId) {
      const updated = await db
        .update(backing)
        .set({ state: 'withdrawn' })
        .where(and(eq(backing.id, backingId), eq(backing.state, 'active')))
        .returning();
      const row = updated[0];
      return row === undefined ? null : toBacking(row);
    },

    async markVoided(backingId) {
      const updated = await db
        .update(backing)
        .set({ state: 'voided' })
        .where(and(eq(backing.id, backingId), eq(backing.state, 'active')))
        .returning();
      const row = updated[0];
      return row === undefined ? null : toBacking(row);
    },

    async tally(submissionId): Promise<BackingTally> {
      const counts = await db
        .select({
          total: sql<number>`count(*) filter (where ${backing.state} = 'active')`,
          checked: sql<number>`count(*) filter (where ${backing.state} = 'active' and ${backing.identityStateAtBacking} = 'checked')`,
        })
        .from(backing)
        .where(eq(backing.submissionId, submissionId));

      // Read path: `backing_ward_idx` serves the ward spread of a submission's active backings.
      const spread = await db
        .select({ wardId: backing.wardIdAtBacking, count: sql<number>`count(*)` })
        .from(backing)
        .where(and(eq(backing.submissionId, submissionId), eq(backing.state, 'active')))
        .groupBy(backing.wardIdAtBacking)
        .orderBy(desc(sql`count(*)`), asc(backing.wardIdAtBacking));

      return {
        backingCount: Number(counts[0]?.total ?? 0),
        checkedBackingCount: Number(counts[0]?.checked ?? 0),
        wardSpread: spread.map((entry) => ({
          wardId: entry.wardId,
          count: Number(entry.count),
        })),
      };
    },

    async readDayActivity(input): Promise<BackingDayActivity> {
      const totals = await db
        .select({
          window: sql<number>`count(*)`,
          // `C-085`: the volume rule counts accounts created in the last seven days.
          newAccounts: sql<number>`count(*) filter (where ${member.createdAt} >= ${input.newAccountSince})`,
        })
        .from(backing)
        .innerJoin(member, eq(member.id, backing.memberId))
        .where(inWindow(input));

      // Read path: `backing_submission_idx` filters the submission, then the day predicate narrows it.
      const wards = await db
        .select({ wardId: backing.wardIdAtBacking, count: sql<number>`count(*)` })
        .from(backing)
        .where(inWindow(input))
        .groupBy(backing.wardIdAtBacking)
        .orderBy(desc(sql`count(*)`), asc(backing.wardIdAtBacking));

      return {
        windowBackings: Number(totals[0]?.window ?? 0),
        newAccountBackings: Number(totals[0]?.newAccounts ?? 0),
        wardBackings: wards.map((entry) => ({
          wardId: entry.wardId,
          count: Number(entry.count),
        })),
      };
    },
  } satisfies BackingRepository;
}
