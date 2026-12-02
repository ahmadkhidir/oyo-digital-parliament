/**
 * In-memory ports for the moderation tests. Test-only: nothing here is exported from the module barrel.
 *
 * The fakes keep the same rules the adapters must keep - a removal and its comment status move together,
 * a decided case cannot be decided twice, a queue is ordered by the five-day window and pages with a
 * cursor, an invalid removal offers no rule - so a use-case test exercises the rule it names without a
 * database. `packages/db` proves the SQL side separately.
 */
import type { AuditEventRecord } from '../audit/entities.ts';
import type { CacheInvalidation, CacheInvalidationPort } from '../ports/cache.ts';
import type { Appeal, Comment, ModerationAction, Rule } from '../discourse/entities.ts';
import type { OutboundNotification } from '../notifications/index.ts';
import type { ModerationAnalyticsEvent } from './entities.ts';
import { MODERATION_QUEUE_DEFAULT_LIMIT, decideByOf, isPastDecisionWindow } from './policies.ts';
import type {
  ModerationActionWrite,
  ModerationLegalHold,
  ModerationPorts,
  NewModerationAction,
} from './ports.ts';

/** The fixed instant every fake answers with (`C-001` form). */
export const FAKE_NOW = '2026-11-18T09:00:00Z';

/** What a test passes in. */
export interface ModerationHarnessOptions {
  readonly comments?: readonly Comment[];
  readonly rules?: readonly Rule[];
  readonly moderationActions?: readonly ModerationAction[];
  readonly appeals?: readonly Appeal[];
  readonly submissions?: readonly { readonly id: string; readonly reference: string }[];
  /** Open legal cases keyed by comment identifier. */
  readonly legalHolds?: Readonly<Record<string, ModerationLegalHold>>;
  /** Declared conflicts: a staff member who is the subject of a comment. */
  readonly subjects?: readonly { readonly commentId: string; readonly staffId: string }[];
  /** The display name each moderator is shown under; a staff name is not a member's personal data. */
  readonly moderatorNames?: Readonly<Record<string, string>>;
  /** The instant the fake clock reads, so a deadline test can move the window. */
  readonly now?: string;
  /** Makes the moderation-log store throw. */
  readonly storeUnavailable?: boolean;
  /** Makes the appeal store throw. */
  readonly appealStoreUnavailable?: boolean;
  /** Makes the legal-review store throw. */
  readonly legalStoreUnavailable?: boolean;
  /** Makes the conflict read throw. */
  readonly subjectStoreUnavailable?: boolean;
  /** Makes the audit append throw, for the failed-append rule (`C-090`, `NFR-028`). */
  readonly auditUnavailable?: boolean;
  /** Makes the analytics emit throw, which must not fail the write (`C-089`). */
  readonly analyticsUnavailable?: boolean;
  /** Makes the notice queue refuse, which must not fail a decision (`C-076`). */
  readonly noticeUnavailable?: boolean;
  /** Makes the read cache throw, for the `C-075` rule that a refusal never fails the write. */
  readonly cacheUnavailable?: boolean;
  /** The invalidator a next-read test shares with its cache (`C-075`). */
  readonly cache?: CacheInvalidationPort;
}

/** The live state a test may inspect after a use case runs. */
export interface ModerationHarness {
  readonly ports: ModerationPorts;
  readonly audit: AuditEventRecord[];
  readonly analytics: ModerationAnalyticsEvent[];
  readonly notices: OutboundNotification[];
  readonly comments: Comment[];
  readonly actions: ModerationAction[];
  readonly appeals: Appeal[];
  readonly legalHolds: Map<string, ModerationLegalHold>;
  /** Holds that were released; the record stays, the case is closed. */
  readonly closedHolds: Map<string, boolean>;
  readonly invalidations: CacheInvalidation[];
  readonly idempotency: Map<string, { fingerprint: string; result: unknown }>;
}

/** A comment with every schema field, for tests that only vary one. */
export function fakeComment(
  overrides: Partial<Comment> & Pick<Comment, 'id' | 'submissionId' | 'authorId'>,
): Comment {
  return {
    body: 'The tender was never advertised in this ward, so how did the contractor get chosen?',
    status: 'published',
    createdAt: FAKE_NOW,
    ...overrides,
  };
}

/** A rule with every schema field. */
export function fakeRule(overrides: Partial<Rule> & Pick<Rule, 'id' | 'code' | 'title'>): Rule {
  return {
    text: 'Do not make an allegation against a named person or company without evidence.',
    active: true,
    createdAt: FAKE_NOW,
    ...overrides,
  };
}

/** A moderation action with every schema field. */
export function fakeModerationAction(
  overrides: Partial<ModerationAction> & Pick<ModerationAction, 'id' | 'commentId' | 'moderatorId'>,
): ModerationAction {
  return {
    action: 'remove',
    reason: 'Names a company and alleges fraud without evidence.',
    reviewStatus: 'open',
    occurredAt: FAKE_NOW,
    ...overrides,
  };
}

/** An appeal with every schema field. */
export function fakeAppeal(
  overrides: Partial<Appeal> & Pick<Appeal, 'id' | 'commentId' | 'memberId'>,
): Appeal {
  return {
    reason: 'The comment criticises the contractor selection and names no person.',
    status: 'open',
    createdAt: FAKE_NOW,
    ...overrides,
  };
}

/** Builds the port bundle and the state a test can assert against. */
export function createModerationHarness(options: ModerationHarnessOptions = {}): ModerationHarness {
  const comments = (options.comments ?? []).map((row) => ({ ...row }));
  const rules = (options.rules ?? []).map((row) => ({ ...row }));
  const actions = (options.moderationActions ?? []).map((row) => ({ ...row }));
  const appeals = (options.appeals ?? []).map((row) => ({ ...row }));
  const submissions = (options.submissions ?? []).map((row) => ({ ...row }));
  const legalHolds = new Map(Object.entries(options.legalHolds ?? {}));
  /** Holds the moderator or reviewer has released; the record is closed, never erased. */
  const closedHolds = new Map<string, boolean>();
  const subjects = [...(options.subjects ?? [])];
  const moderatorNames = new Map(Object.entries(options.moderatorNames ?? {}));
  const audit: AuditEventRecord[] = [];
  const analytics: ModerationAnalyticsEvent[] = [];
  const notices: OutboundNotification[] = [];
  const invalidations: CacheInvalidation[] = [];
  const idempotency = new Map<string, { fingerprint: string; result: unknown }>();
  const clockNow = options.now ?? FAKE_NOW;
  let identifierCounter = 0;
  let sequence = 0;

  const guardActions = (): void => {
    if (options.storeUnavailable === true) throw new Error('the moderation store is unavailable');
  };
  const guardAppeals = (): void => {
    if (options.appealStoreUnavailable === true) throw new Error('the appeal store is unavailable');
  };
  const guardLegal = (): void => {
    if (options.legalStoreUnavailable === true) throw new Error('the legal store is unavailable');
  };

  const findComment = (commentId: string): Comment | null =>
    comments.find((row) => row.id === commentId) ?? null;

  const latestAppealOn = (commentId: string): Appeal | null =>
    [...appeals]
      .filter((row) => row.commentId === commentId)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .at(0) ?? null;

  const ports: ModerationPorts = {
    comments: {
      async findById(commentId) {
        return findComment(commentId);
      },
    },

    rules: {
      async findById(ruleId) {
        return rules.find((row) => row.id === ruleId) ?? null;
      },
    },

    moderationActions: {
      async listForComment(commentId) {
        guardActions();
        return actions
          .filter((row) => row.commentId === commentId)
          .sort(
            (left, right) =>
              left.occurredAt.localeCompare(right.occurredAt) || left.id.localeCompare(right.id),
          );
      },

      async findOpenForComment(commentId) {
        guardActions();
        return (
          [...actions]
            .filter(
              (row) =>
                row.commentId === commentId &&
                row.action === 'remove' &&
                row.reviewStatus === 'open',
            )
            .sort((left, right) => right.occurredAt.localeCompare(left.occurredAt))
            .at(0) ?? null
        );
      },

      async readQueue(query) {
        guardActions();
        // Every case is a removal: a restoration, a hold and a release are recorded actions but not
        // reviewable cases (`C-049`).
        const removals = actions.filter((row) => row.action === 'remove');
        const scoped =
          query.moderatorId === undefined
            ? removals
            : removals.filter((row) => row.moderatorId === query.moderatorId);
        // A comment held for legal review, restored or withdrawn is not an open removal case: the screen
        // says a held comment is not counted until the legal reviewer decides.
        const isOpenCase = (row: ModerationAction): boolean =>
          row.reviewStatus === 'open' &&
          (comments.find((comment) => comment.id === row.commentId)?.status ?? 'removed') ===
            'removed';
        const open = scoped.filter(isOpenCase);
        const statusFilter = query.reviewStatus ?? (query.includeDecided ? undefined : 'open');
        const filtered =
          statusFilter === undefined
            ? scoped
            : statusFilter === 'open'
              ? scoped.filter(isOpenCase)
              : scoped.filter((row) => row.reviewStatus === statusFilter);
        const sorted = [...filtered].sort(
          (left, right) =>
            left.occurredAt.localeCompare(right.occurredAt) || left.id.localeCompare(right.id),
        );
        const offset = parseCursor(query.cursor);
        const page = sorted.slice(offset, offset + query.limit);
        const nextOffset = offset + page.length;

        const cases = page.map((moderationAction) => {
          const comment = findComment(moderationAction.commentId);
          if (comment === null) throw new Error('a removal has no comment');
          const rule =
            moderationAction.ruleId === undefined
              ? null
              : (rules.find((row) => row.id === moderationAction.ruleId) ?? null);
          return {
            moderationAction,
            comment,
            rule,
            appeal: latestAppealOn(moderationAction.commentId),
            moderatorDisplayName: moderatorNames.get(moderationAction.moderatorId) ?? 'A moderator',
          };
        });

        return {
          cases,
          openCount: open.length,
          pastFiveDaysCount: open.filter((row) =>
            isPastDecisionWindow(decideByOf(row.occurredAt), query.at),
          ).length,
          nextCursor:
            nextOffset < sorted.length ? `cur_${String(nextOffset).padStart(4, '0')}` : null,
        };
      },

      async record(input: NewModerationAction): Promise<ModerationActionWrite> {
        guardActions();
        const index = comments.findIndex((row) => row.id === input.commentId);
        const existing = comments[index];
        if (existing === undefined) throw new Error('the comment is missing');
        const action: ModerationAction = {
          id: input.id,
          commentId: input.commentId,
          moderatorId: input.moderatorId,
          action: input.action,
          ...(input.ruleId === undefined ? {} : { ruleId: input.ruleId }),
          reason: input.reason,
          reviewStatus: input.reviewStatus,
          occurredAt: input.occurredAt,
        };
        const comment: Comment = { ...existing, status: input.resultingCommentStatus };
        comments[index] = comment;
        actions.push(action);
        if (input.resolvesActionId !== undefined) {
          const resolvedIndex = actions.findIndex((row) => row.id === input.resolvesActionId);
          const resolved = actions[resolvedIndex];
          if (resolved !== undefined) {
            actions[resolvedIndex] = { ...resolved, reviewStatus: input.reviewStatus };
          }
        }
        return { action, comment };
      },

      async recordReview(input) {
        guardActions();
        const index = actions.findIndex((row) => row.id === input.actionId);
        const existing = actions[index];
        if (existing === undefined) throw new Error('the action is missing');
        if (existing.reviewStatus !== 'open') throw new Error('the action is not open');
        const updated: ModerationAction = {
          ...existing,
          reviewStatus: input.reviewStatus,
          reviewerId: input.reviewerId,
          reviewReason: input.reviewReason,
          reviewedAt: input.reviewedAt,
        };
        actions[index] = updated;
        const commentIndex = comments.findIndex((row) => row.id === updated.commentId);
        const current = comments[commentIndex];
        if (current === undefined) throw new Error('the comment is missing');
        const comment: Comment =
          input.resultingCommentStatus === undefined
            ? current
            : { ...current, status: input.resultingCommentStatus };
        comments[commentIndex] = comment;
        return { action: updated, comment };
      },

      async assign(input) {
        guardActions();
        const index = actions.findIndex((row) => row.id === input.actionId);
        const existing = actions[index];
        if (existing === undefined) throw new Error('the action is missing');
        const updated: ModerationAction = {
          ...existing,
          assignedReviewerId: input.assignedReviewerId,
        };
        actions[index] = updated;
        return updated;
      },
    },

    appeals: {
      async findById(appealId) {
        guardAppeals();
        return appeals.find((row) => row.id === appealId) ?? null;
      },

      async listForComment(commentId) {
        guardAppeals();
        return appeals
          .filter((row) => row.commentId === commentId)
          .sort(
            (left, right) =>
              left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id),
          );
      },

      async readQueue(query) {
        guardAppeals();
        const filtered =
          query.status === undefined
            ? appeals
            : appeals.filter((row) => row.status === query.status);
        const sorted = [...filtered].sort(
          (left, right) =>
            left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id),
        );
        const offset = parseCursor(query.cursor);
        const page = sorted.slice(offset, offset + query.limit);
        const nextOffset = offset + page.length;

        return {
          appeals: page.map((appeal) => {
            const removal = [...actions]
              .filter(
                (row) =>
                  row.commentId === appeal.commentId &&
                  row.action === 'remove' &&
                  row.reviewStatus === 'open',
              )
              .sort((left, right) => right.occurredAt.localeCompare(left.occurredAt))
              .at(0);
            if (removal === undefined) return { appeal, moderationAction: null };
            const rule =
              removal.ruleId === undefined
                ? null
                : (rules.find((row) => row.id === removal.ruleId) ?? null);
            return {
              appeal,
              moderationAction: {
                ruleCode: rule === null ? null : rule.code,
                occurredAt: removal.occurredAt,
              },
            };
          }),
          overdueCount: appeals.filter(
            (row) =>
              (row.status === 'open' || row.status === 'reassigned') &&
              isPastDecisionWindow(decideByOf(row.createdAt), query.at),
          ).length,
          nextCursor:
            nextOffset < sorted.length ? `cur_${String(nextOffset).padStart(4, '0')}` : null,
        };
      },

      async create(input) {
        guardAppeals();
        const appeal: Appeal = {
          id: input.id,
          commentId: input.commentId,
          memberId: input.memberId,
          reason: input.reason,
          status: 'open',
          createdAt: input.createdAt,
        };
        appeals.push(appeal);
        return appeal;
      },

      async decide(input) {
        guardAppeals();
        const index = appeals.findIndex((row) => row.id === input.appealId);
        const existing = appeals[index];
        if (existing === undefined) throw new Error('the appeal is missing');
        const updated: Appeal = {
          ...existing,
          status: input.status,
          reviewerId: input.reviewerId,
          outcomeReason: input.outcomeReason,
          decidedAt: input.decidedAt,
        };
        appeals[index] = updated;
        return updated;
      },

      async reassign(input) {
        guardAppeals();
        const index = appeals.findIndex((row) => row.id === input.appealId);
        const existing = appeals[index];
        if (existing === undefined) throw new Error('the appeal is missing');
        const updated: Appeal = {
          ...existing,
          status: 'reassigned',
          assignedReviewerId: input.assignedReviewerId,
        };
        appeals[index] = updated;
        return updated;
      },
    },

    legalReviews: {
      async findOpenForComment(commentId) {
        guardLegal();
        return closedHolds.get(commentId) === true ? null : (legalHolds.get(commentId) ?? null);
      },
      async open(input) {
        guardLegal();
        closedHolds.set(input.commentId, false);
        legalHolds.set(input.commentId, {
          reviewId: input.reviewId,
          reviewAt: addDays(input.requestedAt, 30),
        });
        return input.reviewId;
      },
      async release(input) {
        guardLegal();
        closedHolds.set(input.commentId, true);
      },
    },

    subjects: {
      async isSubjectOfComment(input) {
        if (options.subjectStoreUnavailable === true) {
          throw new Error('the conflict register is unavailable');
        }
        return subjects.some(
          (row) => row.commentId === input.commentId && row.staffId === input.staffId,
        );
      },
    },

    submissions: {
      async findById(submissionId) {
        return submissions.find((row) => row.id === submissionId) ?? null;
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
        notices.push({ ...record });
        return { record: { ...record }, created: true };
      },
      async findById(notificationId) {
        return notices.find((row) => row.id === notificationId) ?? null;
      },
      async findByDedupeKey(dedupeKey) {
        return notices.find((row) => row.dedupeKey === dedupeKey) ?? null;
      },
      async claimById() {
        return null;
      },
      async claimDue() {
        return [];
      },
      async recordAttempt() {
        return null;
      },
      async listHeld() {
        return { rows: [], nextCursor: null };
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
      now: () => new Date(Date.parse(clockNow)),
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
    notices,
    comments,
    actions,
    appeals,
    legalHolds,
    closedHolds,
    invalidations,
    idempotency,
  };
}

/** `C-001` cursor decoding for a fake page. */
function parseCursor(cursor: string | undefined): number {
  if (cursor === undefined) return 0;
  const parsed = Number.parseInt(cursor.replace(/^cur_/, ''), 10);
  return Number.isNaN(parsed) || parsed < 0 ? 0 : parsed;
}

/** Adds whole days to a `C-001` instant. */
function addDays(instant: string, days: number): string {
  return new Date(Date.parse(instant) + days * 24 * 60 * 60 * 1000)
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z');
}

/** The page size a fake answers with when a test passes none. */
export const DEFAULT_MODERATION_LIMIT = MODERATION_QUEUE_DEFAULT_LIMIT;
