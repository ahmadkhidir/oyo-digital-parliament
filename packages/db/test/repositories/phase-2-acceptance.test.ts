/**
 * The Record Opens, verified end to end over the real record (`FEAT-003`, `FEAT-005`, `FEAT-007`;
 * issue #217's phase gate).
 *
 * The phase's repository suites already prove the publication, the backing, the decision and the
 * ledger against PostgreSQL. This suite covers the acceptance criteria those suites leave to a single
 * journey, where one rule depends on another and the in-memory domain suites cannot show that the
 * shipped adapters agree:
 *
 * - **a draft is private, restorable and consumed by publication** (`FEAT-003`, `C-012`/`C-014`);
 * - **a similar submission in the same ward is offered before a duplicate, and the choice is
 *   recorded** (`FEAT-003`, `C-016`, `C-079`; the model flag is off, so this is the deterministic
 *   fallback the release gate ships);
 * - **withdrawing after a commit keeps the backings and the commitment, marked as withdrawn**
 *   (`FEAT-005`, `FEAT-007`, `FEAT-008`, `C-015`);
 * - **a colleague's reservation blocks a competing decision until it is released** (`FEAT-007`,
 *   `C-041`/`C-042`).
 *
 * Nothing here re-implements a rule: every assertion is made against the domain use case composed over
 * `packages/db`'s repositories exactly as the deployable composes them.
 */
import { describe, expect, it } from 'vitest';
import type {
  BackingAnalyticsPort,
  BackingMemberView,
  BackingPorts,
  BackingSubmissionView,
  DecisionAnalyticsPort,
  DecisionPorts,
  SubmissionAnalyticsPort,
  SubmissionMemberPort,
  SubmissionPorts,
} from '@odp/domain';
import {
  backSubmission,
  discardSubmissionDraft,
  findSimilarSubmissions,
  publishDecision,
  publishSubmission,
  readCommitmentRegister,
  readSubmissionRecord,
  releaseDecisionReservation,
  saveDecisionDraft,
  saveSubmissionDraft,
  withdrawSubmission,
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
import { commitment } from '../../src/schema/commitment.ts';
import { decision } from '../../src/schema/decision.ts';
import { submission } from '../../src/schema/submission.ts';
import { submissionDraft } from '../../src/schema/submission-draft.ts';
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

/** A body comfortably inside the thirty-to-two-thousand window. */
const BODY =
  'The borehole at Agbowo market has been dry since March and the women selling there buy water from vendors at twice the price.';

/** A second body in the same subject, so the fallback has something to rank. */
const SIMILAR_BODY =
  'The borehole at Agbowo market has been dry since March and the women selling there buy water from vendors.';

type Database = Awaited<ReturnType<typeof createTestDatabase>>;

/** A clock a test can move, so the thirty-day draft window is exercised without waiting. */
interface MutableClock {
  current: string;
  now(): Date;
}

function clockAt(instant: string): MutableClock {
  function now(): Date {
    return new Date(clock.current);
  }
  const clock: MutableClock = { current: instant, now };
  return clock;
}

/** A deterministic `C-001` identifier generator, so a failure reproduces.
 *
 * The counter is module-wide: one record written by several port bundles must never hand the audit
 * table the same identifier twice.
 */
let identifierCount = 0;
function identifiers(): { next(prefix: string): string } {
  return {
    next(prefix: string) {
      identifierCount += 1;
      return `${prefix}_${String(identifierCount).padStart(6, '0')}`;
    },
  };
}

/** A limiter that admits every write (`NFR-027` is measured elsewhere). */
const ALLOW_ALL = {
  async consume() {
    return { allowed: true, retryAfterSeconds: 0 };
  },
};

/** The durable queue the record does not model yet (`C-001` `WRITE_QUEUED`, doc gap #228). */
const NO_QUEUE = {
  async enqueue(): Promise<never> {
    throw new Error('the durable write queue has no store in this slice');
  },
};

/** An idempotency store that never replays, for the tests that do not name a key. */
const NO_REPLAY = {
  async read() {
    return null;
  },
  async record() {},
};

/** A cache invalidator that always answers, keeping the families it was asked to clear. */
function cache(): { invalidated: string[]; invalidate(input: { family: string }): Promise<{ generation: number }> } {
  const invalidated: string[] = [];
  return {
    invalidated,
    async invalidate(input) {
      invalidated.push(input.family);
      return { generation: invalidated.length };
    },
  };
}

/** Records the analytics events a write emitted, in the `C-089` shape the port receives. */
function analyticRecorder(): SubmissionAnalyticsPort & {
  readonly events: { readonly name: string; readonly properties: Record<string, unknown> }[];
} {
  const events: { name: string; properties: Record<string, unknown> }[] = [];
  return {
    events,
    async emit(event) {
      events.push({ name: event.name, properties: { ...event.properties } });
    },
  };
}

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

/** The submission port bundle the deployable composes. */
function submissionPorts(
  database: Database,
  clock: MutableClock,
  analytics: SubmissionAnalyticsPort = analyticRecorder(),
): SubmissionPorts {
  const submissions = createSubmissionRepository(database.db);
  return {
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
    cache: cache(),
    audit: createAuditEventRepository(database.db),
    analytics,
    clock,
    identifiers: identifiers(),
  };
}

/** The public record reader over the real repository. */
function recordPorts(database: Database): SubmissionPorts {
  return submissionPorts(database, clockAt(AT));
}

/** The backing bundle over the real backing and member repositories. */
function backingPorts(database: Database): BackingPorts {
  const submissions = createSubmissionRepository(database.db);
  return {
    members: backingMembers(database),
    submissions: {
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
    },
    backings: createBackingRepository(database.db),
    idempotency: NO_REPLAY,
    rateLimits: ALLOW_ALL,
    queuedWrites: NO_QUEUE,
    audit: createAuditEventRepository(database.db),
    analytics: {
      async emit() {},
    } satisfies BackingAnalyticsPort,
    clock: clockAt(AT),
    identifiers: identifiers(),
  };
}

/** The decision bundle over the real decision, notification and audit repositories. */
function decisionPorts(database: Database, clock: MutableClock = clockAt(AT)): DecisionPorts {
  const decisions = createDecisionRepository(database.db);
  return {
    cases: decisions,
    drafts: decisions,
    decisions,
    commitments: decisions,
    queue: decisions,
    idempotency: decisions,
    notices: createOutboundNotificationRepository(database.db),
    cache: cache(),
    audit: createAuditEventRepository(database.db),
    analytics: {
      async emit() {},
    } satisfies DecisionAnalyticsPort,
    clock,
    identifiers: identifiers(),
  };
}

describe('a private draft (FEAT-003, C-012, C-013, C-014)', () => {
  it('is saved privately, restored with its fields, and consumed by publication', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, { name: 'Ward IV, Agbowo' });
      const authorId = await createMember(database.db, { wardId });
      const clock = clockAt(AT);
      const ports = submissionPorts(database, clock);

      const saved = await saveSubmissionDraft({ kind: 'member', memberId: authorId }, ports, {
        type: 'proposal',
        body: BODY,
        pillar: 'infrastructure',
        locationText: 'Agbowo market, Ibadan North',
        locationScope: 'in_state',
        costBand: '5m_to_20m',
        responsibleAuthority: 'Ibadan North Local Government',
      });
      expect(saved).toMatchObject({
        ok: true,
        authorId,
        status: 'draft',
        createdAt: AT,
        expiresAt: '2026-12-31T09:00:00Z',
      });
      if (!('id' in saved)) throw new Error('expected a saved draft');

      // A draft never reaches the public record or its search projection.
      const draftRows = await database.db
        .select({ status: submissionDraft.status, body: submissionDraft.body })
        .from(submissionDraft)
        .where(eq(submissionDraft.id, saved.id));
      expect(draftRows).toEqual([{ status: 'draft', body: BODY }]);
      const submissionRows = await database.db.select({ id: submission.id }).from(submission);
      expect(submissionRows).toHaveLength(0);
      const reporting = createReportingRepository(database.db);
      const draftSearch = await reporting.search({ q: 'borehole', limit: 20 });
      expect(draftSearch.results).toHaveLength(0);

      // Returning to it restores exactly what was typed.
      const restored = await createSubmissionDraftRepository(database.db).findById(saved.id);
      expect(restored).toMatchObject({
        id: saved.id,
        authorId,
        type: 'proposal',
        body: BODY,
        pillar: 'infrastructure',
        costBand: '5m_to_20m',
        responsibleAuthority: 'Ibadan North Local Government',
        expiresAt: '2026-12-31T09:00:00Z',
      });

      // Publishing the draft writes the public record and consumes the private copy.
      const published = await publishSubmission(
        { kind: 'member', memberId: authorId },
        ports,
        {
          draftId: saved.id,
          type: 'proposal',
          body: BODY,
          pillar: 'infrastructure',
          locationText: 'Agbowo market, Ibadan North',
          locationScope: 'in_state',
          costBand: '5m_to_20m',
          responsibleAuthority: 'Ibadan North Local Government',
          containsNamedEntity: false,
        },
      );
      expect(published).toMatchObject({ ok: true, submission: { status: 'awaiting_decision' } });
      expect(await createSubmissionDraftRepository(database.db).findById(saved.id)).toBeNull();
    } finally {
      await database.dispose();
    }
  });

  it('is refused once its thirty-day window has passed', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const clock = clockAt(AT);
      const ports = submissionPorts(database, clock);

      const saved = await saveSubmissionDraft({ kind: 'member', memberId: authorId }, ports, {
        type: 'issue',
        body: BODY,
        pillar: 'infrastructure',
        locationText: 'Agbowo market, Ibadan North',
        locationScope: 'in_state',
      });
      if (!('id' in saved)) throw new Error('expected a saved draft');

      // Exactly thirty days later the draft is out of its retention window.
      clock.current = '2026-12-31T09:00:00Z';
      const refused = await publishSubmission({ kind: 'member', memberId: authorId }, ports, {
        draftId: saved.id,
        type: 'issue',
        body: BODY,
        pillar: 'infrastructure',
        locationText: 'Agbowo market, Ibadan North',
        locationScope: 'in_state',
        containsNamedEntity: false,
      });
      expect(refused).toMatchObject({ ok: false, code: 'NOT_FOUND', cause: 'DRAFT_EXPIRED' });
    } finally {
      await database.dispose();
    }
  });

  it('is discarded on request and never returns', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, {});
      const authorId = await createMember(database.db, { wardId });
      const ports = submissionPorts(database, clockAt(AT));

      const saved = await saveSubmissionDraft({ kind: 'member', memberId: authorId }, ports, {
        type: 'issue',
        body: BODY,
        pillar: 'infrastructure',
        locationText: 'Agbowo market, Ibadan North',
        locationScope: 'in_state',
      });
      if (!('id' in saved)) throw new Error('expected a saved draft');

      const discarded = await discardSubmissionDraft(
        { kind: 'member', memberId: authorId },
        ports,
        { draftId: saved.id },
      );
      expect(discarded).toEqual({ ok: true, discarded: true });
      expect(await createSubmissionDraftRepository(database.db).findById(saved.id)).toBeNull();
    } finally {
      await database.dispose();
    }
  });
});

describe('the similar-submission offer (FEAT-003, C-016, C-079)', () => {
  it('offers the same ward’s record, never another ward’s or the author’s own, and records the choice', async () => {
    const database = await createTestDatabase();
    try {
      const wardA = await createWard(database.db, { name: 'Ward IV, Agbowo' });
      const wardB = await createWard(database.db, { name: 'Ward V, Mokola' });
      const authorId = await createMember(database.db, { wardId: wardA });
      const neighbourId = await createMember(database.db, { wardId: wardA });
      const otherWardId = await createMember(database.db, { wardId: wardB });

      const existingId = await createSubmission(database.db, {
        authorId,
        wardId: wardA,
        reference: 'ODP-950001',
        body: BODY,
      });

      const analytics = analyticRecorder();
      const ports = submissionPorts(database, clockAt(AT), analytics);

      // The same ward sees the existing record; another ward has no corpus for it.
      const sameWard = await findSimilarSubmissions(
        { kind: 'member', memberId: neighbourId },
        ports,
        { body: SIMILAR_BODY },
      );
      expect(sameWard).toMatchObject({ ok: true });
      if (!sameWard.ok) return;
      expect(sameWard.candidates[0]).toMatchObject({
        submissionId: existingId,
        reference: 'ODP-950001',
      });
      expect(sameWard.candidates[0]?.similarityScore).toBeGreaterThan(0.6);

      const otherWard = await findSimilarSubmissions(
        { kind: 'member', memberId: otherWardId },
        ports,
        { body: SIMILAR_BODY },
      );
      expect(otherWard).toEqual({ ok: true, candidates: [] });

      // An author is shown as author, not offered their own record.
      const own = await findSimilarSubmissions(
        { kind: 'member', memberId: authorId },
        ports,
        { body: SIMILAR_BODY },
      );
      expect(own).toEqual({ ok: true, candidates: [] });

      // Continuing publishes a separate submission and records that a suggestion was shown.
      const published = await publishSubmission(
        { kind: 'member', memberId: neighbourId },
        ports,
        {
          type: 'issue',
          body: SIMILAR_BODY,
          pillar: 'infrastructure',
          locationText: 'Agbowo market, Ibadan North',
          locationScope: 'in_state',
          containsNamedEntity: false,
          similarSubmissionChoice: 'continued',
        },
      );
      expect(published).toMatchObject({ ok: true });
      // The publication event belongs to the domain; `duplicate_choice_recorded` is emitted by the
      // web action that carried the choice (`EVT-014`), and is asserted in the live flow.
      expect(analytics.events.some((event) => event.name === 'submission_published')).toBe(true);
      const rows = await database.db.select({ id: submission.id }).from(submission);
      expect(rows).toHaveLength(2);
    } finally {
      await database.dispose();
    }
  });
});

describe('withdrawing after a commitment (FEAT-005, FEAT-007, FEAT-008, C-015)', () => {
  it('keeps the backings and the commitment, marked as withdrawn by the author', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, { name: 'Ward IV, Agbowo' });
      const authorId = await createMember(database.db, { wardId, displayName: 'Adeola O.' });
      const backerId = await createMember(database.db, { wardId, displayName: 'Bola A.' });
      const staffId = await createStaffUser(database.db, { fullName: 'A. Balogun' });

      const published = await publishSubmission(
        { kind: 'member', memberId: authorId },
        submissionPorts(database, clockAt(AT)),
        {
          type: 'proposal',
          body: BODY,
          pillar: 'infrastructure',
          locationText: 'Agbowo market, Ibadan North',
          locationScope: 'in_state',
          costBand: '5m_to_20m',
          responsibleAuthority: 'Ibadan North Local Government',
          containsNamedEntity: false,
        },
      );
      expect(published).toMatchObject({ ok: true });
      if (!published.ok || !('submission' in published)) throw new Error('expected a publication');

      const backed = await backSubmission({ kind: 'member', memberId: backerId }, backingPorts(database), {
        reference: published.submission.reference,
      });
      if (!backed.ok) throw new Error(`backing refused: ${JSON.stringify(backed)}`);
      expect(backed).toMatchObject({ ok: true, counts: { backingCount: 1 } });

      const answered = await publishDecision(
        { staffId, role: 'response_staff' },
        decisionPorts(database),
        {
          reference: published.submission.reference,
          type: 'commit',
          reason: 'The borehole is on the ward works programme for the first quarter.',
          owner: 'Director, Water Resources',
          costBand: '5m_to_20m',
          targetDate: '2027-03-31',
          pillar: 'infrastructure',
        },
      );
      expect(answered).toMatchObject({ ok: true });

      const withdrawn = await withdrawSubmission(
        { kind: 'member', memberId: authorId },
        submissionPorts(database, clockAt(AT)),
        { reference: published.submission.reference, reason: 'The ask has been met by another route.' },
      );
      expect(withdrawn).toMatchObject({
        ok: true,
        submission: { status: 'withdrawn', withdrawnAt: AT },
        backingsRetained: 1,
        commitment: { withdrawnByAuthor: true },
      });

      // The public record keeps the decision, the backings and the commitment, marked.
      const read = await readSubmissionRecord(
        { kind: 'public' },
        recordPorts(database),
        { reference: published.submission.reference },
      );
      expect(read.ok).toBe(true);
      if (!read.ok) return;
      expect(read.record.submission.status).toBe('withdrawn');
      expect(read.record.submission.backing.backingCount).toBe(1);
      expect(read.record.decision?.type).toBe('commit');
      expect(read.record.commitment).toMatchObject({ status: 'committed', withdrawnByAuthor: true });

      // The commitment stays in the register rather than disappearing with the submission.
      const reporting = createReportingRepository(database.db);
      const register = await readCommitmentRegister(
        { kind: 'public' },
        {
          registers: reporting,
          ledger: reporting,
          search: reporting,
          wards: reporting,
          clock: clockAt(AT),
        },
        {},
      );
      expect(register.ok).toBe(true);
      if (!register.ok) return;
      expect(register.commitments[0]).toMatchObject({
        reference: published.submission.reference,
        withdrawnByAuthor: true,
      });

      // No row was deleted: the decision and commitment are still present.
      expect(
        await database.db.select({ id: decision.id }).from(decision).where(eq(decision.submissionId, published.submission.id)),
      ).toHaveLength(1);
      expect(
        await database.db.select({ id: commitment.id }).from(commitment).where(eq(commitment.submissionId, published.submission.id)),
      ).toHaveLength(1);
    } finally {
      await database.dispose();
    }
  });
});

describe('a decision draft’s reservation (FEAT-007, C-041, C-042)', () => {
  it('blocks a colleague until the holder releases it, then allows exactly one live decision', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db, { name: 'Ward IV, Agbowo' });
      const authorId = await createMember(database.db, { wardId });
      const holderId = await createStaffUser(database.db, { fullName: 'A. Balogun' });
      const colleagueId = await createStaffUser(database.db, { fullName: 'B. Ojo' });
      const submissionId = await createSubmission(database.db, {
        authorId,
        wardId,
        reference: 'ODP-960001',
      });

      const holder = decisionPorts(database);
      const colleague = decisionPorts(database);

      const saved = await saveDecisionDraft(
        { staffId: holderId, role: 'response_staff' },
        holder,
        { reference: 'ODP-960001', type: 'decline', reason: 'Draft in progress.' },
      );
      expect(saved).toMatchObject({ ok: true });
      if (!saved.ok) return;

      const blocked = await publishDecision(
        { staffId: colleagueId, role: 'response_staff' },
        colleague,
        {
          reference: 'ODP-960001',
          type: 'decline',
          reason: 'The campaign cannot fund this work this year.',
        },
      );
      expect(blocked).toMatchObject({
        ok: false,
        code: 'CONFLICT_RESERVED',
        meta: { holderStaffId: holderId },
      });

      const released = await releaseDecisionReservation(
        { staffId: holderId, role: 'response_staff' },
        holder,
        { decisionDraftId: saved.decisionDraft.id },
      );
      expect(released).toEqual({ ok: true, released: true });

      const published = await publishDecision(
        { staffId: colleagueId, role: 'response_staff' },
        colleague,
        {
          reference: 'ODP-960001',
          type: 'decline',
          reason: 'The campaign cannot fund this work this year.',
        },
      );
      if (!published.ok) throw new Error(`decision refused: ${JSON.stringify(published)}`);
      expect(published).toMatchObject({ ok: true });
      const rows = await database.db
        .select({ id: decision.id, signatoryId: decision.signatoryId })
        .from(decision)
        .where(eq(decision.submissionId, submissionId));
      expect(rows).toHaveLength(1);
      expect(rows[0]?.signatoryId).toBe(colleagueId);
    } finally {
      await database.dispose();
    }
  });
});
