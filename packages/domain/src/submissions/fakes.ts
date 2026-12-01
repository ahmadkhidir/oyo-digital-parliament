/**
 * In-memory ports for the submission tests. Test-only: nothing here is exported from the module barrel.
 *
 * The fakes keep the same rules the adapters must keep - a reference allocated once, a draft that
 * expires, a projection that gains and loses a row - so a use-case test exercises the rule it names
 * without a database. `packages/db` proves the SQL side separately.
 */
import type { AuditEventRecord } from '../audit/entities.ts';
import type { CacheFamily, CacheInvalidation, CacheInvalidationPort } from '../ports/cache.ts';
import type {
  Submission,
  SubmissionDraft,
  SubmissionLegalHold,
  SubmissionRecordData,
  SubmissionWardStatus,
  WithdrawnCommitmentMarker,
} from './entities.ts';
import type { SubmissionAnalyticsEvent, SubmissionPorts } from './ports.ts';

/** The fixed instant every fake answers with (`C-001` form). */
export const FAKE_NOW = '2026-11-18T09:00:00Z';

/** One member row as the submission fakes hold it. */
export interface FakeSubmissionMember {
  readonly id: string;
  wardId?: string;
  wardStatus: SubmissionWardStatus;
  displayName?: string;
  locale?: 'en-NG' | 'yo-NG';
  deleted?: boolean;
}

/** What a test passes in. */
export interface SubmissionHarnessOptions {
  readonly members?: readonly FakeSubmissionMember[];
  readonly drafts?: readonly SubmissionDraft[];
  readonly submissions?: readonly Submission[];
  /** Record projections keyed by public reference, for the `C-023` read. */
  readonly records?: Readonly<Record<string, SubmissionRecordData>>;
  /** Backing row counts keyed by submission identifier. */
  readonly backings?: Readonly<Record<string, number>>;
  readonly legalHolds?: Readonly<Record<string, SubmissionLegalHold>>;
  readonly commitments?: Readonly<Record<string, WithdrawnCommitmentMarker>>;
  /** Makes the audit append throw, for the failed-append rule (`C-090`, `NFR-028`). */
  readonly auditUnavailable?: boolean;
  /** Makes the analytics emit throw, which must not fail the write (`C-089`). */
  readonly analyticsUnavailable?: boolean;
  /** Makes the submission store refuse, for the `WRITE_QUEUED` path (`C-001`, `C-014`). */
  readonly storeUnavailable?: boolean;
  /** Makes the durable queue refuse, for the `SERVICE_DEGRADED` path. */
  readonly queueUnavailable?: boolean;
  /** Refuses the member or the ward limiter, for `C-014`'s `RATE_LIMITED` paths. */
  readonly rateLimited?: 'member' | 'ward';
  /** Makes the limiter throw, for the `RATE_LIMIT_UNAVAILABLE` path. */
  readonly rateLimitUnavailable?: boolean;
  /** Makes the read cache throw, for the `C-075` rule that a refusal never fails the write. */
  readonly cacheUnavailable?: boolean;
  /**
   * The invalidator a next-read test shares with its cache, so a read that follows the write can
   * prove the superseded copy is unreachable (`C-075`). Absent, the harness keeps its own counter.
   */
  readonly cache?: CacheInvalidationPort;
}

/** The live state a test may inspect after a use case runs. */
export interface SubmissionHarness {
  readonly ports: SubmissionPorts;
  readonly audit: AuditEventRecord[];
  readonly analytics: SubmissionAnalyticsEvent[];
  readonly drafts: SubmissionDraft[];
  readonly submissions: Submission[];
  readonly indexed: string[];
  readonly removedFromIndex: string[];
  readonly legalReviews: { submissionId: string; reviewId: string; publicNote: string }[];
  readonly commitments: Map<string, WithdrawnCommitmentMarker>;
  readonly invalidations: CacheInvalidation[];
  readonly queued: { kind: string; idempotencyKey: string }[];
  readonly idempotency: Map<string, { fingerprint: string; result: unknown }>;
}

/** A submission draft with every schema field, for tests that only vary one. */
export function fakeDraft(
  overrides: Partial<SubmissionDraft> & Pick<SubmissionDraft, 'id' | 'authorId'>,
): SubmissionDraft {
  return {
    wardStatus: 'resolved',
    status: 'draft',
    createdAt: FAKE_NOW,
    updatedAt: FAKE_NOW,
    expiresAt: '2026-12-18T09:00:00Z',
    ...overrides,
  };
}

/** A submission with every schema field, for tests that only vary one. */
export function fakeSubmission(
  overrides: Partial<Submission> & Pick<Submission, 'id' | 'reference' | 'authorId'>,
): Submission {
  return {
    wardStatus: 'resolved',
    type: 'issue',
    body: 'The borehole at Agbowo market has been dry since March and the queue at the next one is long.',
    pillar: 'infrastructure',
    locationText: 'Agbowo market, Ibadan North',
    locationScope: 'in_state',
    status: 'awaiting_decision',
    containsNamedEntity: false,
    source: 'web',
    submittedAt: FAKE_NOW,
    ...overrides,
  };
}

/** Builds the port bundle and the state a test can assert against. */
export function createSubmissionHarness(options: SubmissionHarnessOptions = {}): SubmissionHarness {
  const members = (options.members ?? []).map((member) => ({ ...member }));
  const drafts = (options.drafts ?? []).map((draft) => ({ ...draft }));
  const submissions = (options.submissions ?? []).map((row) => ({ ...row }));
  const records: Record<string, SubmissionRecordData> = { ...(options.records ?? {}) };
  const backings = new Map(Object.entries(options.backings ?? {}));
  const legalHolds = new Map(Object.entries(options.legalHolds ?? {}));
  const commitments = new Map(Object.entries(options.commitments ?? {}));
  const audit: AuditEventRecord[] = [];
  const analytics: SubmissionAnalyticsEvent[] = [];
  const indexed: string[] = [];
  const removedFromIndex: string[] = [];
  const legalReviews: { submissionId: string; reviewId: string; publicNote: string }[] = [];
  const invalidations: CacheInvalidation[] = [];
  const queued: { kind: string; idempotencyKey: string }[] = [];
  const idempotency = new Map<string, { fingerprint: string; result: unknown }>();
  let identifierCounter = 0;
  let sequence = 0;
  let referenceCounter = 4_800;

  const guardStore = (): void => {
    if (options.storeUnavailable === true) throw new Error('the primary store is unavailable');
  };

  const ports: SubmissionPorts = {
    members: {
      async get(memberId) {
        const member = members.find((candidate) => candidate.id === memberId);
        if (member === undefined) return null;
        return {
          id: member.id,
          ...(member.wardId === undefined ? {} : { wardId: member.wardId }),
          wardStatus: member.wardStatus,
          displayName: member.displayName ?? `Resident ${member.id}`,
          locale: member.locale ?? 'en-NG',
          deleted: member.deleted ?? false,
        };
      },
    },

    drafts: {
      async findById(draftId) {
        return drafts.find((draft) => draft.id === draftId) ?? null;
      },
      async create(draft) {
        guardStore();
        drafts.push({ ...draft });
      },
      async update(draft) {
        guardStore();
        const index = drafts.findIndex((row) => row.id === draft.id);
        if (index === -1) throw new Error('no such draft');
        drafts[index] = { ...draft };
      },
      async discard(draftId) {
        guardStore();
        const index = drafts.findIndex((draft) => draft.id === draftId);
        if (index === -1) return false;
        drafts.splice(index, 1);
        return true;
      },
    },

    submissions: {
      async create(input) {
        guardStore();
        referenceCounter += 1;
        const created: Submission = {
          ...input,
          reference: `ODP-${String(referenceCounter).padStart(6, '0')}`,
        };
        submissions.push(created);
        return created;
      },
      async findByReference(reference) {
        return submissions.find((row) => row.reference === reference) ?? null;
      },
      async markWithdrawn(input) {
        guardStore();
        const index = submissions.findIndex((row) => row.id === input.submissionId);
        const row = submissions[index];
        if (row === undefined || row.status === 'withdrawn') return false;
        submissions[index] = { ...row, status: 'withdrawn', withdrawnAt: input.withdrawnAt };
        return true;
      },
      async countBackings(submissionId) {
        return backings.get(submissionId) ?? 0;
      },
      async listForSimilarity(input) {
        return submissions
          .filter(
            (row) =>
              row.wardId === input.wardId &&
              row.authorId !== input.excludeAuthorId &&
              (row.status === 'awaiting_decision' || row.status === 'decided'),
          )
          .slice(0, input.limit);
      },
      async listByWard(input) {
        const visible = submissions
          .filter(
            (row) =>
              row.wardId === input.wardId &&
              (row.status === 'awaiting_decision' || row.status === 'decided'),
          )
          .sort((left, right) => {
            const byDate = right.submittedAt.localeCompare(left.submittedAt);
            return byDate !== 0 ? byDate : left.id.localeCompare(right.id);
          });
        const offset = parseCursor(input.cursor);
        const page = visible.slice(offset, offset + input.limit);
        const nextOffset = offset + page.length;
        return {
          submissions: page,
          nextCursor:
            nextOffset < visible.length ? `cur_${String(nextOffset).padStart(4, '0')}` : null,
        };
      },
    },

    records: {
      async read(query) {
        const existing = records[query.reference];
        if (existing !== undefined) return existing;
        const row = submissions.find((candidate) => candidate.reference === query.reference);
        if (row === undefined) return null;
        return synthesiseRecord(row, backings.get(row.id) ?? 0);
      },
    },

    search: {
      async indexPublished(submission) {
        indexed.push(submission.id);
      },
      async remove(submissionId) {
        removedFromIndex.push(submissionId);
      },
    },

    legalHolds: {
      async findOpenForSubmission(submissionId) {
        return legalHolds.get(submissionId) ?? null;
      },
      async openForDeclaration(input) {
        const reviewId = input.reviewId;
        legalReviews.push({
          submissionId: input.submissionId,
          reviewId,
          publicNote: input.publicNote,
        });
        legalHolds.set(input.submissionId, {
          reviewId,
          reviewAt: addThirtyDays(input.requestedAt),
        });
        return reviewId;
      },
    },

    commitments: {
      async markWithdrawnByAuthor(input) {
        const existing = commitments.get(input.submissionId);
        if (existing === undefined) return null;
        const marker: WithdrawnCommitmentMarker = {
          id: existing.id,
          withdrawnByAuthor: true,
          authorWithdrawnAt: input.withdrawnAt,
        };
        commitments.set(input.submissionId, marker);
        return marker;
      },
    },

    idempotency: {
      async read(key) {
        return idempotency.get(key) ?? null;
      },
      async record(key, answer, at) {
        void at;
        idempotency.set(key, { ...answer });
      },
    },

    rateLimits: {
      async consume(input) {
        if (options.rateLimitUnavailable === true) throw new Error('the limiter is unavailable');
        if (options.rateLimited === input.subject.kind) {
          return { allowed: false, retryAfterSeconds: 3600 };
        }
        return { allowed: true, retryAfterSeconds: 0 };
      },
    },

    queuedWrites: {
      async enqueue(input) {
        if (options.queueUnavailable === true) throw new Error('the queue is unavailable');
        queued.push({ kind: input.kind, idempotencyKey: input.idempotencyKey });
        return {
          queuedWriteId: `qwr_${String(queued.length).padStart(4, '0')}`,
          acceptedAt: input.at,
          replayBy: addThirtyDays(input.at),
        };
      },
    },

    cache: {
      async invalidate(invalidation) {
        if (options.cacheUnavailable === true) throw new Error('the read cache is unavailable');
        const outcome =
          options.cache === undefined
            ? { generation: invalidations.length + 1 }
            : await options.cache.invalidate(invalidation);
        // Recorded only once the invalidation answered: a refusal cleared nothing (`C-075`).
        invalidations.push(invalidation);
        return outcome;
      },
    },

    audit: {
      async append(event, correlation) {
        void correlation;
        if (options.auditUnavailable === true) throw new Error('the audit log is unavailable');
        sequence += 1;
        audit.push({ ...event });
        return { sequence };
      },
    },

    analytics: {
      async emit(event) {
        if (options.analyticsUnavailable === true) throw new Error('the analytics store is down');
        analytics.push(event);
      },
    },

    clock: {
      now: () => new Date(Date.parse(FAKE_NOW)),
    },

    identifiers: {
      next: (prefix) => {
        identifierCounter += 1;
        return `${prefix}_${identifierCounter.toString(36).toUpperCase().padStart(4, '0')}`;
      },
    },
  };

  return {
    ports,
    audit,
    analytics,
    drafts,
    submissions,
    indexed,
    removedFromIndex,
    legalReviews,
    commitments,
    invalidations,
    queued,
    idempotency,
  };
}

/** A cache a next-read test holds, keyed by the generation its family is at (`C-075`). */
export interface FakeGenerationCache {
  /** The invalidator the submission harness shares, so its writes advance the same generations. */
  readonly invalidator: CacheInvalidationPort;
  /** Reads one copy through its family's current generation; a miss runs `load` and stores it. */
  read<T>(input: {
    readonly family: CacheFamily;
    /** The family's scope; `global`, a ward id or a public reference. */
    readonly scope?: string;
    /** The fixed-vocabulary variant within the scope, as the real key scheme spells one. */
    readonly variant: string;
    readonly load: () => Promise<T>;
  }): Promise<T>;
}

/**
 * A cache that mirrors the deployable's one relevant property: the key embeds the family's
 * generation, so an invalidation makes every older copy unreachable and the next read rebuilds it
 * (`C-075`). It is not a Redis double - the adapter's own suite proves that - only enough of the
 * scheme to prove a write's invalidation reaches the read that follows it.
 *
 * @param seed - Generations a test starts from, keyed `<family>:<scope>`.
 */
export function createFakeGenerationCache(
  seed: Readonly<Record<string, number>> = {},
): FakeGenerationCache {
  const generations = new Map(Object.entries(seed));
  const copies = new Map<string, unknown>();
  const scopeKey = (family: CacheFamily, scope: string): string => `${family}:${scope}`;

  return {
    invalidator: {
      async invalidate(invalidation) {
        const key = scopeKey(invalidation.family, invalidation.scopeId ?? 'global');
        const generation = (generations.get(key) ?? 0) + 1;
        generations.set(key, generation);
        return { generation };
      },
    },
    async read<T>(input: {
      readonly family: CacheFamily;
      readonly scope?: string;
      readonly variant: string;
      readonly load: () => Promise<T>;
    }): Promise<T> {
      const scope = input.scope ?? 'global';
      const generation = generations.get(scopeKey(input.family, scope)) ?? 0;
      const key = `${scopeKey(input.family, scope)}:v${generation}:${input.variant}`;
      if (copies.has(key)) return copies.get(key) as T;
      const value = await input.load();
      copies.set(key, value);
      return value;
    },
  };
}

/** A minimal `C-023` projection for a submission the harness holds. */
function synthesiseRecord(row: Submission, backingCount: number): SubmissionRecordData {
  return {
    submission: {
      id: row.id,
      reference: row.reference,
      authorDisplayName: 'Resident',
      ...(row.wardId === undefined
        ? {}
        : { ward: { id: row.wardId, name: 'Ward', localGovernmentArea: 'Ibadan North' } }),
      type: row.type,
      body: row.body,
      pillar: row.pillar,
      locationText: row.locationText,
      locationScope: row.locationScope,
      ...(row.costBand === undefined ? {} : { costBand: row.costBand }),
      ...(row.responsibleAuthority === undefined
        ? {}
        : { responsibleAuthority: row.responsibleAuthority }),
      status: row.status,
      source: row.source,
      submittedAt: row.submittedAt,
      ...(row.withdrawnAt === undefined ? {} : { withdrawnAt: row.withdrawnAt }),
      backing: {
        backingCount,
        checkedBackingCount: 0,
        countState: 'published',
        wardSpread: [],
      },
    },
    decision: null,
    supersededDecisions: [],
    commitment: null,
    legalNote: row.status === 'withheld' ? 'This submission is held for legal review.' : null,
    discussion: { locked: false, comments: [], nextCursor: null },
  };
}

/** `C-001` cursor decoding for a fake page. */
function parseCursor(cursor: string | undefined): number {
  if (cursor === undefined) return 0;
  const parsed = Number.parseInt(cursor.replace(/^cur_/, ''), 10);
  return Number.isNaN(parsed) || parsed < 0 ? 0 : parsed;
}

function addThirtyDays(instant: string): string {
  return new Date(Date.parse(instant) + 30 * 24 * 60 * 60 * 1000)
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z');
}
