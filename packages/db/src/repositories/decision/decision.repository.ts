/**
 * Decision persistence (`schema.md` Decision, DecisionDraft, Commitment; `C-040` to `C-045`, `C-074`).
 *
 * One repository implements the decision surface's ports: the case read, the reservation with its
 * conditional write, the publication and revision that run in one transaction with their commitment
 * and the submission's decided state, the queue and answer-rate read, and the durable idempotency
 * records.
 *
 * Three properties are the adapter's to keep and are enforced here rather than by a caller:
 *
 * - **One live decision.** A publication takes a transaction-scoped advisory lock on the submission,
 *   checks for a live decision, and only then inserts. The partial unique indexes on `decision` remain
 *   the backstop, and a revision that no longer names the tip is refused as stale.
 * - **One reservation.** The draft save takes the same kind of lock and reads the live reservation
 *   before writing, so two staff cannot both hold the same case.
 * - **Nothing is erased.** A revision inserts a new row; the superseded version stays readable. The
 *   only removal this file performs is the private draft text, which `C-042` and `C-043` discard.
 */
import { and, asc, desc, eq, gt, inArray, lt, or, sql, type SQL } from 'drizzle-orm';
import type {
  Commitment,
  Decision,
  DecisionCase,
  DecisionCasePort,
  DecisionCommitmentPort,
  DecisionDraft,
  DecisionDraftPort,
  DecisionDraftSaveOutcome,
  DecisionIdempotencyPort,
  DecisionPort,
  DecisionQueuePage,
  DecisionQueuePort,
  DecisionQueueRow,
  DecisionWriteOutcome,
  OverdueSubmission,
  RecordedDecisionAnswer,
} from '@odp/domain';
import { decisionDueAt } from '@odp/domain';
import { executorOf, isTransactionScope, withTransaction, type Executor } from '../../client.ts';
import { refreshSubmissionSearchProjection } from '../../search/projection.ts';
import { commitment } from '../../schema/commitment.ts';
import { decision } from '../../schema/decision.ts';
import { decisionDraft } from '../../schema/decision-draft.ts';
import { idempotencyRecord } from '../../schema/idempotency-record.ts';
import { staffUser } from '../../schema/staff-user.ts';
import { submission } from '../../schema/submission.ts';
import { ward } from '../../schema/ward.ts';

/** The scope every decision surface claims for its idempotency records. */
const DECISION_SCOPE = 'decision';
/** `C-001`: an `Idempotency-Key` is remembered for 24 hours. */
const IDEMPOTENCY_WINDOW_SECONDS = 24 * 60 * 60;
/** `FEAT-007`: the answer clock. */
const DECISION_WINDOW_DAYS = 21;

const DAY_MS = 24 * 60 * 60 * 1000;

/** One repository implements the decision ports; nothing else writes these tables. */
export type DecisionRepository = DecisionCasePort &
  DecisionDraftPort &
  DecisionPort &
  DecisionCommitmentPort &
  DecisionQueuePort &
  DecisionIdempotencyPort;

function toDecision(row: typeof decision.$inferSelect): Decision {
  return {
    id: row.id,
    submissionId: row.submissionId,
    version: row.version,
    type: row.type,
    reason: row.reason,
    ...(row.authority === null ? {} : { authority: row.authority }),
    signatoryId: row.signatoryId,
    ...(row.supersedesDecisionId === null
      ? {}
      : { supersedesDecisionId: row.supersedesDecisionId }),
    publishedAt: row.publishedAt,
  };
}

function toDraft(row: typeof decisionDraft.$inferSelect): DecisionDraft {
  return {
    id: row.id,
    submissionId: row.submissionId,
    staffId: row.staffId,
    type: row.type,
    ...(row.reason === null ? {} : { reason: row.reason }),
    ...(row.authority === null ? {} : { authority: row.authority }),
    ...(row.owner === null ? {} : { owner: row.owner }),
    ...(row.costBand === null ? {} : { costBand: row.costBand }),
    ...(row.targetDate === null ? {} : { targetDate: row.targetDate }),
    ...(row.pillar === null ? {} : { pillar: row.pillar }),
    reservedUntil: row.reservedUntil,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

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

function encodeCursor(submissionId: string): string {
  return `cur_${submissionId.startsWith('sub_') ? submissionId.slice(4) : submissionId}`;
}

function decodeCursor(cursor: string | undefined): string | null {
  if (cursor === undefined || !/^cur_[0-9A-Z]{4,26}$/.test(cursor)) return null;
  return `sub_${cursor.slice(4)}`;
}

/** The instant `days` before an instant, in `C-001` form. */
function minusDays(instant: string, days: number): string {
  return new Date(Date.parse(instant) - days * DAY_MS).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Builds the decision repository bound to an executor.
 *
 * @param executor - The client, or the transaction the calling use case already holds.
 */
export function createDecisionRepository(executor: Executor): DecisionRepository {
  const db = executorOf(executor);

  /** Reads the live decision for a submission: the row no other row names as superseded. */
  async function liveDecision(submissionId: string): Promise<Decision | null> {
    const rows = await db
      .select()
      .from(decision)
      .where(
        and(
          eq(decision.submissionId, submissionId),
          // The predicate is written with explicit table names: inside a subquery Drizzle would drop
          // the qualification and the comparison would resolve to the subquery's own `id`.
          sql`not exists (
            select 1 from decision as successor
            where successor.supersedes_decision_id = decision.id
          )`,
        ),
      )
      .limit(1);
    const row = rows[0];
    return row === undefined ? null : toDecision(row);
  }

  /** Reads one submission as the case a decision answers. */
  async function readCase(where: SQL): Promise<DecisionCase | null> {
    const rows = await db.select().from(submission).where(where).limit(1);
    const row = rows[0];
    if (row === undefined) return null;
    const live = await liveDecision(row.id);
    return {
      submissionId: row.id,
      reference: row.reference,
      authorId: row.authorId,
      ...(row.wardId === null ? {} : { wardId: row.wardId }),
      status: row.status,
      locationScope: row.locationScope,
      submittedAt: row.submittedAt,
      ...(row.withdrawnAt === null ? {} : { withdrawnAt: row.withdrawnAt }),
      ...(live === null ? {} : { liveDecisionId: live.id }),
    };
  }

  return {
    async findByReference(reference) {
      const rows = await db
        .select({ id: submission.id })
        .from(submission)
        .where(eq(submission.reference, reference))
        .limit(1);
      const row = rows[0];
      return row === undefined ? null : readCase(eq(submission.id, row.id));
    },

    async findCaseById(submissionId) {
      return readCase(eq(submission.id, submissionId));
    },

    async findDraftById(draftId) {
      const rows = await db
        .select()
        .from(decisionDraft)
        .where(eq(decisionDraft.id, draftId))
        .limit(1);
      const row = rows[0];
      return row === undefined ? null : toDraft(row);
    },

    async findLiveForSubmission(input) {
      const rows = await db
        .select({
          draftId: decisionDraft.id,
          staffId: decisionDraft.staffId,
          staffDisplayName: staffUser.fullName,
          reservedUntil: decisionDraft.reservedUntil,
        })
        .from(decisionDraft)
        .innerJoin(staffUser, eq(staffUser.id, decisionDraft.staffId))
        .where(
          and(
            eq(decisionDraft.submissionId, input.submissionId),
            gt(decisionDraft.reservedUntil, input.at),
          ),
        )
        .orderBy(desc(decisionDraft.reservedUntil))
        .limit(1);
      return rows[0] ?? null;
    },

    async findLiveForStaff(input) {
      const rows = await db
        .select()
        .from(decisionDraft)
        .where(
          and(
            eq(decisionDraft.submissionId, input.submissionId),
            eq(decisionDraft.staffId, input.staffId),
            gt(decisionDraft.reservedUntil, input.at),
          ),
        )
        .orderBy(desc(decisionDraft.reservedUntil))
        .limit(1);
      const row = rows[0];
      return row === undefined ? null : toDraft(row);
    },

    async save(input): Promise<DecisionDraftSaveOutcome> {
      const run = async (scope: Executor): Promise<DecisionDraftSaveOutcome> => {
        const tx = executorOf(scope);
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`odp.decision.draft:${input.draft.submissionId}`}))`,
        );
        const live = await tx
          .select({
            draftId: decisionDraft.id,
            staffId: decisionDraft.staffId,
            staffDisplayName: staffUser.fullName,
            reservedUntil: decisionDraft.reservedUntil,
          })
          .from(decisionDraft)
          .innerJoin(staffUser, eq(staffUser.id, decisionDraft.staffId))
          .where(
            and(
              eq(decisionDraft.submissionId, input.draft.submissionId),
              gt(decisionDraft.reservedUntil, input.at),
            ),
          )
          .orderBy(desc(decisionDraft.reservedUntil))
          .limit(1);
        const holder = live[0];
        if (holder !== undefined && holder.staffId !== input.draft.staffId) {
          return { kind: 'held', holder };
        }
        if (holder !== undefined) {
          const updated = await tx
            .update(decisionDraft)
            .set({
              type: input.draft.type,
              reason: input.draft.reason ?? null,
              authority: input.draft.authority ?? null,
              owner: input.draft.owner ?? null,
              costBand: input.draft.costBand ?? null,
              targetDate: input.draft.targetDate ?? null,
              pillar: input.draft.pillar ?? null,
              reservedUntil: input.draft.reservedUntil,
              updatedAt: input.draft.updatedAt,
            })
            .where(eq(decisionDraft.id, holder.draftId))
            .returning();
          const row = updated[0];
          if (row === undefined) throw new Error('the decision draft update returned no row');
          return { kind: 'saved', draft: toDraft(row) };
        }
        const inserted = await tx
          .insert(decisionDraft)
          .values({
            id: input.draft.id,
            submissionId: input.draft.submissionId,
            staffId: input.draft.staffId,
            type: input.draft.type,
            reason: input.draft.reason ?? null,
            authority: input.draft.authority ?? null,
            owner: input.draft.owner ?? null,
            costBand: input.draft.costBand ?? null,
            targetDate: input.draft.targetDate ?? null,
            pillar: input.draft.pillar ?? null,
            reservedUntil: input.draft.reservedUntil,
            createdAt: input.draft.createdAt,
            updatedAt: input.draft.updatedAt,
          })
          .returning();
        const row = inserted[0];
        if (row === undefined) throw new Error('the decision draft insert returned no row');
        return { kind: 'saved', draft: toDraft(row) };
      };

      return isTransactionScope(executor) ? run(executor) : withTransaction(run, executor);
    },

    async discard(draftId) {
      const removed = await db
        .delete(decisionDraft)
        .where(eq(decisionDraft.id, draftId))
        .returning({ id: decisionDraft.id });
      return removed.length === 1;
    },

    async discardForSubmission(submissionId) {
      await db.delete(decisionDraft).where(eq(decisionDraft.submissionId, submissionId));
    },

    async findLive(submissionId) {
      return liveDecision(submissionId);
    },

    async findVersion(decisionId) {
      const rows = await db.select().from(decision).where(eq(decision.id, decisionId)).limit(1);
      const row = rows[0];
      return row === undefined ? null : toDecision(row);
    },

    async listVersions(submissionId) {
      const rows = await db
        .select()
        .from(decision)
        .where(eq(decision.submissionId, submissionId))
        .orderBy(desc(decision.version));
      return rows.map(toDecision);
    },

    async publish(input): Promise<DecisionWriteOutcome> {
      const run = async (scope: Executor): Promise<DecisionWriteOutcome> => {
        const tx = executorOf(scope);
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`odp.decision.publish:${input.decision.submissionId}`}))`,
        );
        const liveRows = await tx
          .select()
          .from(decision)
          .where(
            and(
              eq(decision.submissionId, input.decision.submissionId),
              sql`not exists (select 1 from decision as successor where successor.supersedes_decision_id = decision.id)`,
            ),
          )
          .limit(1);
        const live = liveRows[0];
        if (live !== undefined) return { kind: 'live_exists', decision: toDecision(live) };

        const inserted = await tx
          .insert(decision)
          .values({
            id: input.decision.id,
            submissionId: input.decision.submissionId,
            version: input.decision.version,
            type: input.decision.type,
            reason: input.decision.reason,
            authority: input.decision.authority ?? null,
            signatoryId: input.decision.signatoryId,
            supersedesDecisionId: input.decision.supersedesDecisionId ?? null,
            publishedAt: input.decision.publishedAt,
          })
          .returning();
        const row = inserted[0];
        if (row === undefined) throw new Error('the decision insert returned no row');

        let stored: Commitment | null = null;
        if (input.commitment !== null) {
          stored = await insertCommitment(tx, input.commitment);
        }
        await tx
          .update(submission)
          .set({ status: 'decided' })
          .where(eq(submission.id, input.decision.submissionId));
        // `C-038`: search serves the published status, so the decision's own transaction refreshes
        // the submission's projection row; a failed refresh rolls the publication back.
        await refreshSubmissionSearchProjection(
          scope,
          input.decision.submissionId,
          input.decidedAt,
        );
        // `C-043`: the reservation and its private text are consumed by the publication.
        await tx
          .delete(decisionDraft)
          .where(eq(decisionDraft.submissionId, input.decision.submissionId));

        return { kind: 'published', decision: toDecision(row), commitment: stored };
      };

      return isTransactionScope(executor) ? run(executor) : withTransaction(run, executor);
    },

    async revise(input): Promise<DecisionWriteOutcome> {
      const run = async (scope: Executor): Promise<DecisionWriteOutcome> => {
        const tx = executorOf(scope);
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`odp.decision.publish:${input.decision.submissionId}`}))`,
        );
        const liveRows = await tx
          .select()
          .from(decision)
          .where(
            and(
              eq(decision.submissionId, input.decision.submissionId),
              sql`not exists (select 1 from decision as successor where successor.supersedes_decision_id = decision.id)`,
            ),
          )
          .limit(1);
        const live = liveRows[0];
        if (
          live === undefined ||
          input.decision.supersedesDecisionId === undefined ||
          live.id !== input.decision.supersedesDecisionId
        ) {
          return { kind: 'stale' };
        }

        const inserted = await tx
          .insert(decision)
          .values({
            id: input.decision.id,
            submissionId: input.decision.submissionId,
            version: input.decision.version,
            type: input.decision.type,
            reason: input.decision.reason,
            authority: input.decision.authority ?? null,
            signatoryId: input.decision.signatoryId,
            supersedesDecisionId: input.decision.supersedesDecisionId,
            publishedAt: input.decision.publishedAt,
          })
          .returning();
        const row = inserted[0];
        if (row === undefined) throw new Error('the decision revision returned no row');

        let stored: Commitment | null = null;
        if (input.commitment !== null) {
          // `C-044`: a revised commit updates the existing row rather than adding a second one.
          const existing = await tx
            .select()
            .from(commitment)
            .where(eq(commitment.submissionId, input.decision.submissionId))
            .limit(1);
          if (existing[0] === undefined) {
            stored = await insertCommitment(tx, input.commitment);
          } else {
            const updated = await tx
              .update(commitment)
              .set({
                decisionId: input.commitment.decisionId,
                owner: input.commitment.owner,
                costBand: input.commitment.costBand,
                targetDate: input.commitment.targetDate,
                pillar: input.commitment.pillar,
                updatedAt: input.commitment.updatedAt,
              })
              .where(eq(commitment.id, existing[0].id))
              .returning();
            const commitmentRow = updated[0];
            if (commitmentRow === undefined)
              throw new Error('the commitment update returned no row');
            stored = toCommitment(commitmentRow);
          }
        }

        // `C-044` keeps the answer decided, so the projection row's status is unchanged; refreshing it
        // keeps the derived row equal to the record it is rebuilt from, in the revision's own
        // transaction and without duplicating the document.
        await refreshSubmissionSearchProjection(scope, input.decision.submissionId, input.at);

        return { kind: 'published', decision: toDecision(row), commitment: stored };
      };

      return isTransactionScope(executor) ? run(executor) : withTransaction(run, executor);
    },

    async findForSubmission(submissionId) {
      const rows = await db
        .select()
        .from(commitment)
        .where(eq(commitment.submissionId, submissionId))
        .limit(1);
      const row = rows[0];
      return row === undefined ? null : toCommitment(row);
    },

    async readQueue(query): Promise<DecisionQueuePage> {
      const cursorId = decodeCursor(query.cursor);
      let after: ReturnType<typeof and> | undefined;
      if (cursorId !== null) {
        const anchorRows = await db
          .select({ submittedAt: submission.submittedAt, id: submission.id })
          .from(submission)
          .where(eq(submission.id, cursorId))
          .limit(1);
        const anchor = anchorRows[0];
        if (anchor !== undefined) {
          after = and(
            or(
              gt(submission.submittedAt, anchor.submittedAt),
              and(eq(submission.submittedAt, anchor.submittedAt), gt(submission.id, anchor.id)),
            ),
          );
        }
      }

      // `C-040`: `awaiting` is the queue's own state and its default — every submission that still
      // owes an answer, due and overdue together — so it reads the awaiting rows with no deadline
      // branch. `all` is the explicit history view and adds the decided ones.
      const activeStatuses =
        query.state === 'decided'
          ? (['decided'] as const)
          : query.state === 'all'
            ? (['awaiting_decision', 'decided'] as const)
            : (['awaiting_decision'] as const);
      const overdueBoundary = minusDays(query.at, DECISION_WINDOW_DAYS);
      const dueBoundary =
        query.state === 'overdue'
          ? lt(submission.submittedAt, overdueBoundary)
          : query.state === 'due'
            ? gt(submission.submittedAt, overdueBoundary)
            : undefined;

      const rows = await db
        .select({
          id: submission.id,
          reference: submission.reference,
          wardId: submission.wardId,
          wardName: ward.name,
          submittedAt: submission.submittedAt,
          status: submission.status,
          backingCount: sql<number>`(
            select count(*) from backing
            where backing.submission_id = submission.id and backing.state = 'active'
          )`,
          checkedBackingCount: sql<number>`(
            select count(*) from backing
            where backing.submission_id = submission.id
              and backing.state = 'active'
              and backing.identity_state_at_backing = 'checked'
          )`,
        })
        .from(submission)
        .leftJoin(ward, eq(ward.id, submission.wardId))
        .where(
          and(
            eq(submission.locationScope, 'in_state'),
            inArray(submission.status, [...activeStatuses]),
            query.wardId === undefined ? undefined : eq(submission.wardId, query.wardId),
            query.localGovernmentArea === undefined
              ? undefined
              : eq(ward.localGovernmentArea, query.localGovernmentArea),
            dueBoundary,
            after,
          ),
        )
        .orderBy(asc(submission.submittedAt), asc(submission.id))
        .limit(query.limit + 1);

      const page = rows.slice(0, query.limit);
      const drafts = await liveDraftsFor(
        db,
        page.map((row) => row.id),
        query.at,
      );
      const queueRows: DecisionQueueRow[] = page.map((row) => {
        const draft = drafts.get(row.id);
        return {
          submissionId: row.id,
          reference: row.reference,
          ...(row.wardId === null || row.wardName === null
            ? {}
            : { ward: { id: row.wardId, name: row.wardName } }),
          submittedAt: row.submittedAt,
          decisionDueAt: decisionDueAt(row.submittedAt),
          daysRemaining: Math.max(
            0,
            Math.ceil((Date.parse(decisionDueAt(row.submittedAt)) - Date.parse(query.at)) / DAY_MS),
          ),
          daysOverdue:
            Date.parse(query.at) > Date.parse(decisionDueAt(row.submittedAt))
              ? Math.max(
                  1,
                  Math.ceil(
                    (Date.parse(query.at) - Date.parse(decisionDueAt(row.submittedAt))) / DAY_MS,
                  ),
                )
              : null,
          status: row.status,
          backingCount: Number(row.backingCount),
          checkedBackingCount: Number(row.checkedBackingCount),
          decisionDraft: draft ?? null,
        };
      });

      const counts = await db
        .select({
          dueToday: sql<number>`count(*) filter (
            where ${submission.status} = 'awaiting_decision'
              and ${submission.locationScope} = 'in_state'
              and (${submission.submittedAt} + interval '21 days')::date = ${query.at}::date
          )`,
          overdue: sql<number>`count(*) filter (
            where ${submission.status} = 'awaiting_decision'
              and ${submission.locationScope} = 'in_state'
              and ${submission.submittedAt} < ${overdueBoundary}
          )`,
        })
        .from(submission);

      const last = page[page.length - 1];
      return {
        rows: queueRows,
        nextCursor: rows.length > query.limit && last !== undefined ? encodeCursor(last.id) : null,
        dueTodayCount: Number(counts[0]?.dueToday ?? 0),
        overdueCount: Number(counts[0]?.overdue ?? 0),
      };
    },

    async readAnswerRate(input) {
      // Read path: the answer-rate counts over the submissions published in the period. The
      // correlated subqueries are written with explicit table names, because a Drizzle column
      // interpolated inside one loses its table qualification and resolves to the subquery's own row.
      const result = await db.execute<{
        eligible: string;
        answered: string;
        out_of_area: string;
        withdrawn_before_decision: string;
        withheld: string;
      }>(sql`
        select
          count(*) filter (
            where s.location_scope = 'in_state'
              and not (
                s.status = 'withdrawn'
                and not exists (
                  select 1 from decision as answered
                  where answered.submission_id = s.id
                    and answered.published_at <= s.withdrawn_at
                )
              )
          ) as eligible,
          count(*) filter (
            where s.location_scope = 'in_state'
              and exists (
                select 1 from decision as first_answer
                where first_answer.submission_id = s.id
                  and first_answer.published_at <= s.submitted_at + interval '21 days'
              )
              and not (
                s.status = 'withdrawn'
                and not exists (
                  select 1 from decision as answered
                  where answered.submission_id = s.id
                    and answered.published_at <= s.withdrawn_at
                )
              )
          ) as answered,
          count(*) filter (where s.location_scope = 'out_of_state') as out_of_area,
          count(*) filter (
            where s.status = 'withdrawn'
              and not exists (
                select 1 from decision as answered
                where answered.submission_id = s.id
                  and answered.published_at <= s.withdrawn_at
              )
          ) as withdrawn_before_decision,
          count(*) filter (
            where s.location_scope = 'in_state' and s.status = 'withheld'
          ) as withheld
        from submission s
        where s.submitted_at > ${input.periodStart}
          and s.submitted_at <= ${input.periodEnd}
      `);

      const row = result.rows[0];
      return {
        answeredWithin21Days: Number(row?.answered ?? 0),
        eligible: Number(row?.eligible ?? 0),
        excludedOutOfArea: Number(row?.out_of_area ?? 0),
        excludedWithdrawnBeforeDecision: Number(row?.withdrawn_before_decision ?? 0),
        withheldInDenominator: Number(row?.withheld ?? 0),
      };
    },

    async listOverdue(input): Promise<readonly OverdueSubmission[]> {
      const boundary = minusDays(input.at, DECISION_WINDOW_DAYS);
      const rows = await db
        .select({
          id: submission.id,
          reference: submission.reference,
          wardId: submission.wardId,
          submittedAt: submission.submittedAt,
        })
        .from(submission)
        .where(
          and(
            eq(submission.status, 'awaiting_decision'),
            eq(submission.locationScope, 'in_state'),
            lt(submission.submittedAt, boundary),
          ),
        )
        .orderBy(asc(submission.submittedAt), asc(submission.id))
        .limit(input.limit);

      return rows.map((row) => ({
        submissionId: row.id,
        reference: row.reference,
        ...(row.wardId === null ? {} : { wardId: row.wardId }),
        submittedAt: row.submittedAt,
        daysOverdue: Math.max(
          1,
          Math.ceil((Date.parse(input.at) - Date.parse(decisionDueAt(row.submittedAt))) / DAY_MS),
        ),
      }));
    },

    async read(key): Promise<RecordedDecisionAnswer | null> {
      const rows = await db
        .select({
          fingerprint: idempotencyRecord.fingerprint,
          response: idempotencyRecord.response,
        })
        .from(idempotencyRecord)
        .where(
          and(
            eq(idempotencyRecord.scope, DECISION_SCOPE),
            eq(idempotencyRecord.key, key),
            eq(idempotencyRecord.state, 'completed'),
          ),
        )
        .limit(1);
      const row = rows[0];
      return row === undefined ? null : { fingerprint: row.fingerprint, result: row.response };
    },

    async record(key, answer, at) {
      const expiresAt = new Date(Date.parse(at) + IDEMPOTENCY_WINDOW_SECONDS * 1000)
        .toISOString()
        .replace(/\.\d{3}Z$/, 'Z');
      await db
        .insert(idempotencyRecord)
        .values({
          scope: DECISION_SCOPE,
          key,
          fingerprint: answer.fingerprint,
          state: 'completed',
          response: answer.result,
          createdAt: at,
          expiresAt,
        })
        .onConflictDoUpdate({
          target: [idempotencyRecord.scope, idempotencyRecord.key],
          set: {
            state: 'completed',
            fingerprint: answer.fingerprint,
            response: sql`${JSON.stringify(answer.result ?? null)}::jsonb`,
            expiresAt,
          },
        });
    },
  };
}

/** Inserts one commitment and returns the stored row. */
async function insertCommitment(
  tx: ReturnType<typeof executorOf>,
  record: Commitment,
): Promise<Commitment> {
  const inserted = await tx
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
    .returning();
  const row = inserted[0];
  if (row === undefined) throw new Error('the commitment insert returned no row');
  return toCommitment(row);
}

/** The live reservation held for each submission on one page (`C-040`). */
async function liveDraftsFor(
  db: ReturnType<typeof executorOf>,
  submissionIds: readonly string[],
  at: string,
): Promise<Map<string, NonNullable<DecisionQueueRow['decisionDraft']>>> {
  const result = new Map<string, NonNullable<DecisionQueueRow['decisionDraft']>>();
  if (submissionIds.length === 0) return result;
  const rows = await db
    .select({
      submissionId: decisionDraft.submissionId,
      draftId: decisionDraft.id,
      staffId: decisionDraft.staffId,
      staffDisplayName: staffUser.fullName,
      reservedUntil: decisionDraft.reservedUntil,
    })
    .from(decisionDraft)
    .innerJoin(staffUser, eq(staffUser.id, decisionDraft.staffId))
    .where(
      and(
        inArray(decisionDraft.submissionId, [...submissionIds]),
        gt(decisionDraft.reservedUntil, at),
      ),
    )
    .orderBy(desc(decisionDraft.reservedUntil));
  for (const row of rows) {
    if (!result.has(row.submissionId)) {
      result.set(row.submissionId, {
        draftId: row.draftId,
        staffId: row.staffId,
        staffDisplayName: row.staffDisplayName,
        reservedUntil: row.reservedUntil,
      });
    }
  }
  return result;
}
