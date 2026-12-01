/**
 * Opening the record, verified across the write and read paths the phase ships (`FEAT-003`,
 * `FEAT-005`, `FEAT-007`, `FEAT-008`; issue #217's phase gate).
 *
 * The domain's own suites prove each rule over in-memory fakes. These suites prove the same
 * acceptance criteria survive contact with the real PostgreSQL repositories, the real transactional
 * boundaries and the real projections a reader sees: a submission's public shape, a withheld record's
 * legal note, a backing's ward snapshot, one live decision, and a revision that adds a version instead
 * of rewriting the answer.
 *
 * Each suite composes the domain port bundle over `packages/db`'s repositories exactly as the
 * deployable does, with only the clock, identifiers, limiter, analytics and queue replaced by
 * deterministic doubles. Nothing here re-implements a business rule; a rule asserted below belongs to
 * `@odp/domain` and the assertion is that the shipped adapter does not break it.
 */
import { describe, expect, it } from 'vitest';
import type {
  AuditAppendPort,
  BackingAnalyticsPort,
  BackingPorts,
  BackingSubmissionView,
  BackingMemberView,
  DecisionAnalyticsPort,
  DecisionPorts,
  PublishedDecision,
  RevisedDecision,
  SubmissionAnalyticsPort,
  SubmissionMemberPort,
  SubmissionPorts,
} from '@odp/domain';
import {
  backSubmission,
  publishDecision,
  publishSubmission,
  readPublicLedger,
  readSubmissionRecord,
  reviseDecision,
  searchSubmissions,
  withdrawBacking,
} from '@odp/domain';
import { createAuditEventRepository } from '../../src/repositories/audit-event.repository.ts';
import { createBackingRepository } from '../../src/repositories/backing/backing.repository.ts';
import { createDecisionRepository } from '../../src/repositories/decision/decision.repository.ts';
import { createMemberRepository } from '../../src/repositories/member.repository.ts';
import { createOutboundNotificationRepository } from '../../src/repositories/outbound-notification.repository.ts';
import { createReportingRepository } from '../../src/repositories/reporting/reporting.repository.ts';
import { createSubmissionDraftRepository } from '../../src/repositories/submissions/submission-draft.repository.ts';
import { createSubmissionRepository } from '../../src/repositories/submissions/submission.repository.ts';
import { createSubmissionSearchRepository } from '../../src/repositories/submissions/submission-search.repository.ts';
import { auditEvent } from '../../src/schema/audit-event.ts';
import { backing } from '../../src/schema/backing.ts';
import { commitment } from '../../src/schema/commitment.ts';
import { decision } from '../../src/schema/decision.ts';
import { legalReview } from '../../src/schema/legal-review.ts';
import { member } from '../../src/schema/member.ts';
import { submission } from '../../src/schema/submission.ts';
import {
  createMember,
  createStaffUser,
  createSubmission,
  createTestDatabase,
  createWard,
} from '../../src/testing/index.ts';
import { eq } from 'drizzle-orm';

/** The instant the rules are applied at. */
const AT = '2026-12-01T09:00:00Z';

/**
 * An instant relative to this read, in `C-001` form.
 *
 * The concentration rule is evaluated over the trailing day at the instant the record is read
 * (`FEAT-005`, `C-085`), so a fixture that must sit inside that day is placed against the read itself.
 */
function hoursFromNow(offset: number): string {
  return new Date(Date.now() + offset * 60 * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** The body every submission in these suites carries; comfortably inside the 30 to 2,000 window. */
const BODY =
  'The borehole at Agbowo market has been dry since March and the women selling there buy water from vendors.';

/** A deterministic identifier generator (`C-001`), so a failure reproduces. */
function identifiers(): { next(prefix: string): string } {
  let count = 0;
  return {
    next(prefix: string) {
      count += 1;
      return `${prefix}_${String(count).padStart(4, '0')}`;
    },
  };
}

/** A limiter that admits every write (`NFR-027` is measured elsewhere). */
const ALLOW_ALL = {
  async consume() {
    return { allowed: true, retryAfterSeconds: 0 };
  },
};

/** A durable queue the record does not model yet; the write must never reach it here. */
const NO_QUEUE = {
  async enqueue(): Promise<never> {
    throw new Error('the durable write queue is not part of this path');
  },
};

/** An idempotency store that never replays, for the tests that do not name a key. */
const NO_REPLAY = {
  async read() {
    return null;
  },
  async record() {},
};

/** A cache invalidator that always answers. */
const CACHE = {
  async invalidate() {
    return { generation: 1 };
  },
};

type Database = Awaited<ReturnType<typeof createTestDatabase>>;

/** The member facts a submission needs, read through the real member repository. */
function submissionMembers(database: Database): SubmissionMemberPort {
  const members = createMemberRepository(database.db);
  return {
    async get(memberId) {
      const found = await members.get(memberId);
      if (found === null) return null;
      return {
        id: found.id,
        ...(found.wardId === undefined ? {} : { wardId: found.wardId }),
        wardStatus: found.wardStatus,
        displayName: found.displayName,
        locale: found.locale,
        deleted: found.deletedAt !== undefined,
      };
    },
  };
}

/** The member facts a backing needs, read through the real member repository. */
function backingMembers(database: Database): {
  get(memberId: string): Promise<BackingMemberView | null>;
} {
  const members = createMemberRepository(database.db);
  return {
    async get(memberId) {
      const found = await members.get(memberId);
      if (found === null) return null;
      return {
        id: found.id,
        ...(found.wardId === undefined ? {} : { wardId: found.wardId }),
        wardStatus: found.wardStatus,
        identityState: found.identityState,
        createdAt: found.createdAt,
        locale: found.locale,
        ...(found.deletedAt === undefined ? {} : { deletedAt: found.deletedAt }),
      };
    },
  };
}

/** The submission port bundle, composed over the repositories the deployable uses. */
function submissionPorts(database: Database): {
  readonly ports: SubmissionPorts;
  readonly audit: AuditAppendPort;
} {
  const submissions = createSubmissionRepository(database.db);
  const audit = createAuditEventRepository(database.db);
  const ports: SubmissionPorts = {
    members: submissionMembers(database),
    drafts: createSubmissionDraftRepository(database.db),
    submissions,
    records: submissions,
    search: createSubmissionSearchRepository(database.db),
    legalHolds: submissions,
    commitments: submissions,
    idempotency: NO_REPLAY,
    rateLimits: ALLOW_ALL,
    queuedWrites: NO_QUEUE,
    cache: CACHE,
    audit,
    analytics: {
      async emit() {},
    } satisfies SubmissionAnalyticsPort,
    clock: { now: () => new Date(AT) },
    identifiers: identifiers(),
  };
  return { ports, audit };
}

/** The backing bundle, composed over the real backing and member repositories. */
function backingPorts(database: Database): BackingPorts {
  const submissions = createSubmissionRepository(database.db);
  const projections = {
    async findByReference(reference: string): Promise<BackingSubmissionView | null> {
      const found = await submissions.findByReference(reference);
      if (found === null) return null;
      return {
        id: found.id,
        reference: found.reference,
        authorId: found.authorId,
        status: found.status,
      };
    },
  };
  return {
    members: backingMembers(database),
    submissions: projections,
    backings: createBackingRepository(database.db),
    idempotency: NO_REPLAY,
    rateLimits: ALLOW_ALL,
    queuedWrites: NO_QUEUE,
    audit: createAuditEventRepository(database.db),
    analytics: {
      async emit() {},
    } satisfies BackingAnalyticsPort,
    clock: { now: () => new Date(AT) },
    identifiers: identifiers(),
  };
}

/** The decision bundle, composed over the real decision, notification and audit repositories. */
function decisionPorts(database: Database): DecisionPorts {
  const decisions = createDecisionRepository(database.db);
  return {
    cases: decisions,
    drafts: decisions,
    decisions,
    commitments: decisions,
    queue: decisions,
    idempotency: decisions,
    notices: createOutboundNotificationRepository(database.db),
    cache: CACHE,
    audit: createAuditEventRepository(database.db),
    analytics: {
      async emit() {},
    } satisfies DecisionAnalyticsPort,
    clock: { now: () => new Date(AT) },
    identifiers: identifiers(),
  };
}

/** The public record reader, over the real submission repository and reporting projections. */
function recordPorts(database: Database): SubmissionPorts {
  return submissionPorts(database).ports;
}

/**
 * The reporting read bundle the ledger composes (`C-025`), over the real reporting repository.
 *
 * A ledger read is a reporting use case, not a submission one: its ports are the three read models
 * plus the clock, and it must never be handed the submission write bundle.
 */
function ledgerPorts(database: Database) {
  const reporting = createReportingRepository(database.db);
  return {
    registers: reporting,
    ledger: reporting,
    search: reporting,
    wards: reporting,
    clock: { now: () => new Date(AT) },
  };
}

/** A published decision's success half, asserted into existence. */
function assertPublished(result: unknown): PublishedDecision {
  expect(result).toMatchObject({ ok: true });
  return result as PublishedDecision;
}

/** A revised decision's success half, asserted into existence. */
function assertRevised(result: unknown): RevisedDecision {
  expect(result).toMatchObject({ ok: true, supersededDecisionRetained: true });
  return result as RevisedDecision;
}

describe('publishing a submission (FEAT-003, C-014)', () => {
  it('names every missing proposal field and writes no row', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const { ports } = submissionPorts(database);

      const refused = await publishSubmission({ kind: 'member', memberId: authorId }, ports, {
        type: 'proposal',
        body: BODY,
        // pillar, locationText, costBand and responsibleAuthority are the four the criterion names.
        locationScope: 'in_state',
        containsNamedEntity: false,
      });

      expect(refused).toMatchObject({
        ok: false,
        code: 'VALIDATION_FAILED',
        fields: {
          pillar: 'REQUIRED',
          locationText: 'REQUIRED',
          costBand: 'REQUIRED',
          responsibleAuthority: 'REQUIRED',
        },
      });
      const rows = await database.db.select({ id: submission.id }).from(submission);
      expect(rows).toHaveLength(0);
    } finally {
      await database.dispose();
    }
  });

  it('publishes an issue with no cost band or authority and shows no personal data', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {
        name: 'Ward IV, Agbowo',
        localGovernmentArea: 'Ibadan North',
      });
      const authorId = await createMember(database.db, {
        wardId,
        displayName: 'Adeola O.',
        fullName: 'Adeola Ogunleye',
        telephoneNumber: '+2348123456789',
      });
      const { ports } = submissionPorts(database);

      const published = await publishSubmission(
        { kind: 'member', memberId: authorId },
        ports,
        {
          type: 'issue',
          body: BODY,
          pillar: 'infrastructure',
          locationText: 'Agbowo market, behind the express',
          locationScope: 'in_state',
          containsNamedEntity: false,
        },
      );
      expect(published).toMatchObject({
        ok: true,
        submission: {
          type: 'issue',
          status: 'awaiting_decision',
          ledgerEligible: true,
          submittedAt: AT,
          decisionDueAt: '2026-12-22T09:00:00Z',
        },
      });

      const read = await readSubmissionRecord({ kind: 'public' }, recordPorts(database), {
        reference: (published as { submission: { reference: string } }).submission.reference,
      });
      expect(read.ok).toBe(true);
      if (!read.ok) return;

      // `FEAT-003`: display name, ward, pillar, date and status are public; the telephone number,
      // member identifier and real name never are (`C-023`).
      expect(read.record.submission).toMatchObject({
        authorDisplayName: 'Adeola O.',
        type: 'issue',
        pillar: 'infrastructure',
        status: 'awaiting_decision',
        submittedAt: AT,
        ward: { name: 'Ward IV, Agbowo', localGovernmentArea: 'Ibadan North' },
      });
      expect(read.record.submission.costBand).toBeUndefined();
      expect(read.record.submission.responsibleAuthority).toBeUndefined();
      const projection = JSON.stringify(read.record);
      expect(projection).not.toContain('+2348123456789');
      expect(projection).not.toContain('Adeola Ogunleye');
      expect(projection).not.toContain(authorId);
    } finally {
      await database.dispose();
    }
  });

  it('withholds a declared named entity and publishes its legal note with no body text', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const { ports } = submissionPorts(database);

      const published = await publishSubmission(
        { kind: 'member', memberId: authorId },
        ports,
        {
          type: 'proposal',
          body: BODY,
          pillar: 'infrastructure',
          locationText: 'Agbowo market, behind the express',
          locationScope: 'in_state',
          costBand: '5m_to_20m',
          responsibleAuthority: 'Ibadan North Local Government',
          containsNamedEntity: true,
        },
      );
      expect(published).toMatchObject({
        ok: true,
        submission: { status: 'withheld', ledgerEligible: true },
      });
      if (!('submission' in published) || !('legalReviewId' in published.submission)) {
        throw new Error('a withheld submission must name its legal review');
      }

      const review = await database.db
        .select({ status: legalReview.status, publicNote: legalReview.publicNote })
        .from(legalReview)
        .where(eq(legalReview.submissionId, published.submission.id));
      expect(review).toHaveLength(1);
      expect(review[0]?.status).toBe('open');
      expect(review[0]?.publicNote).toContain('held for legal review');

      const read = await readSubmissionRecord({ kind: 'public' }, recordPorts(database), {
        reference: published.submission.reference,
      });
      expect(read.ok).toBe(true);
      if (!read.ok) return;
      // `C-023`: no body text, the public legal note instead; the row is still counted in the ledger.
      expect(read.record.submission.status).toBe('withheld');
      expect(read.record.submission.body).toBe('');
      expect(read.record.legalNote).toBe(review[0]?.publicNote);

      const ledger = await readPublicLedger({ kind: 'public' }, ledgerPorts(database), {});
      expect(ledger.ok).toBe(true);
      if (!ledger.ok) return;
      expect(ledger.totals.withheld).toBe(1);
      expect(ledger.entries.map((entry) => entry.outcomeLabel)).toEqual(['withheld']);
      expect(ledger.entries[0]?.legalNote).toBe(review[0]?.publicNote);

      const audit = await database.db
        .select({ action: auditEvent.action, reason: auditEvent.reason })
        .from(auditEvent);
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ action: 'submission.published' });
      expect(audit[0]?.reason).toContain('WITHHELD');
    } finally {
      await database.dispose();
    }
  });

  it('accepts an out-of-area submission without a decision promise and keeps it out of the ledger', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const staffId = await createStaffUser(database.db, {});
      const { ports } = submissionPorts(database);

      const published = await publishSubmission(
        { kind: 'member', memberId: authorId },
        ports,
        {
          type: 'issue',
          body: BODY,
          pillar: 'infrastructure',
          locationText: 'Ojota, Lagos State',
          locationScope: 'out_of_state',
          containsNamedEntity: false,
        },
      );
      expect(published).toMatchObject({
        ok: true,
        submission: { status: 'out_of_area', ledgerEligible: false },
      });
      if (!('submission' in published)) throw new Error('expected a published submission');

      const ledger = await readPublicLedger({ kind: 'public' }, ledgerPorts(database), {});
      expect(ledger.ok).toBe(true);
      if (!ledger.ok) return;
      expect(ledger.totals).toMatchObject({ declined: 0, unanswered: 0, withheld: 0 });
      expect(ledger.entries).toHaveLength(0);

      const decisions = createDecisionRepository(database.db);
      const rate = await decisions.readAnswerRate({
        periodStart: '2026-01-01T00:00:00Z',
        periodEnd: AT,
        at: AT,
      });
      expect(rate).toMatchObject({ eligible: 0, answeredWithin21Days: 0, excludedOutOfArea: 1 });

      // `FEAT-007`: an out-of-area submission never enters the decision queue and cannot be answered.
      const queue = await decisions.readQueue({ state: 'all', limit: 50, at: AT });
      expect(queue.rows.map((row) => row.reference)).not.toContain(
        published.submission.reference,
      );
      const refused = await publishDecision(
        { staffId, role: 'response_staff' },
        decisionPorts(database),
        {
          reference: published.submission.reference,
          type: 'decline',
          reason: 'No decision is promised outside Oyo State.',
        },
      );
      expect(refused).toMatchObject({
        ok: false,
        code: 'POLICY_VIOLATION',
        cause: 'SUBMISSION_OUT_OF_AREA',
      });
    } finally {
      await database.dispose();
    }
  });
});

describe('backing a submission (FEAT-005, C-017, C-018)', () => {
  it('counts once, keeps the ward snapshot, and refuses a duplicate or the author', async () => {
    const database = await createTestDatabase();
    try {
      const wardA = await createWard(database.db, { name: 'Ward I, Abaemo' });
      const wardB = await createWard(database.db, { name: 'Ward II, Bodija' });
      const wardC = await createWard(database.db, { name: 'Ward III, Agodi' });
      const authorId = await createMember(database.db, { wardId: wardA });
      const backingMemberId = await createMember(database.db, {
        wardId: wardB,
        identityState: 'checked',
      });
      const unresolvedMemberId = await createMember(database.db, { wardId: null });
      const submissionId = await createSubmission(database.db, {
        authorId,
        wardId: wardA,
        reference: 'ODP-940001',
      });
      const ports = backingPorts(database);

      const recorded = await backSubmission(
        { kind: 'member', memberId: backingMemberId },
        ports,
        { reference: 'ODP-940001' },
      );
      expect(recorded).toMatchObject({
        ok: true,
        counts: {
          backingCount: 1,
          checkedBackingCount: 1,
          wardSpread: [{ wardId: wardB, count: 1 }],
        },
      });
      if (!('backing' in recorded)) throw new Error('expected a recorded backing');
      expect(recorded.backing.wardIdAtBacking).toBe(wardB);

      const duplicate = await backSubmission(
        { kind: 'member', memberId: backingMemberId },
        ports,
        { reference: 'ODP-940001' },
      );
      expect(duplicate).toMatchObject({
        ok: false,
        code: 'CONFLICT_DUPLICATE_BACKING',
        fields: { submissionId: 'ALREADY_SET' },
      });

      const own = await backSubmission({ kind: 'member', memberId: authorId }, ports, {
        reference: 'ODP-940001',
      });
      expect(own).toMatchObject({
        ok: false,
        code: 'POLICY_VIOLATION',
        cause: 'AUTHOR_CANNOT_BACK_OWN_SUBMISSION',
      });

      const unresolved = await backSubmission(
        { kind: 'member', memberId: unresolvedMemberId },
        ports,
        { reference: 'ODP-940001' },
      );
      expect(unresolved).toMatchObject({
        ok: false,
        code: 'POLICY_VIOLATION',
        cause: 'WARD_UNRESOLVED',
      });

      // `FEAT-005`: a member's later ward change does not rewrite the ward their backing was given in.
      await database.db.update(member).set({ wardId: wardC }).where(eq(member.id, backingMemberId));
      const snapshot = await createBackingRepository(database.db).tally(submissionId);
      expect(snapshot.wardSpread).toEqual([{ wardId: wardB, count: 1 }]);

      const withdrawn = await withdrawBacking(
        { kind: 'member', memberId: backingMemberId },
        ports,
        { reference: 'ODP-940001' },
      );
      expect(withdrawn).toMatchObject({ ok: true, counts: { backingCount: 0 } });
      const rows = await database.db
        .select({ state: backing.state })
        .from(backing)
        .where(eq(backing.submissionId, submissionId));
      // Withdrawal is a state change: the row stays, the count falls.
      expect(rows).toEqual([{ state: 'withdrawn' }]);
    } finally {
      await database.dispose();
    }
  });
});

describe('holding a concentrated backing count (FEAT-005, C-085)', () => {
  it('reads the record count as under review and leaves every backing in place', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, { name: 'Ward V, Mokola' });
      const authorId = await createMember(database.db, { wardId });
      const submissionId = await createSubmission(database.db, {
        authorId,
        wardId,
        reference: 'ODP-990001',
      });

      // 51 backings today from accounts created in the last seven days: the daily volume rule holds
      // the count, and the record must read as under review rather than publish a settled number.
      const backedAt = hoursFromNow(-1);
      const memberCreatedAt = hoursFromNow(-2);
      const rows = [];
      for (let index = 0; index < 51; index += 1) {
        const memberId = await createMember(database.db, {
          wardId,
          createdAt: memberCreatedAt,
        });
        rows.push({
          id: `bkg_${String(index + 1).padStart(4, '0')}`,
          submissionId,
          memberId,
          identityStateAtBacking: 'registered' as const,
          wardIdAtBacking: wardId,
          state: 'active' as const,
          createdAt: backedAt,
        });
      }
      await database.db.insert(backing).values(rows);

      const read = await readSubmissionRecord({ kind: 'public' }, recordPorts(database), {
        reference: 'ODP-990001',
      });
      expect(read.ok).toBe(true);
      if (!read.ok) return;
      expect(read.record.submission.backing).toMatchObject({
        backingCount: 51,
        countState: 'under_review',
      });

      // Holding a count never rejects a member and never changes a backing's state (`C-085`).
      const states = await database.db
        .select({ state: backing.state })
        .from(backing)
        .where(eq(backing.submissionId, submissionId));
      expect(states).toHaveLength(51);
      expect(states.every((row) => row.state === 'active')).toBe(true);
    } finally {
      await database.dispose();
    }
  });
});

describe('answering a submission (FEAT-007, C-043, C-044)', () => {
  it('requires every commit field and a reason in every mode', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const staffId = await createStaffUser(database.db, {});
      await createSubmission(database.db, { authorId, wardId, reference: 'ODP-950001' });
      const ports = decisionPorts(database);

      const incompleteCommit = await publishDecision(
        { staffId, role: 'response_staff' },
        ports,
        { reference: 'ODP-950001', type: 'commit', reason: 'A promise.' },
      );
      expect(incompleteCommit).toMatchObject({
        ok: false,
        code: 'VALIDATION_FAILED',
        fields: {
          owner: 'REQUIRED',
          costBand: 'REQUIRED',
          targetDate: 'REQUIRED',
          pillar: 'REQUIRED',
        },
      });

      for (const type of ['commit', 'decline', 'refer'] as const) {
        const emptyReason = await publishDecision(
          { staffId, role: 'response_staff' },
          ports,
          { reference: 'ODP-950001', type, reason: '   ' },
        );
        expect(emptyReason).toMatchObject({
          ok: false,
          code: 'VALIDATION_FAILED',
          fields: { reason: 'REQUIRED' },
        });
      }

      const referWithoutAuthority = await publishDecision(
        { staffId, role: 'response_staff' },
        ports,
        {
          reference: 'ODP-950001',
          type: 'refer',
          reason: 'The local government holds this power.',
        },
      );
      expect(referWithoutAuthority).toMatchObject({
        ok: false,
        code: 'VALIDATION_FAILED',
        fields: { authority: 'REQUIRED' },
      });

      const rows = await database.db.select({ id: decision.id }).from(decision);
      expect(rows).toHaveLength(0);
    } finally {
      await database.dispose();
    }
  });

  it('writes one live commit and its commitment, then a revision that supersedes without rewriting', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, { name: 'Ward IV, Agbowo' });
      const authorId = await createMember(database.db, { wardId });
      const staffId = await createStaffUser(database.db, { fullName: 'A. Balogun' });
      const submissionId = await createSubmission(database.db, {
        authorId,
        wardId,
        reference: 'ODP-960001',
      });
      const ports = decisionPorts(database);

      const published = assertPublished(
        await publishDecision(
          { staffId, role: 'response_staff' },
          ports,
          {
            reference: 'ODP-960001',
            type: 'commit',
            reason:
              'The borehole is on the 2027 water programme for Ibadan North and the contractor is named.',
            owner: 'Director, Water Resources, Ibadan North',
            costBand: '5m_to_20m',
            targetDate: '2027-03-31',
            pillar: 'infrastructure',
          },
        ),
      );
      expect(published.commitment).toMatchObject({
        status: 'committed',
        owner: 'Director, Water Resources, Ibadan North',
        targetDate: '2027-03-31',
        pillar: 'infrastructure',
      });

      const read = await readSubmissionRecord({ kind: 'public' }, recordPorts(database), {
        reference: 'ODP-960001',
      });
      expect(read.ok).toBe(true);
      if (!read.ok) return;
      expect(read.record.decision).toMatchObject({
        version: 1,
        type: 'commit',
        reason:
          'The borehole is on the 2027 water programme for Ibadan North and the contractor is named.',
        signatoryDisplayName: 'A. Balogun',
      });
      expect(read.record.commitment).toMatchObject({
        owner: 'Director, Water Resources, Ibadan North',
        status: 'committed',
      });

      const second = await publishDecision(
        { staffId, role: 'response_staff' },
        ports,
        {
          reference: 'ODP-960001',
          type: 'decline',
          reason: 'A second live decision must be refused.',
        },
      );
      expect(second).toMatchObject({ ok: false, code: 'CONFLICT_ALREADY_DECIDED' });
      const liveRows = await database.db
        .select({ id: decision.id })
        .from(decision)
        .where(eq(decision.submissionId, submissionId));
      expect(liveRows).toHaveLength(1);

      const revised = assertRevised(
        await reviseDecision(
          { staffId, role: 'response_staff' },
          ports,
          {
            supersedesDecisionId: published.decision.id,
            type: 'commit',
            reason:
              'The programme slipped to the second quarter; the revised date reflects the appropriation line.',
            owner: 'Director, Water Resources, Ibadan North',
            costBand: '5m_to_20m',
            targetDate: '2027-06-30',
            pillar: 'infrastructure',
          },
        ),
      );
      expect(revised.decision.version).toBe(2);
      expect(revised.decision.supersedesDecisionId).toBe(published.decision.id);
      expect(revised.commitment?.id).toBe(published.commitment?.id);
      expect(revised.commitment?.targetDate).toBe('2027-06-30');

      const after = await readSubmissionRecord({ kind: 'public' }, recordPorts(database), {
        reference: 'ODP-960001',
      });
      expect(after.ok).toBe(true);
      if (!after.ok) return;
      expect(after.record.decision?.version).toBe(2);
      // `FEAT-007`: the earlier answer is retained and shown as superseded, never overwritten.
      expect(after.record.supersededDecisions).toHaveLength(1);
      expect(after.record.supersededDecisions[0]).toMatchObject({
        id: published.decision.id,
        version: 1,
        reason:
          'The borehole is on the 2027 water programme for Ibadan North and the contractor is named.',
      });

      // The register carries one commitment row, updated in place rather than duplicated.
      const commitmentRows = await database.db
        .select({ id: commitment.id, targetDate: commitment.targetDate })
        .from(commitment)
        .where(eq(commitment.submissionId, submissionId));
      expect(commitmentRows).toEqual([
        { id: published.commitment?.id, targetDate: '2027-06-30' },
      ]);

      // A publication and a revision are two audit events with two named actions (`NFR-028`).
      const audit = await database.db
        .select({ action: auditEvent.action, reason: auditEvent.reason })
        .from(auditEvent)
        .orderBy(auditEvent.occurredAt, auditEvent.action);
      expect(audit).toEqual([
        { action: 'decision.published', reason: 'COMMIT_V1' },
        { action: 'decision.revised', reason: 'REVISION_V2' },
      ]);
    } finally {
      await database.dispose();
    }
  });

  it('publishes a refer with its authority and no commitment', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const staffId = await createStaffUser(database.db, {});
      const submissionId = await createSubmission(database.db, {
        authorId,
        wardId,
        reference: 'ODP-970001',
      });
      const ports = decisionPorts(database);

      const published = assertPublished(
        await publishDecision(
          { staffId, role: 'response_staff' },
          ports,
          {
            reference: 'ODP-970001',
            type: 'refer',
            reason: 'The state ministry of works holds the power to repair this junction.',
            authority: 'Oyo State Ministry of Works',
          },
        ),
      );
      expect(published.commitment).toBeNull();
      expect(published.decision.authority).toBe('Oyo State Ministry of Works');

      const read = await readSubmissionRecord({ kind: 'public' }, recordPorts(database), {
        reference: 'ODP-970001',
      });
      expect(read.ok).toBe(true);
      if (!read.ok) return;
      expect(read.record.decision).toMatchObject({
        type: 'refer',
        authority: 'Oyo State Ministry of Works',
        reason: 'The state ministry of works holds the power to repair this junction.',
      });
      expect(read.record.commitment).toBeNull();

      const commitmentRows = await database.db
        .select({ id: commitment.id })
        .from(commitment)
        .where(eq(commitment.submissionId, submissionId));
      expect(commitmentRows).toHaveLength(0);
    } finally {
      await database.dispose();
    }
  });

  it('reflects the published decision in the search projection', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const staffId = await createStaffUser(database.db, {});
      const body =
        'The reservoir behind the grammar school has silted up and the taps in the science block have been dry all term.';

      const published = await publishSubmission(
        { kind: 'member', memberId: authorId },
        submissionPorts(database).ports,
        {
          type: 'issue',
          body,
          pillar: 'infrastructure',
          locationText: 'Grammar school, Ibadan North',
          locationScope: 'in_state',
          containsNamedEntity: false,
        },
      );
      expect(published).toMatchObject({ ok: true });
      if (!('submission' in published)) throw new Error('expected a published submission');

      const before = await searchSubmissions({ kind: 'public' }, ledgerPorts(database), {
        q: 'reservoir',
      });
      expect(before.ok).toBe(true);
      if (!before.ok) return;
      expect(before.results[0]).toMatchObject({
        reference: published.submission.reference,
        status: 'awaiting_decision',
      });

      const answered = assertPublished(
        await publishDecision(
          { staffId, role: 'response_staff' },
          decisionPorts(database),
          {
            reference: published.submission.reference,
            type: 'refer',
            reason: 'The school reservoir is a state education works item, not a campaign promise.',
            authority: 'Oyo State Ministry of Education',
          },
        ),
      );
      expect(answered.decision.type).toBe('refer');

      // `C-038`: the search returns published submissions with their real status. A decided
      // submission must not keep reading as awaiting a decision after the answer is published.
      const after = await searchSubmissions({ kind: 'public' }, ledgerPorts(database), {
        q: 'reservoir',
      });
      expect(after.ok).toBe(true);
      if (!after.ok) return;
      expect(after.results[0]).toMatchObject({
        reference: published.submission.reference,
        status: 'decided',
      });
    } finally {
      await database.dispose();
    }
  });

  it('excludes held and out-of-area work from the decision queue and refuses it as legal hold', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const staffId = await createStaffUser(database.db, {});
      const withheldId = await createSubmission(database.db, {
        authorId,
        wardId,
        reference: 'ODP-980001',
        status: 'withheld',
      });
      await createSubmission(database.db, {
        authorId,
        wardId,
        reference: 'ODP-980002',
        status: 'withdrawn',
        submittedAt: '2026-10-01T09:00:00Z',
        withdrawnAt: '2026-10-02T09:00:00Z',
      });
      const outOfAreaId = await createSubmission(database.db, {
        authorId,
        wardId,
        reference: 'ODP-980003',
      });
      await database.db
        .update(submission)
        .set({ locationScope: 'out_of_state' })
        .where(eq(submission.id, outOfAreaId));

      const decisions = createDecisionRepository(database.db);
      const queue = await decisions.readQueue({ state: 'all', limit: 50, at: AT });
      const references = queue.rows.map((row) => row.reference);
      // `C-040`: `all` is the history view but still never carries held, withdrawn or out-of-area work.
      expect(references).not.toContain('ODP-980001');
      expect(references).not.toContain('ODP-980002');
      expect(references).not.toContain('ODP-980003');

      const refused = await publishDecision(
        { staffId, role: 'response_staff' },
        decisionPorts(database),
        {
          reference: 'ODP-980001',
          type: 'decline',
          reason: 'This cannot be answered while it is under legal review.',
        },
      );
      expect(refused).toMatchObject({ ok: false, code: 'LEGAL_HOLD' });
      const legalRows = await database.db
        .select({ id: legalReview.id })
        .from(legalReview)
        .where(eq(legalReview.submissionId, withheldId));
      expect(legalRows).toHaveLength(0);
    } finally {
      await database.dispose();
    }
  });
});
