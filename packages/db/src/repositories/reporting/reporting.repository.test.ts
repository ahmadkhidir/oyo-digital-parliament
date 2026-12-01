/**
 * The reporting repository (`C-024`, `C-025`, `C-038`; `FEAT-007`, `FEAT-008`).
 *
 * Proves the register's totals do not move with a filter, the ledger admits only in-state
 * submissions and keeps a withdrawn or later-accepted row, search reads the projection rather than
 * the record, and the snippet it answers with is readable text. The last suite composes the domain
 * use case over the repository so the label rule and the SQL totals are shown to agree.
 */
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createReportingRepository } from './reporting.repository.ts';
import { readPublicLedger } from '@odp/domain';
import { commitment } from '../../schema/commitment.ts';
import { legalReview } from '../../schema/legal-review.ts';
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
  testId,
} from '../../testing/index.ts';
import type { TestDatabaseClient } from '../../testing/index.ts';

const AT = '2026-11-25T10:00:00Z';

interface Fixture {
  readonly database: Awaited<ReturnType<typeof createTestDatabase>>;
  readonly wardA: string;
  readonly wardB: string;
  readonly declined: string;
  readonly laterAccepted: string;
  readonly unanswered: string;
  readonly withheld: string;
  readonly withdrawnDeclined: string;
  readonly withdrawnOverdue: string;
  readonly outOfArea: string;
  readonly referred: string;
}

async function fixture(): Promise<Fixture> {
  const database = await createTestDatabase();
  const db = database.db;
  const wardA = await createWard(db, {
    name: 'Ward IV, Agbowo',
    localGovernmentArea: 'Ibadan North',
  });
  const wardB = await createWard(db, {
    name: 'Ward V, Bodija',
    localGovernmentArea: 'Ibadan South-West',
  });
  const author = await createMember(db, { wardId: wardA });
  const staff = await createStaffUser(db, { fullName: 'A. Balogun' });

  const declined = await createSubmission(db, {
    authorId: author,
    wardId: wardA,
    reference: 'ODP-004401',
    status: 'decided',
    submittedAt: '2026-10-02T11:00:00Z',
  });
  await createDecision(db, {
    submissionId: declined,
    signatoryId: staff,
    type: 'decline',
    publishedAt: '2026-10-14T09:00:00Z',
  });

  const laterAccepted = await createSubmission(db, {
    authorId: author,
    wardId: wardA,
    reference: 'ODP-004530',
    status: 'decided',
    submittedAt: '2026-10-05T10:00:00Z',
  });
  const firstDecline = await createDecision(db, {
    id: 'dec_0501',
    submissionId: laterAccepted,
    signatoryId: staff,
    version: 1,
    type: 'decline',
    publishedAt: '2026-10-10T09:00:00Z',
  });
  await createDecision(db, {
    id: 'dec_0502',
    submissionId: laterAccepted,
    signatoryId: staff,
    version: 2,
    type: 'commit',
    publishedAt: '2026-10-20T09:00:00Z',
    supersedesDecisionId: firstDecline,
  });

  const unanswered = await createSubmission(db, {
    authorId: author,
    wardId: wardA,
    reference: 'ODP-004512',
    status: 'awaiting_decision',
    submittedAt: '2026-10-30T10:00:00Z',
  });

  const withheld = await createSubmission(db, {
    authorId: author,
    wardId: wardA,
    reference: 'ODP-004520',
    status: 'withheld',
    submittedAt: '2026-10-20T10:00:00Z',
  });
  await db.insert(legalReview).values({
    id: 'lrv_0001',
    submissionId: withheld,
    requestedById: staff,
    reason: 'A named allegation needs a legal read before it can publish.',
    status: 'withheld',
    reviewerId: staff,
    outcomeReason: 'Retained until the review closes.',
    publicNote: 'Withheld while a legal review of a named allegation is completed.',
    requestedAt: '2026-10-21T10:00:00Z',
    decidedAt: '2026-10-22T10:00:00Z',
  });

  const withheldDeclined = await createSubmission(db, {
    authorId: author,
    wardId: wardA,
    reference: 'ODP-004521',
    status: 'withheld',
    submittedAt: '2026-10-21T10:00:00Z',
  });
  await createDecision(db, {
    submissionId: withheldDeclined,
    signatoryId: staff,
    type: 'decline',
    publishedAt: '2026-10-22T09:00:00Z',
  });

  const withdrawnDeclined = await createSubmission(db, {
    authorId: author,
    wardId: wardB,
    reference: 'ODP-004540',
    status: 'withdrawn',
    submittedAt: '2026-10-01T10:00:00Z',
    withdrawnAt: '2026-10-25T10:00:00Z',
  });
  await createDecision(db, {
    submissionId: withdrawnDeclined,
    signatoryId: staff,
    type: 'decline',
    publishedAt: '2026-10-05T09:00:00Z',
  });

  const withdrawnOverdue = await createSubmission(db, {
    authorId: author,
    wardId: wardB,
    reference: 'ODP-004570',
    status: 'withdrawn',
    submittedAt: '2026-09-01T10:00:00Z',
    withdrawnAt: '2026-09-10T10:00:00Z',
  });

  const outOfArea = await createSubmission(db, {
    authorId: author,
    wardId: wardB,
    reference: 'ODP-004550',
    status: 'decided',
    submittedAt: '2026-10-10T10:00:00Z',
  });
  await db
    .update(submission)
    .set({ locationScope: 'out_of_state' })
    .where(eq(submission.id, outOfArea));
  await createDecision(db, {
    submissionId: outOfArea,
    signatoryId: staff,
    type: 'decline',
    publishedAt: '2026-10-12T09:00:00Z',
  });

  const referred = await createSubmission(db, {
    authorId: author,
    wardId: wardB,
    reference: 'ODP-004580',
    status: 'decided',
    submittedAt: '2026-10-15T10:00:00Z',
  });
  await createDecision(db, {
    submissionId: referred,
    signatoryId: staff,
    type: 'refer',
    authority: 'Ibadan North Local Government',
    publishedAt: '2026-10-18T09:00:00Z',
  });

  // Commitments are created from separate committed cases, so the register fixture does not change
  // the ledger's counts.
  const commitmentCases: readonly {
    reference: string;
    wardId: string;
    pillar: 'infrastructure' | 'health';
    status: 'committed' | 'slipped' | 'delivered' | 'dropped';
    updatedAt: string;
  }[] = [
    {
      reference: 'ODP-004601',
      wardId: wardA,
      pillar: 'infrastructure',
      status: 'committed',
      updatedAt: '2026-11-01T10:00:00Z',
    },
    {
      reference: 'ODP-004602',
      wardId: wardA,
      pillar: 'infrastructure',
      status: 'slipped',
      updatedAt: '2026-11-02T10:00:00Z',
    },
    {
      reference: 'ODP-004603',
      wardId: wardB,
      pillar: 'health',
      status: 'delivered',
      updatedAt: '2026-11-03T10:00:00Z',
    },
    {
      reference: 'ODP-004604',
      wardId: wardB,
      pillar: 'health',
      status: 'dropped',
      updatedAt: '2026-11-04T10:00:00Z',
    },
  ];
  let index = 0;
  for (const item of commitmentCases) {
    index += 1;
    const caseId = await createSubmission(db, {
      authorId: author,
      wardId: item.wardId,
      reference: item.reference,
      status: 'decided',
      submittedAt: '2026-09-15T10:00:00Z',
    });
    const decisionId = await createDecision(db, {
      id: `dec_060${index}`,
      submissionId: caseId,
      signatoryId: staff,
      type: 'commit',
      publishedAt: '2026-09-20T10:00:00Z',
    });
    await db.insert(commitment).values({
      id: `com_000${index}`,
      decisionId,
      submissionId: caseId,
      wardId: item.wardId,
      owner: 'Director, Water Resources',
      costBand: '5m_to_20m',
      targetDate: '2027-03-31',
      status: item.status,
      statusReason:
        item.status === 'slipped' || item.status === 'dropped' ? 'Budget line moved.' : null,
      withdrawnByAuthor: false,
      pillar: item.pillar,
      updatedAt: item.updatedAt,
    });
  }

  return {
    database,
    wardA,
    wardB,
    declined,
    laterAccepted,
    unanswered,
    withheld,
    withdrawnDeclined,
    withdrawnOverdue,
    outOfArea,
    referred,
  };
}

/** Adds one projection row, as a publication's transaction would. */
async function index(
  db: TestDatabaseClient,
  input: {
    submissionId: string;
    reference: string;
    wardId: string;
    pillar: 'infrastructure' | 'health';
    body: string;
    status?: 'awaiting_decision' | 'decided';
  },
): Promise<void> {
  await db.insert(searchDocument).values({
    submissionId: input.submissionId,
    reference: input.reference,
    wardId: input.wardId,
    pillar: input.pillar,
    status: input.status ?? 'decided',
    body: input.body,
    locationText: 'Agbowo market, Ibadan North',
    refreshedAt: T0,
  });
}

describe('reporting repository — commitment register', () => {
  it('keeps the totals whole while a filter narrows the rows and the count', async () => {
    const { database, wardA, wardB } = await fixture();
    try {
      const repository = createReportingRepository(database.db);

      const all = await repository.readCommitmentRegister({ limit: 20, at: AT });
      expect(all.totals).toEqual({ committed: 1, delivered: 1, slipped: 1, dropped: 1 });
      expect(all.resultCount).toBe(4);
      expect(all.commitments).toHaveLength(4);
      expect(all.commitments[0]).toMatchObject({
        id: 'com_0004',
        reference: 'ODP-004604',
        status: 'dropped',
        ward: { id: wardB, name: 'Ward V, Bodija' },
      });

      const ward = await repository.readCommitmentRegister({ wardId: wardA, limit: 20, at: AT });
      expect(ward.totals).toEqual(all.totals);
      expect(ward.resultCount).toBe(2);
      expect(ward.commitments.map((row) => row.id)).toEqual(['com_0002', 'com_0001']);

      const filtered = await repository.readCommitmentRegister({
        status: 'slipped',
        pillar: 'infrastructure',
        limit: 20,
        at: AT,
      });
      expect(filtered.resultCount).toBe(1);
      expect(filtered.commitments[0]).toMatchObject({ id: 'com_0002', status: 'slipped' });
    } finally {
      await database.dispose();
    }
  });

  it('filters by local government area and pages by the same order', async () => {
    const { database } = await fixture();
    try {
      const repository = createReportingRepository(database.db);

      const lga = await repository.readCommitmentRegister({
        localGovernmentArea: 'Ibadan South-West',
        limit: 20,
        at: AT,
      });
      expect(lga.resultCount).toBe(2);

      const first = await repository.readCommitmentRegister({ limit: 2, at: AT });
      expect(first.commitments.map((row) => row.id)).toEqual(['com_0004', 'com_0003']);
      expect(first.hasMore).toBe(true);
      expect(first.nextCursor).not.toBeNull();

      const second = await repository.readCommitmentRegister({
        limit: 2,
        ...(first.nextCursor === null ? {} : { cursor: first.nextCursor }),
        at: AT,
      });
      expect(second.commitments.map((row) => row.id)).toEqual(['com_0002', 'com_0001']);
      expect(second.hasMore).toBe(false);
    } finally {
      await database.dispose();
    }
  });
});

describe('reporting repository — public ledger', () => {
  it('counts declined, unanswered and withheld in-state entries and excludes out-of-area', async () => {
    const { database } = await fixture();
    try {
      const repository = createReportingRepository(database.db);
      const ledger = await repository.readPublicLedger({ limit: 20, at: AT });

      // Declined: the declined case, the later-accepted case, the withdrawn-after-decline case.
      // Unanswered: the overdue awaiting case and the overdue withdrawn case.
      // Withheld: the legal-hold case and the withheld case that a decline had already answered.
      // The out-of-area decline and the referral are absent.
      expect(ledger.totals).toEqual({ declined: 3, unanswered: 2, withheld: 2 });
      expect(ledger.entries).toHaveLength(7);
      expect(ledger.entries.every((row) => row.reference !== 'ODP-004550')).toBe(true);
      expect(ledger.entries.every((row) => row.reference !== 'ODP-004580')).toBe(true);

      const withheld = ledger.entries.find((row) => row.reference === 'ODP-004520');
      expect(withheld).toMatchObject({
        status: 'withheld',
        legalNote: 'Withheld while a legal review of a named allegation is completed.',
      });

      const accepted = ledger.entries.find((row) => row.reference === 'ODP-004530');
      expect(accepted).toMatchObject({
        hasDeclineDecision: true,
        liveDecision: { type: 'commit', signatoryDisplayName: 'A. Balogun' },
      });

      // A refusal published before a legal hold stays readable on its ledger row: the row is counted
      // as withheld, but its decision block still names the answer the campaign gave.
      const withheldDeclined = ledger.entries.find((row) => row.reference === 'ODP-004521');
      expect(withheldDeclined).toMatchObject({
        status: 'withheld',
        hasDeclineDecision: true,
        liveDecision: { type: 'decline' },
      });
    } finally {
      await database.dispose();
    }
  });

  it('publishes the declaration note while withheld, and withholds it once cleared or withdrawn', async () => {
    const database = await createTestDatabase();
    try {
      const db = database.db;
      const wardId = await createWard(db, {});
      const author = await createMember(db, { wardId });
      const staff = await createStaffUser(db, { fullName: 'A. Balogun' });

      // Withheld on declaration: the case is still open, but the note is the public reason the
      // ledger owes the reader (`FEAT-014`, `screens/09-public-ledger.md`).
      const declared = await createSubmission(db, {
        authorId: author,
        wardId,
        reference: 'ODP-004590',
        status: 'withheld',
        submittedAt: '2026-11-20T10:00:00Z',
      });
      const declarationNote = 'This submission is held for legal review before it is published.';
      await db.insert(legalReview).values({
        id: testId('lrv'),
        submissionId: declared,
        commentId: null,
        requestedById: author,
        reason: 'AUTHOR_DECLARED_NAMED_ENTITY',
        status: 'open',
        reviewerId: null,
        outcomeReason: null,
        publicNote: declarationNote,
        requestedAt: '2026-11-20T10:00:00Z',
        decidedAt: null,
      });

      // Later cleared: the item is published, so its overdue ledger row no longer carries a hold note.
      const cleared = await createSubmission(db, {
        authorId: author,
        wardId,
        reference: 'ODP-004591',
        status: 'awaiting_decision',
        submittedAt: '2026-10-30T10:00:00Z',
      });
      await db.insert(legalReview).values({
        id: testId('lrv'),
        submissionId: cleared,
        commentId: null,
        requestedById: staff,
        reason: 'A named allegation needed a legal read before it could publish.',
        status: 'cleared',
        reviewerId: staff,
        outcomeReason: 'The evidence was supplied.',
        publicNote: 'Reviewed and cleared for publication.',
        requestedAt: '2026-10-31T10:00:00Z',
        decidedAt: '2026-11-01T10:00:00Z',
      });

      // Withdrawn after a declaration hold: the row stays in the ledger marked withdrawn, and the
      // note that explained the hold is no longer the row's public reason.
      const withdrawn = await createSubmission(db, {
        authorId: author,
        wardId,
        reference: 'ODP-004592',
        status: 'withdrawn',
        submittedAt: '2026-10-28T10:00:00Z',
        withdrawnAt: '2026-11-02T10:00:00Z',
      });
      await db.insert(legalReview).values({
        id: testId('lrv'),
        submissionId: withdrawn,
        commentId: null,
        requestedById: author,
        reason: 'AUTHOR_DECLARED_NAMED_ENTITY',
        status: 'open',
        reviewerId: null,
        outcomeReason: null,
        publicNote: declarationNote,
        requestedAt: '2026-10-28T10:00:00Z',
        decidedAt: null,
      });

      const repository = createReportingRepository(db);
      const ledger = await repository.readPublicLedger({ limit: 20, at: AT });

      expect(ledger.entries.find((row) => row.reference === 'ODP-004590')).toMatchObject({
        status: 'withheld',
        legalNote: declarationNote,
      });
      expect(ledger.entries.find((row) => row.reference === 'ODP-004591')).toMatchObject({
        status: 'awaiting_decision',
        legalNote: null,
      });
      expect(ledger.entries.find((row) => row.reference === 'ODP-004592')).toMatchObject({
        status: 'withdrawn',
        legalNote: null,
      });
    } finally {
      await database.dispose();
    }
  });

  it('pages the whole ledger newest first', async () => {
    const { database } = await fixture();
    try {
      const repository = createReportingRepository(database.db);

      const first = await repository.readPublicLedger({ limit: 2, at: AT });
      expect(first.entries).toHaveLength(2);
      expect(first.hasMore).toBe(true);
      const second = await repository.readPublicLedger({
        limit: 10,
        ...(first.nextCursor === null ? {} : { cursor: first.nextCursor }),
        at: AT,
      });
      expect(second.entries).toHaveLength(5);
    } finally {
      await database.dispose();
    }
  });
});

describe('reporting repository — public ledger composed with the rule', () => {
  it('labels a withheld, withdrawn, later-accepted and unanswered row', async () => {
    const { database } = await fixture();
    try {
      const repository = createReportingRepository(database.db);
      const result = await readPublicLedger(
        { kind: 'public' },
        {
          registers: repository,
          ledger: repository,
          search: repository,
          wards: repository,
          clock: { now: () => new Date(AT) },
        },
        {},
      );

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const labels = new Map(result.entries.map((row) => [row.reference, row.outcomeLabel]));
      expect(labels.get('ODP-004401')).toBe('declined');
      expect(labels.get('ODP-004530')).toBe('later_accepted');
      expect(labels.get('ODP-004512')).toBe('unanswered');
      expect(labels.get('ODP-004520')).toBe('withheld');
      expect(labels.get('ODP-004521')).toBe('withheld');
      expect(labels.get('ODP-004540')).toBe('withdrawn');
      expect(labels.get('ODP-004570')).toBe('withdrawn');
      expect(result.totals.period).toBe('all');
    } finally {
      await database.dispose();
    }
  });
});

describe('reporting repository — search', () => {
  it('reads the projection only, filters, and pages by rank', async () => {
    const { database, wardA, wardB, declined, laterAccepted, unanswered } = await fixture();
    try {
      const repository = createReportingRepository(database.db);
      await index(database.db, {
        submissionId: declined,
        reference: 'ODP-004401',
        wardId: wardA,
        pillar: 'infrastructure',
        body: 'Borehole at Agbowo market has been dry since March. Residents walk to Bodija.',
      });
      await index(database.db, {
        submissionId: laterAccepted,
        reference: 'ODP-004530',
        wardId: wardA,
        pillar: 'health',
        body: 'A borehole for the health centre at Agbowo was promised last year.',
      });
      // A submission whose body matches but which has no projection row: search must not read the
      // record itself (`C-038` returns no draft, held text or withdrawn body).
      await database.db
        .update(submission)
        .set({ body: 'Borehole borehole borehole in a draft that must not surface.' })
        .where(eq(submission.id, unanswered));

      const all = await repository.search({ q: 'borehole', limit: 20 });
      expect(all.resultCount).toBe(2);
      expect(all.results.map((row) => row.reference).sort()).toEqual(['ODP-004401', 'ODP-004530']);
      expect(all.results.every((row) => row.reference !== 'ODP-004512')).toBe(true);
      expect(all.results[0]?.rank).toBeGreaterThan(0);
      expect(all.results[0]?.snippet).toContain('Borehole');
      expect(all.results[0]?.snippet).not.toContain('<b>');

      const health = await repository.search({ q: 'borehole', pillar: 'health', limit: 20 });
      expect(health.results.map((row) => row.reference)).toEqual(['ODP-004530']);

      const otherWard = await repository.search({ q: 'borehole', wardId: wardB, limit: 20 });
      expect(otherWard.resultCount).toBe(0);

      const first = await repository.search({ q: 'borehole', limit: 1 });
      expect(first.results).toHaveLength(1);
      expect(first.hasMore).toBe(true);
      const second = await repository.search({
        q: 'borehole',
        limit: 1,
        ...(first.nextCursor === null ? {} : { cursor: first.nextCursor }),
      });
      expect(second.results).toHaveLength(1);
      expect(second.results[0]?.reference).not.toBe(first.results[0]?.reference);
    } finally {
      await database.dispose();
    }
  });

  it('answers no result for a term the projection does not hold', async () => {
    const { database } = await fixture();
    try {
      const repository = createReportingRepository(database.db);
      const none = await repository.search({ q: 'quasar', limit: 20 });
      expect(none).toEqual({ results: [], resultCount: 0, nextCursor: null, hasMore: false });
    } finally {
      await database.dispose();
    }
  });
});

describe('reporting repository — search snippet', () => {
  /** Indexes one published body and returns the snippet search answers for `borehole`. */
  async function snippetFor(body: string): Promise<string> {
    const { database, wardA, declined } = await fixture();
    try {
      const repository = createReportingRepository(database.db);
      await index(database.db, {
        submissionId: declined,
        reference: 'ODP-004401',
        wardId: wardA,
        pillar: 'infrastructure',
        body,
      });
      const { results } = await repository.search({ q: 'borehole', limit: 20 });
      return results[0]?.snippet ?? '';
    } finally {
      await database.dispose();
    }
  }

  it('renders a mid-sentence match from leading context with no delimiter', async () => {
    const snippet = await snippetFor(
      'Residents of Agbowo have complained for months about the water point. ' +
        'The borehole at Agbowo market has been dry since March. ' +
        'Families now walk to Bodija every morning before school. ' +
        'The ward has asked the council to repair it twice and the answer has been silence.',
    );

    // The window opens before the match, so the snippet reads as text rather than starting where the
    // query landed. The body carries no comma, so a comma could only be a `ts_headline` marker.
    expect(snippet.indexOf('borehole')).toBeGreaterThan(0);
    expect(snippet).not.toContain(',');
    expect(snippet).not.toMatch(/^[.,;:!?…]/);
    expect(snippet).toMatch(/^[A-Za-z0-9]/);
    expect(snippet).toMatch(/[A-Za-z0-9.]$/);
  });

  it('renders a leading match from the first word', async () => {
    const snippet = await snippetFor(
      'Borehole at Agbowo market has been dry since March and residents now walk to Bodija for ' +
        'water every morning before school starts. The ward has asked the council to repair it ' +
        'twice and the answer has been silence while the queue at the next water point grows.',
    );

    expect(snippet.startsWith('Borehole at Agbowo market')).toBe(true);
    expect(snippet).not.toContain(',');
    expect(snippet).toMatch(/[A-Za-z0-9.]$/);
  });

  it('renders a short body whole, punctuation included', async () => {
    expect(await snippetFor('The borehole is dry.')).toBe('The borehole is dry.');
  });
});

describe('reporting repository — ward existence', () => {
  it('resolves only a ward the record holds', async () => {
    const { database, wardA } = await fixture();
    try {
      const repository = createReportingRepository(database.db);
      expect(await repository.exists(wardA)).toBe(true);
      expect(await repository.exists(testId('wrd'))).toBe(false);
    } finally {
      await database.dispose();
    }
  });
});
