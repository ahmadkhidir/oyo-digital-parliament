/**
 * In-memory ports for the backing tests. Test-only: nothing here is exported from the module barrel.
 *
 * The fakes keep the rules the adapters must keep - one active backing per member per submission, a
 * withdrawn row that stays readable and does not block a later re-backing, a tally over active rows
 * only, and a day window that excludes voided rows - so a use-case test exercises the rule it names
 * without a database. `packages/db` proves the SQL side separately.
 */
import type { AuditEventRecord } from '../../audit/entities.ts';
import type {
  Backing,
  BackingDayActivity,
  BackingMemberView,
  BackingSubmissionView,
  BackingTally,
  NewBacking,
} from './entities.ts';
import type { BackingActivityQuery, BackingAnalyticsEvent, BackingPorts } from './ports.ts';

/** The fixed instant every fake answers with (`C-001` form). */
export const FAKE_NOW = '2026-11-18T09:00:00Z';

/** What a test passes in. */
export interface BackingHarnessOptions {
  readonly members?: readonly BackingMemberView[];
  readonly submissions?: readonly BackingSubmissionView[];
  readonly backings?: readonly Backing[];
  /** Makes the audit append throw, for the failed-append rule (`C-090`, `NFR-028`). */
  readonly auditUnavailable?: boolean;
  /** Makes the analytics emit throw, which must not fail the write (`C-089`). */
  readonly analyticsUnavailable?: boolean;
  /** Makes the backing store refuse, for the `WRITE_QUEUED` path (`C-001`, `C-017`). */
  readonly storeUnavailable?: boolean;
  /** Makes the durable queue refuse, for the `SERVICE_DEGRADED` path. */
  readonly queueUnavailable?: boolean;
  /** Makes the member read throw, for the degraded path. */
  readonly memberUnavailable?: boolean;
  /** Makes the submission read throw, for the degraded path. */
  readonly submissionUnavailable?: boolean;
  /** Refuses the member or the ward limiter, for `C-017`'s `RATE_LIMITED` paths. */
  readonly rateLimited?: 'member' | 'ward';
  /** Makes the limiter throw, for the `RATE_LIMIT_UNAVAILABLE` path. */
  readonly rateLimitUnavailable?: boolean;
}

/** The live state a test may inspect after a use case runs. */
export interface BackingHarness {
  readonly ports: BackingPorts;
  readonly audit: AuditEventRecord[];
  readonly analytics: BackingAnalyticsEvent[];
  readonly backings: Backing[];
  readonly queued: { kind: string; idempotencyKey: string }[];
  readonly idempotency: Map<string, { fingerprint: string; result: unknown }>;
}

/** A member with every schema field a backing needs, for tests that only vary one. */
export function fakeBackingMember(
  overrides: Partial<BackingMemberView> & Pick<BackingMemberView, 'id'>,
): BackingMemberView {
  const merged: BackingMemberView = {
    wardId: 'wrd_AGBOWO',
    wardStatus: 'resolved',
    identityState: 'registered',
    createdAt: FAKE_NOW,
    locale: 'en-NG',
    ...overrides,
  };
  // An unresolved member has no ward; the record keeps the absence rather than a stale reference.
  if (merged.wardStatus === 'unresolved') {
    const { wardId, ...rest } = merged;
    void wardId;
    return rest;
  }
  return merged;
}

/** A submission with every field a backing needs, for tests that only vary one. */
export function fakeBackingSubmission(
  overrides: Partial<BackingSubmissionView> & Pick<BackingSubmissionView, 'id' | 'reference'>,
): BackingSubmissionView {
  return {
    authorId: 'mbr_AUTHOR',
    status: 'awaiting_decision',
    ...overrides,
  };
}

/** A backing row, for tests that only vary one field. */
export function fakeBacking(overrides: Partial<Backing> & Pick<Backing, 'id'>): Backing {
  return {
    submissionId: 'sub_0001',
    memberId: 'mbr_MEMBER1',
    identityStateAtBacking: 'registered',
    wardIdAtBacking: 'wrd_AGBOWO',
    state: 'active',
    createdAt: FAKE_NOW,
    ...overrides,
  };
}

/** Builds the port bundle and the state a test can assert against. */
export function createBackingHarness(options: BackingHarnessOptions = {}): BackingHarness {
  const members = (options.members ?? []).map((member) => ({ ...member }));
  const submissions = (options.submissions ?? []).map((submission) => ({ ...submission }));
  const backings = (options.backings ?? []).map((row) => ({ ...row }));
  const audit: AuditEventRecord[] = [];
  const analytics: BackingAnalyticsEvent[] = [];
  const queued: { kind: string; idempotencyKey: string }[] = [];
  const idempotency = new Map<string, { fingerprint: string; result: unknown }>();
  let identifierCounter = 0;
  let sequence = 0;

  const guardStore = (): void => {
    if (options.storeUnavailable === true) throw new Error('the primary store is unavailable');
  };

  const ports: BackingPorts = {
    members: {
      async get(memberId) {
        if (options.memberUnavailable === true) throw new Error('the member store is unavailable');
        const member = members.find((candidate) => candidate.id === memberId);
        return member === undefined ? null : { ...member };
      },
    },

    submissions: {
      async findByReference(reference) {
        if (options.submissionUnavailable === true) {
          throw new Error('the submission store is unavailable');
        }
        const submission = submissions.find((candidate) => candidate.reference === reference);
        return submission === undefined ? null : { ...submission };
      },
    },

    backings: {
      async create(input: NewBacking) {
        guardStore();
        const active = backings.some(
          (row) =>
            row.submissionId === input.submissionId &&
            row.memberId === input.memberId &&
            row.state === 'active',
        );
        if (active) return null;
        const created: Backing = { ...input, state: 'active' };
        backings.push(created);
        return created;
      },
      async findById(backingId) {
        return backings.find((row) => row.id === backingId) ?? null;
      },
      async findLatestForMember(input) {
        const mine = backings
          .map((row, index) => ({ row, index }))
          .filter(
            (entry) =>
              entry.row.submissionId === input.submissionId &&
              entry.row.memberId === input.memberId,
          );
        const latest = mine[mine.length - 1];
        return latest === undefined ? null : latest.row;
      },
      async markWithdrawn(backingId) {
        guardStore();
        const index = backings.findIndex((row) => row.id === backingId && row.state === 'active');
        const row = backings[index];
        if (row === undefined) return null;
        const withdrawn: Backing = { ...row, state: 'withdrawn' };
        backings[index] = withdrawn;
        return withdrawn;
      },
      async markVoided(backingId) {
        guardStore();
        const index = backings.findIndex((row) => row.id === backingId && row.state === 'active');
        const row = backings[index];
        if (row === undefined) return null;
        const voided: Backing = { ...row, state: 'voided' };
        backings[index] = voided;
        return voided;
      },
      async tally(submissionId): Promise<BackingTally> {
        const active = backings.filter(
          (row) => row.submissionId === submissionId && row.state === 'active',
        );
        const byWard = new Map<string, number>();
        for (const row of active) {
          byWard.set(row.wardIdAtBacking, (byWard.get(row.wardIdAtBacking) ?? 0) + 1);
        }
        return {
          backingCount: active.length,
          checkedBackingCount: active.filter((row) => row.identityStateAtBacking === 'checked')
            .length,
          wardSpread: [...byWard.entries()]
            .map(([wardId, count]) => ({ wardId, count }))
            .sort((left, right) =>
              right.count - left.count === 0
                ? left.wardId.localeCompare(right.wardId)
                : right.count - left.count,
            ),
        };
      },
      async readDayActivity(input: BackingActivityQuery): Promise<BackingDayActivity> {
        const windowed = backings.filter(
          (row) =>
            row.submissionId === input.submissionId &&
            row.state !== 'voided' &&
            Date.parse(row.createdAt) >= Date.parse(input.from) &&
            Date.parse(row.createdAt) <= Date.parse(input.to),
        );
        const byWard = new Map<string, number>();
        for (const row of windowed) {
          byWard.set(row.wardIdAtBacking, (byWard.get(row.wardIdAtBacking) ?? 0) + 1);
        }
        return {
          windowBackings: windowed.length,
          newAccountBackings: windowed.filter((row) => {
            const member = members.find((candidate) => candidate.id === row.memberId);
            return (
              member !== undefined &&
              Date.parse(member.createdAt) >= Date.parse(input.newAccountSince)
            );
          }).length,
          wardBackings: [...byWard.entries()].map(([wardId, count]) => ({ wardId, count })),
        };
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
          replayBy: '2026-11-19T09:00:00Z',
        };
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
      now: () => new Date(Date.parse(FAKE_NOW)),
    },

    identifiers: {
      next: (prefix) => {
        identifierCounter += 1;
        return `${prefix}_${identifierCounter.toString().padStart(4, '0')}`;
      },
    },
  };

  return { ports, audit, analytics, backings, queued, idempotency };
}
