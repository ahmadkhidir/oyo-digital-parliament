/**
 * In-memory ports for the commitment tests. Test-only: nothing here is exported from the module barrel.
 *
 * The fakes keep the adapter's rules: one commitment per submission, a status change that only applies
 * to the status the caller saw, and a register that never loses a row.
 */
import type { AuditEventRecord } from '../audit/entities.ts';
import type { CacheInvalidation } from '../ports/cache.ts';
import type {
  Commitment,
  CommitmentCase,
  CommitmentDecision,
  CommitmentStatusChange,
} from './entities.ts';
import type { CommitmentAnalyticsEvent, CommitmentPorts } from './ports.ts';

/** The fixed instant every fake answers with (`C-001` form). */
export const FAKE_COMMITMENT_NOW = '2026-12-19T10:00:00Z';

/** What a test passes in. */
export interface CommitmentHarnessOptions {
  readonly commitments?: readonly Commitment[];
  readonly cases?: readonly CommitmentCase[];
  readonly decisions?: readonly CommitmentDecision[];
  readonly auditUnavailable?: boolean;
  readonly analyticsUnavailable?: boolean;
  readonly storeUnavailable?: boolean;
  readonly cacheUnavailable?: boolean;
  readonly now?: string;
}

/** The live state a test may inspect after a use case runs. */
export interface CommitmentHarness {
  readonly ports: CommitmentPorts;
  readonly commitments: Commitment[];
  readonly statusChanges: CommitmentStatusChange[];
  readonly audit: AuditEventRecord[];
  readonly analytics: CommitmentAnalyticsEvent[];
  readonly invalidations: CacheInvalidation[];
  readonly idempotency: Map<string, { fingerprint: string; result: unknown }>;
}

/** A commitment with every schema field, for tests that vary one. */
export function fakeCommitment(
  overrides: Partial<Commitment> & Pick<Commitment, 'id' | 'decisionId' | 'submissionId'>,
): Commitment {
  return {
    wardId: 'wrd_0001',
    owner: 'Director, Water Resources, Ibadan North',
    costBand: '5m_to_20m',
    targetDate: '2027-03-31',
    status: 'committed',
    withdrawnByAuthor: false,
    pillar: 'infrastructure',
    updatedAt: FAKE_COMMITMENT_NOW,
    ...overrides,
  };
}

/** Builds the port bundle and the state a test can assert against. */
export function createCommitmentHarness(options: CommitmentHarnessOptions = {}): CommitmentHarness {
  const commitments = (options.commitments ?? []).map((row) => ({ ...row }));
  const cases = (options.cases ?? []).map((row) => ({ ...row }));
  const decisions = (options.decisions ?? []).map((row) => ({ ...row }));
  const statusChanges: CommitmentStatusChange[] = [];
  const audit: AuditEventRecord[] = [];
  const analytics: CommitmentAnalyticsEvent[] = [];
  const invalidations: CacheInvalidation[] = [];
  const idempotency = new Map<string, { fingerprint: string; result: unknown }>();
  const now = options.now ?? FAKE_COMMITMENT_NOW;
  let identifierCounter = 0;
  let sequence = 0;

  const guardStore = (): void => {
    if (options.storeUnavailable === true) throw new Error('the store is unavailable');
  };

  const ports: CommitmentPorts = {
    commitments: {
      async findById(commitmentId) {
        return commitments.find((row) => row.id === commitmentId) ?? null;
      },
      async findBySubmission(submissionId) {
        return commitments.find((row) => row.submissionId === submissionId) ?? null;
      },
      async create(record) {
        guardStore();
        if (
          commitments.some(
            (row) =>
              row.decisionId === record.decisionId || row.submissionId === record.submissionId,
          )
        ) {
          return null;
        }
        commitments.push({ ...record });
        return { ...record };
      },
      async changeStatus(input) {
        guardStore();
        const index = commitments.findIndex((row) => row.id === input.commitmentId);
        const current = commitments[index];
        if (current === undefined) return { kind: 'missing' };
        if (current.status !== input.fromStatus) return { kind: 'moved', commitment: current };
        const updated: Commitment = {
          ...current,
          status: input.toStatus,
          ...(input.reason === '' ? {} : { statusReason: input.reason }),
          updatedAt: input.changedAt,
        };
        commitments[index] = updated;
        const statusChange: CommitmentStatusChange = {
          id: input.changeId,
          commitmentId: input.commitmentId,
          fromStatus: input.fromStatus,
          toStatus: input.toStatus,
          reason: input.reason,
          changedById: input.changedById,
          changedAt: input.changedAt,
        };
        statusChanges.push(statusChange);
        return { kind: 'changed', commitment: { ...updated }, statusChange };
      },
    },

    decisions: {
      async findLive(submissionId) {
        return decisions.find((row) => row.submissionId === submissionId) ?? null;
      },
    },

    cases: {
      async findCaseById(submissionId) {
        return cases.find((row) => row.submissionId === submissionId) ?? null;
      },
    },

    idempotency: {
      async read(key) {
        return idempotency.get(key) ?? null;
      },
      async record(key, answer) {
        idempotency.set(key, { ...answer });
      },
    },

    cache: {
      async invalidate(invalidation) {
        if (options.cacheUnavailable === true) throw new Error('the cache is unavailable');
        invalidations.push(invalidation);
        return { generation: invalidations.length };
      },
    },

    audit: {
      async append(event) {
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
      now: () => new Date(Date.parse(now)),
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
    commitments,
    statusChanges,
    audit,
    analytics,
    invalidations,
    idempotency,
  };
}
