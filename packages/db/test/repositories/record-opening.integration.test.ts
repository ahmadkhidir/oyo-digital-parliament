/**
 * The Phase 2 public record, read back from PostgreSQL (`FEAT-007`, `FEAT-008`; `C-024`, `C-025`).
 *
 * The gate's reconciliation check: a declined submission, an overdue one and a withheld one are all
 * in the ledger; an out-of-area submission and one still inside its twenty-one days are not; and the
 * commitment register's totals and rows agree with the promises that exist. The suite exercises the
 * real SQL and the real predicates rather than a fake, so the exclusions the specification states are
 * proven where they are actually applied.
 */
import { describe, expect, it } from 'vitest';
import {
  readCommitmentRegister,
  readPublicLedger,
  type PublicLedgerEntry,
  type ReportingPorts,
} from '@odp/domain';
import { createReportingRepository } from '../../src/repositories/reporting/index.ts';
import { commitment } from '../../src/schema/commitment.ts';
import { legalReview } from '../../src/schema/legal-review.ts';
import {
  T0,
  createDecision,
  createMember,
  createStaffUser,
  createSubmission,
  createWard,
  testId,
  withTestDatabase,
} from '../../src/testing/index.ts';

const AT = '2026-01-10T12:00:00Z';

describe('the Phase 2 public record', () => {
  it('reconciles the ledger totals with its rows and excludes out-of-area and in-window submissions', async () => {
    await withTestDatabase(async (database) => {
      const wardId = await createWard(database.db, { name: 'E2E Gate Ward', localGovernmentArea: 'Ibadan North' });
      const memberId = await createMember(database.db, { wardId });
      const signatoryId = await createStaffUser(database.db);

      // `FEAT-008`: an in-state submission past twenty-one days with no decision.
      await createSubmission(database.db, {
        authorId: memberId,
        wardId,
        reference: 'ODP-910001',
        submittedAt: '2025-12-01T09:00:00Z',
        status: 'awaiting_decision',
      });

      // A declined submission: the decision is the reason it is in the ledger.
      const declinedId = await createSubmission(database.db, {
        authorId: memberId,
        wardId,
        reference: 'ODP-910002',
        submittedAt: '2025-12-05T09:00:00Z',
        status: 'decided',
      });
      await createDecision(database.db, {
        submissionId: declinedId,
        signatoryId,
        type: 'decline',
        reason: 'The campaign is not funding this in the current quarter.',
      });

      // A withheld submission keeps its row and publishes its legal note.
      const withheldId = await createSubmission(database.db, {
        authorId: memberId,
        wardId,
        reference: 'ODP-910003',
        submittedAt: '2025-12-06T09:00:00Z',
        status: 'withheld',
      });
      await database.db.insert(legalReview).values({
        id: testId('lrv'),
        submissionId: withheldId,
        commentId: null,
        requestedById: memberId,
        reason: 'AUTHOR_DECLARED_NAMED_ENTITY',
        status: 'withheld',
        reviewerId: null,
        outcomeReason: null,
        publicNote: 'This submission is held for legal review before it is published.',
        requestedAt: '2025-12-06T09:00:00Z',
        decidedAt: '2025-12-07T09:00:00Z',
      });

      // Out of area: never promised a decision, so never in the ledger and never in the count.
      await createSubmission(database.db, {
        authorId: memberId,
        wardId,
        reference: 'ODP-910004',
        submittedAt: '2025-12-07T09:00:00Z',
        status: 'out_of_area',
      });

      // Inside its twenty-one days: not yet unanswered.
      await createSubmission(database.db, {
        authorId: memberId,
        wardId,
        reference: 'ODP-910005',
        submittedAt: '2026-01-08T09:00:00Z',
        status: 'awaiting_decision',
      });

      // A commitment, for the register's side of the reconciliation.
      const committedId = await createSubmission(database.db, {
        authorId: memberId,
        wardId,
        reference: 'ODP-910006',
        submittedAt: '2025-12-08T09:00:00Z',
        status: 'decided',
      });
      const decisionId = await createDecision(database.db, {
        submissionId: committedId,
        signatoryId,
        type: 'commit',
        reason: 'The works department will deliver this from the education vote.',
      });
      await database.db.insert(commitment).values({
        id: testId('cmt'),
        decisionId,
        submissionId: committedId,
        wardId,
        owner: 'E2E Works Director',
        costBand: '5m_to_20m',
        targetDate: '2026-09-30',
        status: 'committed',
        statusReason: null,
        budgetLineReference: null,
        budgetLineDescription: null,
        budgetLineAmount: null,
        budgetLineConfirmedById: null,
        budgetLineConfirmedAt: null,
        withdrawnByAuthor: false,
        authorWithdrawnAt: null,
        pillar: 'education',
        updatedAt: T0,
      });

      const reporting = createReportingRepository(database.db);
      const ports: ReportingPorts = {
        clock: { now: () => new Date(AT) },
        wards: { exists: (id) => reporting.exists(id) },
        registers: { readCommitmentRegister: (query) => reporting.readCommitmentRegister(query) },
        ledger: { readPublicLedger: (query) => reporting.readPublicLedger(query) },
        search: { search: (query) => reporting.search(query) },
      };

      // The ledger's rows and the totals use the same predicates, so they cannot disagree.
      const ledger = await readPublicLedger({ kind: 'public' }, ports, { limit: 20 });
      expect(ledger.ok).toBe(true);
      if (!ledger.ok) return;
      expect(ledger.totals).toMatchObject({ declined: 1, unanswered: 1, withheld: 1 });
      expect(ledger.entries).toHaveLength(3);
      expect(ledger.entries.map((entry: PublicLedgerEntry) => entry.reference).sort()).toEqual([
        'ODP-910001',
        'ODP-910002',
        'ODP-910003',
      ]);
      expect(ledger.nextCursor).toBeNull();
      expect(ledger.hasMore).toBe(false);
      expect(ledger.reconciliationNote).toBe('ledger.note');

      const byReference = new Map(ledger.entries.map((entry) => [entry.reference, entry] as const));
      expect(byReference.get('ODP-910001')?.outcomeLabel).toBe('unanswered');
      expect(byReference.get('ODP-910002')?.outcomeLabel).toBe('declined');
      expect(byReference.get('ODP-910003')?.outcomeLabel).toBe('withheld');
      expect(byReference.get('ODP-910003')?.legalNote).toBe(
        'This submission is held for legal review before it is published.',
      );
      // Every ledger row names the ward that carries it.
      expect(ledger.entries.every((entry) => entry.ward?.id === wardId)).toBe(true);

      // The ward filter narrows rows and the result, never the headline totals.
      const wardLedger = await readPublicLedger({ kind: 'public' }, ports, { wardId, limit: 20 });
      expect(wardLedger.ok).toBe(true);
      if (!wardLedger.ok) return;
      expect(wardLedger.totals).toMatchObject(ledger.totals);
      expect(wardLedger.entries).toHaveLength(3);

      // The register: one commitment, with its own totals and the ward's result count.
      const register = await readCommitmentRegister({ kind: 'public' }, ports, { limit: 20 });
      expect(register.ok).toBe(true);
      if (!register.ok) return;
      expect(register.totals).toMatchObject({ committed: 1, delivered: 0, slipped: 0, dropped: 0 });
      expect(register.resultCount).toBe(1);
      expect(register.commitments).toHaveLength(1);
      expect(register.commitments[0]).toMatchObject({
        reference: 'ODP-910006',
        owner: 'E2E Works Director',
        costBand: '5m_to_20m',
        targetDate: '2026-09-30',
        status: 'committed',
        pillar: 'education',
        withdrawnByAuthor: false,
      });
      expect(register.commitments[0]?.ward).toEqual({ id: wardId, name: 'E2E Gate Ward' });

      const wardRegister = await readCommitmentRegister({ kind: 'public' }, ports, { wardId, limit: 20 });
      expect(wardRegister.ok).toBe(true);
      if (!wardRegister.ok) return;
      expect(wardRegister.resultCount).toBe(1);
      expect(wardRegister.commitments).toHaveLength(1);

      // A ward with nothing in it reports no rows, and the totals stay the register's own.
      const otherWard = await createWard(database.db, { name: 'E2E Empty Ward' });
      const emptyRegister = await readCommitmentRegister({ kind: 'public' }, ports, {
        wardId: otherWard,
        limit: 20,
      });
      expect(emptyRegister.ok).toBe(true);
      if (!emptyRegister.ok) return;
      expect(emptyRegister.resultCount).toBe(0);
      expect(emptyRegister.commitments).toHaveLength(0);
      expect(emptyRegister.totals.committed).toBe(1);

      // The ledger's membership never admits the out-of-area row, whatever the clock says.
      expect(ledger.entries.some((entry) => entry.reference === 'ODP-910004')).toBe(false);
      expect(ledger.entries.some((entry) => entry.reference === 'ODP-910005')).toBe(false);
    });
  });
});
