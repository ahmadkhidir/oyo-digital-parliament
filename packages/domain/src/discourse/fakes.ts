/**
 * In-memory ports for the discourse tests. Test-only: nothing here is exported from the module barrel.
 *
 * The fakes keep the same rules the adapters must keep - a comment's status changes but its text stays,
 * an already withdrawn row is not withdrawn twice, a page has a cursor, a legal hold blocks a write - so
 * a use-case test exercises the rule it names without a database. `packages/db` proves the SQL side
 * separately.
 */
import type { AuditEventRecord } from '../audit/entities.ts';
import type { CacheInvalidation, CacheInvalidationPort } from '../ports/cache.ts';
import type {
  Comment,
  CommentLegalHold,
  CommentSubmissionView,
  ModerationAction,
  Rule,
} from './entities.ts';
import type { DiscourseAnalyticsEvent, DiscoursePorts } from './ports.ts';

/** The fixed instant every fake answers with (`C-001` form). */
export const FAKE_NOW = '2026-11-18T09:00:00Z';

/** What a test passes in. */
export interface DiscourseHarnessOptions {
  readonly comments?: readonly Comment[];
  readonly rules?: readonly Rule[];
  readonly submissions?: readonly CommentSubmissionView[];
  readonly moderationActions?: readonly ModerationAction[];
  /** Open legal cases keyed by comment identifier. */
  readonly legalHolds?: Readonly<Record<string, CommentLegalHold>>;
  /** Makes the audit append throw, for the failed-append rule (`C-090`, `NFR-028`). */
  readonly auditUnavailable?: boolean;
  /** Makes the analytics emit throw, which must not fail the write (`C-089`). */
  readonly analyticsUnavailable?: boolean;
  /** Makes the comment store refuse, for the `WRITE_QUEUED` path (`C-001`, `C-019`). */
  readonly storeUnavailable?: boolean;
  /** Makes the durable queue refuse, for the `SERVICE_DEGRADED` path. */
  readonly queueUnavailable?: boolean;
  /** Refuses the member or the ward limiter, for `C-019`'s `RATE_LIMITED` paths. */
  readonly rateLimited?: 'member' | 'ward';
  /** Makes the limiter throw, for the `RATE_LIMIT_UNAVAILABLE` path. */
  readonly rateLimitUnavailable?: boolean;
  /** Makes the read cache throw, for the `C-075` rule that a refusal never fails the write. */
  readonly cacheUnavailable?: boolean;
  /** The invalidator a next-read test shares with its cache (`C-075`). */
  readonly cache?: CacheInvalidationPort;
}

/** The live state a test may inspect after a use case runs. */
export interface DiscourseHarness {
  readonly ports: DiscoursePorts;
  readonly audit: AuditEventRecord[];
  readonly analytics: DiscourseAnalyticsEvent[];
  readonly comments: Comment[];
  readonly legalReviews: { commentId: string; reviewId: string }[];
  readonly invalidations: CacheInvalidation[];
  readonly queued: {
    kind: string;
    idempotencyKey: string;
    memberId: string;
    payload: Readonly<Record<string, string>>;
  }[];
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
    text: 'Criticise the candidate, the campaign and a decision freely. Do not abuse or threaten a person.',
    active: true,
    createdAt: FAKE_NOW,
    ...overrides,
  };
}

/** A submission view with every field; the thread is open unless a test closes it. */
export function fakeCommentSubmission(
  overrides: Partial<CommentSubmissionView> & Pick<CommentSubmissionView, 'id' | 'reference'>,
): CommentSubmissionView {
  return {
    status: 'awaiting_decision',
    discussionLocked: false,
    ...overrides,
  };
}

/** A moderation action with every schema field. */
export function fakeModerationAction(
  overrides: Partial<ModerationAction> & Pick<ModerationAction, 'id' | 'commentId' | 'moderatorId'>,
): ModerationAction {
  return {
    action: 'remove',
    reason: 'Threat against a named person.',
    reviewStatus: 'open',
    occurredAt: FAKE_NOW,
    ...overrides,
  };
}

/** Builds the port bundle and the state a test can assert against. */
export function createDiscourseHarness(options: DiscourseHarnessOptions = {}): DiscourseHarness {
  const comments = (options.comments ?? []).map((row) => ({ ...row }));
  const rules = (options.rules ?? []).map((row) => ({ ...row }));
  const submissions = (options.submissions ?? []).map((row) => ({ ...row }));
  const moderationActions = (options.moderationActions ?? []).map((row) => ({ ...row }));
  const legalHolds = new Map(Object.entries(options.legalHolds ?? {}));
  const audit: AuditEventRecord[] = [];
  const analytics: DiscourseAnalyticsEvent[] = [];
  const legalReviews: { commentId: string; reviewId: string }[] = [];
  const invalidations: CacheInvalidation[] = [];
  const queued: {
    kind: string;
    idempotencyKey: string;
    memberId: string;
    payload: Readonly<Record<string, string>>;
  }[] = [];
  const idempotency = new Map<string, { fingerprint: string; result: unknown }>();
  let identifierCounter = 0;
  let sequence = 0;

  const guardStore = (): void => {
    if (options.storeUnavailable === true) throw new Error('the comment store is unavailable');
  };

  const ports: DiscoursePorts = {
    submissions: {
      async findByReference(reference) {
        return submissions.find((row) => row.reference === reference) ?? null;
      },
      async findById(submissionId) {
        return submissions.find((row) => row.id === submissionId) ?? null;
      },
    },

    comments: {
      async create(input) {
        guardStore();
        const created: Comment = { ...input };
        comments.push(created);
        return created;
      },
      async findById(commentId) {
        return comments.find((row) => row.id === commentId) ?? null;
      },
      async markWithdrawn(commentId) {
        guardStore();
        const index = comments.findIndex((row) => row.id === commentId);
        const row = comments[index];
        if (row === undefined || row.status === 'withdrawn' || row.status === 'removed')
          return null;
        const withdrawn: Comment = { ...row, status: 'withdrawn' };
        comments[index] = withdrawn;
        return withdrawn;
      },
      async listForSubmission(input) {
        const visible = comments
          .filter((row) => row.submissionId === input.submissionId)
          .sort((left, right) => {
            const byDate = right.createdAt.localeCompare(left.createdAt);
            return byDate !== 0 ? byDate : left.id.localeCompare(right.id);
          });
        const offset = parseCursor(input.cursor);
        const page = visible.slice(offset, offset + input.limit);
        const nextOffset = offset + page.length;
        return {
          comments: page,
          nextCursor:
            nextOffset < visible.length ? `cur_${String(nextOffset).padStart(4, '0')}` : null,
        };
      },
      async countLaterComments(input) {
        return comments.filter(
          (row) => row.submissionId === input.submissionId && row.createdAt > input.createdAt,
        ).length;
      },
      async attachRoutingFlag(input) {
        guardStore();
        const index = comments.findIndex((row) => row.id === input.commentId);
        const row = comments[index];
        if (row === undefined) return null;
        const updated: Comment = { ...row, routingFlag: input.routingFlag };
        comments[index] = updated;
        return updated;
      },
    },

    rules: {
      async list() {
        return rules;
      },
      async findById(ruleId) {
        return rules.find((row) => row.id === ruleId) ?? null;
      },
    },

    moderationActions: {
      async listOpen() {
        return moderationActions
          .filter((row) => row.reviewStatus === 'open')
          .sort((left, right) => left.occurredAt.localeCompare(right.occurredAt));
      },
    },

    legalReviews: {
      async findOpenForComment(commentId) {
        if (options.storeUnavailable === true) throw new Error('the legal store is unavailable');
        const hold = legalHolds.get(commentId);
        return hold ?? null;
      },
      async openForCommentDeclaration(input) {
        if (options.storeUnavailable === true) throw new Error('the legal store is unavailable');
        legalReviews.push({ commentId: input.commentId, reviewId: input.reviewId });
        legalHolds.set(input.commentId, {
          reviewId: input.reviewId,
          reviewAt: addThirtyDays(input.requestedAt),
        });
        return input.reviewId;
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
        queued.push({
          kind: input.kind,
          idempotencyKey: input.idempotencyKey,
          memberId: input.memberId,
          payload: input.payload,
        });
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
        return `${prefix}_${identifierCounter.toString(36).toUpperCase().padStart(4, '0')}`;
      },
    },
  };

  return {
    ports,
    audit,
    analytics,
    comments,
    legalReviews,
    invalidations,
    queued,
    idempotency,
  };
}

/** `C-001` cursor decoding for a fake page. */
function parseCursor(cursor: string | undefined): number {
  if (cursor === undefined) return 0;
  const parsed = Number.parseInt(cursor.replace(/^cur_/, ''), 10);
  return Number.isNaN(parsed) || parsed < 0 ? 0 : parsed;
}

/** The review date a newly opened case carries (`schema.md` LegalReview.reviewAt). */
function addThirtyDays(instant: string): string {
  return new Date(Date.parse(instant) + 30 * 24 * 60 * 60 * 1000)
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z');
}
