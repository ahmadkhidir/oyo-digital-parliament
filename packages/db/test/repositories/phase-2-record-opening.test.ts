/**
 * Opening the record, verified across the repositories the phase ships (`FEAT-007`, `FEAT-008`,
 * `C-024`, `C-025`, `C-045`, `C-074`; issue #217's phase gate).
 *
 * Three acceptance criteria are exercised here that no single repository suite can own alone:
 *
 * - **the twenty-one-day boundary is exact.** A submission is overdue only after the full window has
 *   run, and the queue, the ledger and the overdue read must agree at the same instant;
 * - **the ledger reconciles with the published answer rate and the register.** The withheld figure is
 *   the same count in both reads, an out-of-area submission appears in neither numerator nor ledger,
 *   and a withdrawn submission is excluded from the denominator but kept in the ledger;
 * - **a status change is recorded, published and never rewrites the answer it came from** (`C-045`).
 *   The domain use case runs over the real repository, audit append and clock, and the register is
 *   re-read to prove the row and its reason are what a reader sees.
 */
import { describe, expect, it } from 'vitest';
import type { CommitmentPorts } from '@odp/domain';
import { changeCommitmentStatus, readPublicLedger } from '@odp/domain';
import { createAuditEventRepository } from '../../src/repositories/audit-event.repository.ts';
import { createCommitmentRepository } from '../../src/repositories/commitment/commitment.repository.ts';
import { createDecisionRepository } from '../../src/repositories/decision/decision.repository.ts';
import { createReportingRepository } from '../../src/repositories/reporting/reporting.repository.ts';
import { commitment } from '../../src/schema/commitment.ts';
import { commitmentStatusChange } from '../../src/schema/commitment-status-change.ts';
import { decision } from '../../src/schema/decision.ts';
import { submission } from '../../src/schema/submission.ts';
import {
  createDecision,
  createMember,
  createStaffUser,
  createSubmission,
  createTestDatabase,
  createWard,
} from '../../src/testing/index.ts';
import { eq } from 'drizzle-orm';

const DAY_MS = 24 * 60 * 60 * 1000;

/** The instant every rule below is applied at. */
const AT = '2026-12-01T09:00:00Z';

/** `AT` shifted by whole days and seconds, in the `C-001` instant form. */
function at(offsetDays: number, offsetSeconds = 0): string {
  return new Date(Date.parse(AT) + offsetDays * DAY_MS + offsetSeconds * 1000)
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z');
}

/** Turns a submission outside Oyo State after the factory has written it. */
async function markOutOfArea(
  database: Awaited<ReturnType<typeof createTestDatabase>>,
  submissionId: string,
): Promise<void> {
  await database.db
    .update(submission)
    .set({ locationScope: 'out_of_state' })
    .where(eq(submission.id, submissionId));
}

describe('the twenty-one-day boundary (FEAT-007, FEAT-008)', () => {
  it('marks a submission overdue only once the window has fully run', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      // Exactly twenty-one days: inside the window, so answered in time is still possible.
      await createSubmission(database.db, {
        authorId,
        wardId,
        reference: 'ODP-910001',
        submittedAt: at(-21),
      });
      // One second past: the deadline has passed.
      await createSubmission(database.db, {
        authorId,
        wardId,
        reference: 'ODP-910002',
        submittedAt: at(-21, -1),
      });
      await createSubmission(database.db, {
        authorId,
        wardId,
        reference: 'ODP-910003',
        submittedAt: at(-20),
      });
      // Withdrawn and out-of-area rows are past the window but must not be counted as overdue.
      await createSubmission(database.db, {
        authorId,
        wardId,
        reference: 'ODP-910004',
        status: 'withdrawn',
        submittedAt: at(-30),
        withdrawnAt: at(-25),
      });
      const outOfArea = await createSubmission(database.db, {
        authorId,
        wardId,
        reference: 'ODP-910005',
        submittedAt: at(-30),
      });
      await markOutOfArea(database, outOfArea);

      const decisions = createDecisionRepository(database.db);
      const reporting = createReportingRepository(database.db);

      expect((await decisions.listOverdue({ at: AT, limit: 50 })).map((row) => row.reference)).toEqual([
        'ODP-910002',
      ]);

      const overdueQueue = await decisions.readQueue({ state: 'overdue', limit: 50, at: AT });
      expect(overdueQueue.rows.map((row) => row.reference)).toEqual(['ODP-910002']);
      expect(overdueQueue.overdueCount).toBe(1);

      // `all` is every active row, so the exactly-on-the-boundary row is listed while it remains
      // inside the window; only the count and the overdue row say the window has run out.
      const allQueue = await decisions.readQueue({ state: 'all', limit: 50, at: AT });
      expect(allQueue.overdueCount).toBe(1);

      const ledger = await reporting.readPublicLedger({ limit: 50, at: AT });
      expect(ledger.totals).toEqual({ declined: 0, unanswered: 2, withheld: 0 });

      // The label and the days overdue are the domain rule over the same page (`C-025`).
      const composed = await readPublicLedger(
        { kind: 'public' },
        {
          registers: reporting,
          ledger: reporting,
          search: reporting,
          wards: reporting,
          clock: { now: () => new Date(AT) },
        },
        {},
      );
      expect(composed.ok).toBe(true);
      if (!composed.ok) return;
      const labels = new Map(composed.entries.map((row) => [row.reference, row.outcomeLabel]));
      // The overdue awaiting row is unanswered; the withdrawn row keeps its own label.
      expect(labels.get('ODP-910002')).toBe('unanswered');
      expect(labels.get('ODP-910004')).toBe('withdrawn');
      // Exactly twenty-one days is not yet an unanswered entry, and the out-of-area row is absent.
      expect(labels.has('ODP-910001')).toBe(false);
      expect(labels.has('ODP-910005')).toBe(false);
      expect(labels.has('ODP-910003')).toBe(false);
      expect(composed.entries.find((row) => row.reference === 'ODP-910002')?.daysOverdue).toBe(1);

    } finally {
      await database.dispose();
    }
  });

  it('counts a decision on the deadline as answered and one second later as late', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const staffId = await createStaffUser(database.db, {});

      const onTime = await createSubmission(database.db, {
        authorId,
        wardId,
        reference: 'ODP-910011',
        status: 'decided',
        submittedAt: at(-30),
      });
      await createDecision(database.db, {
        submissionId: onTime,
        signatoryId: staffId,
        type: 'commit',
        publishedAt: at(-9), // exactly twenty-one days after submission
      });

      const late = await createSubmission(database.db, {
        authorId,
        wardId,
        reference: 'ODP-910012',
        status: 'decided',
        submittedAt: at(-30),
      });
      await createDecision(database.db, {
        submissionId: late,
        signatoryId: staffId,
        type: 'commit',
        publishedAt: at(-9, 1), // one second past the window
      });

      const rate = await createDecisionRepository(database.db).readAnswerRate({
        periodStart: at(-40),
        periodEnd: AT,
        at: AT,
      });
      expect(rate).toMatchObject({ eligible: 2, answeredWithin21Days: 1 });
    } finally {
      await database.dispose();
    }
  });
});

describe('the ledger reconciles with the answer rate and the register (FEAT-008)', () => {
  it('agrees on withheld, out-of-area and withdrawn counts across the three reads', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const staffId = await createStaffUser(database.db, {});

      // One in-state submission answered in time.
      const answered = await createSubmission(database.db, {
        authorId,
        wardId,
        reference: 'ODP-920001',
        status: 'decided',
        submittedAt: at(-20),
      });
      await createDecision(database.db, {
        submissionId: answered,
        signatoryId: staffId,
        type: 'commit',
        publishedAt: at(-10),
      });
      // The commitment the commit created: register totals must include it and nothing else.
      await database.db.insert(commitment).values({
        id: 'com_920001',
        decisionId: (await database.db
          .select({ id: decision.id })
          .from(decision)
          .where(eq(decision.submissionId, answered)))[0]!.id,
        submissionId: answered,
        wardId,
        owner: 'Director, Water Resources',
        costBand: '5m_to_20m',
        targetDate: '2027-03-31',
        status: 'committed',
        withdrawnByAuthor: false,
        pillar: 'infrastructure',
        updatedAt: AT,
      });

      // One withheld submission, still in the denominator.
      await createSubmission(database.db, {
        authorId,
        wardId,
        reference: 'ODP-920002',
        status: 'withheld',
        submittedAt: at(-10),
      });
      // One withdrawn before any decision: out of the denominator, kept in the ledger.
      await createSubmission(database.db, {
        authorId,
        wardId,
        reference: 'ODP-920003',
        status: 'withdrawn',
        submittedAt: at(-30),
        withdrawnAt: at(-25),
      });
      // One declined: in the ledger with its reason.
      const declined = await createSubmission(database.db, {
        authorId,
        wardId,
        reference: 'ODP-920004',
        status: 'decided',
        submittedAt: at(-12),
      });
      await createDecision(database.db, {
        submissionId: declined,
        signatoryId: staffId,
        type: 'decline',
        reason: 'The junction light is the local government’s responsibility.',
        publishedAt: at(-8),
      });
      // One outside Oyo State: excluded from the ledger and the denominator.
      const outside = await createSubmission(database.db, {
        authorId,
        wardId,
        reference: 'ODP-920005',
        submittedAt: at(-10),
      });
      await markOutOfArea(database, outside);

      const decisions = createDecisionRepository(database.db);
      const reporting = createReportingRepository(database.db);
      const at_ = { periodStart: at(-40), periodEnd: AT, at: AT };

      const rate = await decisions.readAnswerRate(at_);
      expect(rate).toMatchObject({
        eligible: 3, // the answered, the withheld and the declined
        answeredWithin21Days: 2,
        excludedOutOfArea: 1,
        excludedWithdrawnBeforeDecision: 1,
        withheldInDenominator: 1,
      });

      const ledger = await reporting.readPublicLedger({ limit: 50, at: AT });
      const register = await reporting.readCommitmentRegister({ limit: 50, at: AT });

      // The three figures reconcile: withheld agrees, one decline is in the ledger, out-of-area is not.
      // `unanswered` is the screen's "past the answer date" bucket, so it counts the withdrawn row
      // that the twenty-one-day rule put here even though that row's own marker says withdrawn.
      expect(ledger.totals.withheld).toBe(rate.withheldInDenominator);
      expect(ledger.totals.declined).toBe(1);
      expect(ledger.totals.unanswered).toBe(1);
      const totalsSum =
        ledger.totals.declined + ledger.totals.unanswered + ledger.totals.withheld;
      expect(totalsSum).toBe(ledger.entries.length);
      expect(ledger.entries.map((row) => row.reference)).not.toContain('ODP-920005');
      expect(ledger.entries.map((row) => row.reference)).not.toContain('ODP-920001');

      // Every commitment in the register is counted exactly once across the totals.
      const totalCommitments =
        register.totals.committed +
        register.totals.delivered +
        register.totals.slipped +
        register.totals.dropped;
      expect(totalCommitments).toBe(register.resultCount);
      expect(register.resultCount).toBe(1);

      // The ledger's label rule is the domain's, and it agrees with the SQL totals.
      const composed = await readPublicLedger(
        { kind: 'public' },
        {
          registers: reporting,
          ledger: reporting,
          search: reporting,
          wards: reporting,
          clock: { now: () => new Date(AT) },
        },
        {},
      );
      expect(composed.ok).toBe(true);
      if (!composed.ok) return;
      const labels = composed.entries.map((row) => row.outcomeLabel).sort();
      expect(labels).toEqual(['declined', 'withdrawn', 'withheld']);
      expect(composed.totals.period).toBe('all');
    } finally {
      await database.dispose();
    }
  });
});

describe('a commitment status change (C-045, FEAT-007)', () => {
  /** The port bundle the status-change use case needs, over the real repository and audit log. */
  function ports(
    database: Awaited<ReturnType<typeof createTestDatabase>>,
  ): { readonly bundle: CommitmentPorts; readonly invalidations: string[] } {
    const repository = createCommitmentRepository(database.db);
    const invalidations: string[] = [];
    let identifiers = 0;
    return {
      invalidations,
      bundle: {
        commitments: repository,
        decisions: repository,
        cases: repository,
        idempotency: {
          async read() {
            return null;
          },
          async record() {},
        },
        cache: {
          async invalidate(invalidation) {
            invalidations.push(invalidation.family);
            return { generation: invalidations.length };
          },
        },
        audit: createAuditEventRepository(database.db),
        analytics: {
          async emit() {},
        },
        clock: { now: () => new Date(AT) },
        identifiers: {
          next(prefix) {
            identifiers += 1;
            return `${prefix}_${String(identifiers).padStart(4, '0')}`;
          },
        },
      },
    };
  }

  it('records its reason, shows it on the register and leaves the decision untouched', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, { name: 'Ward I, Abaemo/Ilaju/Alako' });
      const authorId = await createMember(database.db, { wardId });
      const staffId = await createStaffUser(database.db, { fullName: 'A. Balogun' });
      const submissionId = await createSubmission(database.db, {
        authorId,
        wardId,
        reference: 'ODP-930001',
        type: 'issue',
        status: 'decided',
        submittedAt: at(-10),
      });
      const decisionId = await createDecision(database.db, {
        id: 'dec_930001',
        submissionId,
        signatoryId: staffId,
        type: 'commit',
        reason: 'The drainage is a public health risk and the ward works team can clear it.',
        publishedAt: at(-5),
      });
      await database.db.insert(commitment).values({
        id: 'com_930001',
        decisionId,
        submissionId,
        wardId,
        owner: 'Ward works team',
        costBand: 'under_5m',
        targetDate: '2027-03-31',
        status: 'committed',
        withdrawnByAuthor: false,
        pillar: 'infrastructure',
        updatedAt: at(-5),
      });

      const { bundle } = ports(database);
      const changed = await changeCommitmentStatus(
        { staffId, role: 'response_staff' },
        bundle,
        {
          commitmentId: 'com_930001',
          toStatus: 'delivered',
          reason: 'The contractor completed the covered waiting area on 28 November.',
        },
      );
      expect(changed.ok).toBe(true);
      if (!changed.ok) return;

      const reporting = createReportingRepository(database.db);
      const register = await reporting.readCommitmentRegister({ limit: 20, at: AT });
      expect(register.commitments[0]).toMatchObject({
        id: 'com_930001',
        status: 'delivered',
        statusReason: 'The contractor completed the covered waiting area on 28 November.',
      });

      // The decision that created the commitment is not rewritten by the move.
      const storedDecision = (
        await database.db
          .select({
            type: decision.type,
            reason: decision.reason,
            publishedAt: decision.publishedAt,
            version: decision.version,
          })
          .from(decision)
          .where(eq(decision.id, decisionId))
      )[0];
      expect(storedDecision).toEqual({
        type: 'commit',
        reason: 'The drainage is a public health risk and the ward works team can clear it.',
        publishedAt: at(-5),
        version: 1,
      });

      // The move is recorded with its actor, instant and stated reason.
      const changes = await database.db
        .select()
        .from(commitmentStatusChange)
        .where(eq(commitmentStatusChange.commitmentId, 'com_930001'));
      expect(changes).toHaveLength(1);
      expect(changes[0]).toMatchObject({
        fromStatus: 'committed',
        toStatus: 'delivered',
        reason: 'The contractor completed the covered waiting area on 28 November.',
        changedById: staffId,
        changedAt: AT,
      });

      // A dropped commitment stays in the register with the reason for the move.
      const dropped = await changeCommitmentStatus(
        { staffId, role: 'response_staff' },
        bundle,
        {
          commitmentId: 'com_930001',
          toStatus: 'dropped',
          reason: 'The works team was reassigned and the promise is withdrawn with a stated reason.',
        },
      );
      expect(dropped.ok).toBe(true);
      const after = await reporting.readCommitmentRegister({ limit: 20, at: AT });
      expect(after.commitments).toHaveLength(1);
      expect(after.commitments[0]).toMatchObject({
        id: 'com_930001',
        status: 'dropped',
        statusReason:
          'The works team was reassigned and the promise is withdrawn with a stated reason.',
      });
      expect(after.totals).toEqual({ committed: 0, delivered: 0, slipped: 0, dropped: 1 });
    } finally {
      await database.dispose();
    }
  });
});
