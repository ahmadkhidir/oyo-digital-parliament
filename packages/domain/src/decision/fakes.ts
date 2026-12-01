/**
 * In-memory ports for the decision tests. Test-only: nothing here is exported from the module barrel.
 *
 * The fakes keep the same rules the adapters must keep - one live decision per submission, a
 * reservation that another staff member cannot take before it expires, a revision that supersedes
 * without erasing, an answer rate computed from the rows - so a use-case test exercises the rule it
 * names without a database. `packages/db` proves the SQL side separately.
 */
import type { AuditEventRecord } from '../audit/entities.ts';
import type { CacheInvalidation } from '../ports/cache.ts';
import type {
  ClaimedNotification,
  NotificationAttempt,
  OutboundNotification,
} from '../notifications/index.ts';
import type {
  AnswerRateView,
  Commitment,
  Decision,
  DecisionCase,
  DecisionDraft,
  DecisionDraftHolder,
  DecisionQueuePage,
  DecisionQueueRow,
  DecisionQueueState,
  OverdueSubmission,
} from './entities.ts';
import {
  DECISION_WINDOW_DAYS,
  daysOverdue,
  daysRemaining,
  isReservationLive,
  isOverdue,
} from './policies.ts';
import type { DecisionAnalyticsEvent, DecisionPorts } from './ports.ts';

/** The fixed instant every fake answers with (`C-001` form). */
export const FAKE_NOW = '2026-11-25T10:00:00Z';

/** What a test passes in. */
export interface DecisionHarnessOptions {
  readonly cases?: readonly DecisionCase[];
  readonly drafts?: readonly DecisionDraft[];
  readonly decisions?: readonly Decision[];
  readonly commitments?: readonly Commitment[];
  /** The display name each staff identifier carries; a colleague's reservation shows it. */
  readonly staffNames?: Readonly<Record<string, string>>;
  /** Makes the audit append throw, for the failed-append rule (`C-090`, `NFR-028`). */
  readonly auditUnavailable?: boolean;
  /** Makes the analytics emit throw, which must not fail the write (`C-089`). */
  readonly analyticsUnavailable?: boolean;
  /** Makes the store refuse, for the `SERVICE_DEGRADED` paths. */
  readonly storeUnavailable?: boolean;
  /** Makes the notice queue refuse; the decision must still stand (`C-043`). */
  readonly noticeUnavailable?: boolean;
  /** Makes the cache invalidation throw; the write must still stand (`C-075`). */
  readonly cacheUnavailable?: boolean;
  /** Moves the clock, for the expiry and deadline cases. */
  readonly now?: string;
}

/** The live state a test may inspect after a use case runs. */
export interface DecisionHarness {
  readonly ports: DecisionPorts;
  readonly cases: DecisionCase[];
  readonly drafts: DecisionDraft[];
  readonly decisions: Decision[];
  readonly commitments: Commitment[];
  readonly audit: AuditEventRecord[];
  readonly analytics: DecisionAnalyticsEvent[];
  readonly notices: OutboundNotification[];
  readonly invalidations: CacheInvalidation[];
  readonly idempotency: Map<string, { fingerprint: string; result: unknown }>;
}

/** A decision case with every field, for tests that vary one. */
export function fakeCase(
  overrides: Partial<DecisionCase> & Pick<DecisionCase, 'submissionId' | 'reference'>,
): DecisionCase {
  return {
    authorId: 'mbr_0001',
    wardId: 'wrd_0001',
    status: 'awaiting_decision',
    locationScope: 'in_state',
    submittedAt: FAKE_NOW,
    ...overrides,
  };
}

/** A decision with every schema field, for tests that vary one. */
export function fakeDecision(
  overrides: Partial<Decision> & Pick<Decision, 'id' | 'submissionId'>,
): Decision {
  return {
    version: 1,
    type: 'decline',
    reason: 'The work is the responsibility of the local government, not the campaign.',
    signatoryId: 'stf_0001',
    publishedAt: FAKE_NOW,
    ...overrides,
  };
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
    updatedAt: FAKE_NOW,
    ...overrides,
  };
}

/** Builds the port bundle and the state a test can assert against. */
export function createDecisionHarness(options: DecisionHarnessOptions = {}): DecisionHarness {
  const cases = (options.cases ?? []).map((row) => ({ ...row }));
  const drafts = (options.drafts ?? []).map((row) => ({ ...row }));
  const decisions = (options.decisions ?? []).map((row) => ({ ...row }));
  const commitments = (options.commitments ?? []).map((row) => ({ ...row }));
  const audit: AuditEventRecord[] = [];
  const analytics: DecisionAnalyticsEvent[] = [];
  const notices: OutboundNotification[] = [];
  const invalidations: CacheInvalidation[] = [];
  const idempotency = new Map<string, { fingerprint: string; result: unknown }>();
  const now = options.now ?? FAKE_NOW;
  let identifierCounter = 0;
  let sequence = 0;

  const guardStore = (): void => {
    if (options.storeUnavailable === true) throw new Error('the primary store is unavailable');
  };

  const liveOf = (submissionId: string): Decision | null => {
    const versions = decisions.filter((row) => row.submissionId === submissionId);
    return (
      versions.find((row) => !versions.some((other) => other.supersedesDecisionId === row.id)) ??
      null
    );
  };

  const holderOf = (draft: DecisionDraft): DecisionDraftHolder => ({
    draftId: draft.id,
    staffId: draft.staffId,
    staffDisplayName: options.staffNames?.[draft.staffId] ?? `Staff ${draft.staffId}`,
    reservedUntil: draft.reservedUntil,
  });

  const queueRows = (input: {
    readonly state: DecisionQueueState;
    readonly wardId?: string;
    readonly localGovernmentArea?: string;
    readonly at: string;
  }): DecisionQueueRow[] =>
    cases
      .filter((row) => {
        if (row.locationScope !== 'in_state') return false;
        if (row.status === 'withdrawn' || row.status === 'withheld') return false;
        if (input.wardId !== undefined && row.wardId !== input.wardId) return false;
        if (row.status === 'decided') return input.state === 'decided' || input.state === 'all';
        if (row.status !== 'awaiting_decision') return false;
        if (input.state === 'decided') return false;
        if (input.state === 'overdue') return isOverdue(row.submittedAt, input.at);
        if (input.state === 'due') return !isOverdue(row.submittedAt, input.at);
        return true;
      })
      .sort((left, right) => left.submittedAt.localeCompare(right.submittedAt))
      .map((row) => {
        const draft = drafts.find(
          (candidate) =>
            candidate.submissionId === row.submissionId &&
            isReservationLive(candidate.reservedUntil, input.at),
        );
        return {
          submissionId: row.submissionId,
          reference: row.reference,
          ...(row.wardId === undefined
            ? {}
            : { ward: { id: row.wardId, name: `Ward ${row.wardId}` } }),
          submittedAt: row.submittedAt,
          decisionDueAt: addDaysIso(row.submittedAt, DECISION_WINDOW_DAYS),
          daysRemaining: daysRemaining(row.submittedAt, input.at),
          daysOverdue: daysOverdue(row.submittedAt, input.at),
          status: row.status,
          backingCount: 0,
          checkedBackingCount: 0,
          decisionDraft: draft === undefined ? null : holderOf(draft),
        } satisfies DecisionQueueRow;
      });

  const ports: DecisionPorts = {
    cases: {
      async findByReference(reference) {
        return cases.find((row) => row.reference === reference) ?? null;
      },
      async findCaseById(submissionId) {
        return cases.find((row) => row.submissionId === submissionId) ?? null;
      },
    },

    drafts: {
      async findDraftById(draftId) {
        return drafts.find((row) => row.id === draftId) ?? null;
      },
      async findLiveForSubmission(input) {
        const draft = drafts.find(
          (row) =>
            row.submissionId === input.submissionId &&
            isReservationLive(row.reservedUntil, input.at),
        );
        return draft === undefined ? null : holderOf(draft);
      },
      async findLiveForStaff(input) {
        return (
          drafts.find(
            (row) =>
              row.submissionId === input.submissionId &&
              row.staffId === input.staffId &&
              isReservationLive(row.reservedUntil, input.at),
          ) ?? null
        );
      },
      async save(input) {
        guardStore();
        const live = drafts.find(
          (row) =>
            row.submissionId === input.draft.submissionId &&
            isReservationLive(row.reservedUntil, input.at),
        );
        if (live !== undefined && live.staffId !== input.draft.staffId) {
          return { kind: 'held', holder: holderOf(live) };
        }
        const index = drafts.findIndex((row) => row.id === input.draft.id);
        if (index === -1) {
          drafts.push({ ...input.draft });
        } else {
          drafts[index] = {
            ...input.draft,
            createdAt: drafts[index]?.createdAt ?? input.draft.createdAt,
          };
        }
        return { kind: 'saved', draft: { ...input.draft } };
      },
      async discard(draftId) {
        guardStore();
        const index = drafts.findIndex((row) => row.id === draftId);
        if (index === -1) return false;
        drafts.splice(index, 1);
        return true;
      },
      async discardForSubmission(submissionId) {
        for (let index = drafts.length - 1; index >= 0; index -= 1) {
          if (drafts[index]?.submissionId === submissionId) drafts.splice(index, 1);
        }
      },
    },

    decisions: {
      async findLive(submissionId) {
        return liveOf(submissionId);
      },
      async findVersion(decisionId) {
        return decisions.find((row) => row.id === decisionId) ?? null;
      },
      async listVersions(submissionId) {
        return decisions
          .filter((row) => row.submissionId === submissionId)
          .sort((left, right) => right.version - left.version);
      },
      async publish(input) {
        guardStore();
        const live = liveOf(input.decision.submissionId);
        if (live !== null) return { kind: 'live_exists', decision: live };
        decisions.push({ ...input.decision });
        const committed = input.commitment === null ? null : { ...input.commitment };
        if (committed !== null) commitments.push(committed);
        const row = cases.find(
          (candidate) => candidate.submissionId === input.decision.submissionId,
        );
        if (row !== undefined) {
          row.status = 'decided';
          row.liveDecisionId = input.decision.id;
        }
        if (input.discardDraftId !== undefined) {
          const index = drafts.findIndex((draft) => draft.id === input.discardDraftId);
          if (index !== -1) drafts.splice(index, 1);
        }
        return { kind: 'published', decision: { ...input.decision }, commitment: committed };
      },
      async revise(input) {
        guardStore();
        const live = liveOf(input.decision.submissionId);
        if (live === null || live.id !== input.decision.supersedesDecisionId) {
          return { kind: 'stale' };
        }
        decisions.push({ ...input.decision });
        const existingIndex = commitments.findIndex(
          (row) => row.submissionId === input.decision.submissionId,
        );
        let committed: Commitment | null = null;
        if (input.commitment !== null) {
          committed = { ...input.commitment };
          if (existingIndex === -1) commitments.push(committed);
          else commitments[existingIndex] = committed;
        }
        const row = cases.find(
          (candidate) => candidate.submissionId === input.decision.submissionId,
        );
        if (row !== undefined) row.liveDecisionId = input.decision.id;
        return { kind: 'published', decision: { ...input.decision }, commitment: committed };
      },
    },

    commitments: {
      async findForSubmission(submissionId) {
        return commitments.find((row) => row.submissionId === submissionId) ?? null;
      },
    },

    queue: {
      async readQueue(input): Promise<DecisionQueuePage> {
        const rows = queueRows(input);
        const offset = Number.parseInt((input.cursor ?? 'cur_0000').slice(4), 36);
        const start = Number.isNaN(offset) ? 0 : offset;
        const page = rows.slice(start, start + input.limit);
        const next = start + page.length;
        return {
          rows: page,
          nextCursor:
            next < rows.length ? `cur_${next.toString(36).toUpperCase().padStart(4, '0')}` : null,
          dueTodayCount: cases.filter(
            (row) =>
              row.status === 'awaiting_decision' &&
              row.locationScope === 'in_state' &&
              row.submittedAt.slice(0, 10) === input.at.slice(0, 10),
          ).length,
          overdueCount: cases.filter(
            (row) =>
              row.status === 'awaiting_decision' &&
              row.locationScope === 'in_state' &&
              isOverdue(row.submittedAt, input.at),
          ).length,
        };
      },
      async readAnswerRate(input) {
        const inWindow = cases.filter(
          (row) =>
            row.locationScope === 'in_state' &&
            row.submittedAt >= input.periodStart &&
            row.submittedAt <= input.periodEnd,
        );
        let excludedOutOfArea = 0;
        for (const row of cases) {
          if (row.locationScope === 'out_of_state') excludedOutOfArea += 1;
        }
        let excludedWithdrawnBeforeDecision = 0;
        let withheldInDenominator = 0;
        let eligible = 0;
        let answered = 0;
        for (const row of inWindow) {
          const versions = decisions.filter(
            (decision) => decision.submissionId === row.submissionId,
          );
          const first = versions.reduce<Decision | null>(
            (earliest, candidate) =>
              earliest === null || candidate.publishedAt < earliest.publishedAt
                ? candidate
                : earliest,
            null,
          );
          if (
            row.status === 'withdrawn' &&
            (first === null || (row.withdrawnAt ?? '') < first.publishedAt)
          ) {
            excludedWithdrawnBeforeDecision += 1;
            continue;
          }
          eligible += 1;
          if (row.status === 'withheld') withheldInDenominator += 1;
          if (
            first !== null &&
            Date.parse(first.publishedAt) - Date.parse(row.submittedAt) <=
              DECISION_WINDOW_DAYS * 24 * 60 * 60 * 1000
          ) {
            answered += 1;
          }
        }
        return {
          answeredWithin21Days: answered,
          eligible,
          excludedOutOfArea,
          excludedWithdrawnBeforeDecision,
          withheldInDenominator,
        };
      },
      async listOverdue(input): Promise<readonly OverdueSubmission[]> {
        return cases
          .filter(
            (row) =>
              row.status === 'awaiting_decision' &&
              row.locationScope === 'in_state' &&
              isOverdue(row.submittedAt, input.at),
          )
          .sort((left, right) => left.submittedAt.localeCompare(right.submittedAt))
          .slice(0, input.limit)
          .map((row) => ({
            submissionId: row.submissionId,
            reference: row.reference,
            ...(row.wardId === undefined ? {} : { wardId: row.wardId }),
            submittedAt: row.submittedAt,
            daysOverdue: daysOverdue(row.submittedAt, input.at) ?? 0,
          }));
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

    notices: {
      async enqueue(record) {
        if (options.noticeUnavailable === true) throw new Error('the notice queue is unavailable');
        const existing = notices.find((row) => row.dedupeKey === record.dedupeKey);
        if (existing !== undefined) return { record: existing, created: false };
        notices.push({ ...record });
        return { record: { ...record }, created: true };
      },
      async findById(notificationId) {
        return notices.find((row) => row.id === notificationId) ?? null;
      },
      async findByDedupeKey(dedupeKey) {
        return notices.find((row) => row.dedupeKey === dedupeKey) ?? null;
      },
      async claimById(): Promise<ClaimedNotification | null> {
        return null;
      },
      async claimDue(): Promise<readonly ClaimedNotification[]> {
        return [];
      },
      async recordAttempt(input: {
        readonly notificationId: string;
        readonly leaseToken: string;
        readonly attempt: NotificationAttempt;
      }): Promise<OutboundNotification | null> {
        void input;
        return null;
      },
      async listHeld() {
        return { rows: [], nextCursor: null };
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
    cases,
    drafts,
    decisions,
    commitments,
    audit,
    analytics,
    notices,
    invalidations,
    idempotency,
  };
}

/** Adds whole days to a `C-001` instant inside the fake. */
function addDaysIso(instant: string, days: number): string {
  return new Date(Date.parse(instant) + days * 24 * 60 * 60 * 1000)
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z');
}

/** The answer-rate view a harness test can assert against. */
export type FakeAnswerRate = AnswerRateView;
