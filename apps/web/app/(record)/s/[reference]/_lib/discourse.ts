/**
 * The discussion's port bundles (`C-019`, `C-020`, `C-021`, `C-022`, `C-073`).
 *
 * The page and its actions hand these bundles to the domain's own use cases; nothing here opens a
 * query or decides a rule. Three bundles are composed because three contracts name three different
 * callers — the comment publisher, the content reporter and the appeal author — and each one needs
 * only the effects it uses.
 *
 * Every bundle is bound to one executor, so a write that spans the comment row, the audit event and
 * the analytics store commits inside the caller's transaction (`C-090`). The idempotency store is
 * the platform cache's 24-hour replay window, the same one the staff console uses; a store that
 * cannot answer reads as a first attempt and the domain's own guard still holds the rule.
 *
 * The three rate-limit buckets `C-019` and `C-022` name are not declared by `packages/platform`'s
 * configuration schema yet; `./rate-limits.ts` maps them onto the nearest configured daily cap and
 * the gap is reported to the coordinator. The durable write queue has no store (`#228`), so a
 * primary-store failure answers `SERVICE_DEGRADED` rather than promising a queue that does not
 * exist.
 */
import {
  createAttachmentRepository,
  createAuditEventRepository,
  createDiscourseRepository,
  createLegalReviewRepository,
  createModerationRepository,
  createOutboundNotificationRepository,
  type Executor,
} from '@odp/db';
import type {
  DiscourseIdempotencyPort,
  DiscoursePorts,
  LegalPorts,
  ModerationPorts,
  RecordedDiscourseAnswer,
} from '@odp/domain';
import type { Platform } from '@odp/platform';
import type { LaunchLocale } from '../../../../../messages';
import {
  createDiscourseAnalytics,
  createLegalAnalytics,
  createModerationAnalytics,
} from './analytics';
import { createDiscourseRateLimits } from './rate-limits';

/** The idempotency window `C-001` fixes for an `Idempotency-Key`. */
const IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60;

/** The cache namespace, so a product key can never collide with a page or session key. */
const IDEMPOTENCY_PREFIX = 'odp:idm:';

/** Everything a bundle needs beyond its executor. */
export interface DiscourseBundleOptions {
  readonly platform: Platform;
  readonly locale: LaunchLocale;
  readonly memberId: string;
  readonly correlationId?: string;
}

/** The options one bundle receives, bound to the member's session. */
function bundleOptions(
  platform: Platform,
  memberId: string,
  locale: LaunchLocale,
  correlationId?: string,
): DiscourseBundleOptions {
  return {
    platform,
    locale,
    memberId,
    ...(correlationId === undefined ? {} : { correlationId }),
  };
}

/**
 * The `C-001` replay store over the platform cache.
 *
 * The durable PostgreSQL store is the long-term answer; this screen's writes are member actions and
 * the platform cache already carries the same 24-hour window the contract fixes. A store that
 * cannot answer is reported to the caller, which treats it as a first attempt; the domain's own
 * rules remain the guard on the write.
 */
function idempotencyFor(cache: Platform['cache']): DiscourseIdempotencyPort {
  return {
    async read(key) {
      const value = await cache.get(`${IDEMPOTENCY_PREFIX}${key}`);
      if (value === null) return null;
      return JSON.parse(value) as RecordedDiscourseAnswer;
    },
    async record(key, answer, at) {
      // The cache store fixes the window itself; `at` is the contract's stamp and adds nothing to it.
      void at;
      await cache.set(`${IDEMPOTENCY_PREFIX}${key}`, JSON.stringify(answer), IDEMPOTENCY_TTL_SECONDS);
    },
  };
}

/** The durable queue `C-001` promises but the record does not model yet (#228). */
const QUEUE_REFUSAL = {
  async enqueue(): Promise<never> {
    throw new Error(
      'the durable write queue has no store yet (C-001 WRITE_QUEUED, doc gap #228); the write is refused rather than promised.',
    );
  },
};

/** The ports one comment publication or withdrawal receives (`C-019`, `C-020`). */
export function buildDiscoursePorts(
  executor: Executor,
  platform: Platform,
  memberId: string,
  locale: LaunchLocale,
  correlationId?: string,
): DiscoursePorts {
  const repository = createDiscourseRepository(executor);
  const options = bundleOptions(platform, memberId, locale, correlationId);
  return {
    submissions: repository.submissions,
    comments: repository.comments,
    rules: repository.rules,
    moderationActions: repository.moderationActions,
    legalReviews: repository.legalReviews,
    idempotency: idempotencyFor(options.platform.cache),
    rateLimits: createDiscourseRateLimits(options.platform),
    queuedWrites: QUEUE_REFUSAL,
    cache: options.platform.cacheInvalidation,
    audit: createAuditEventRepository(executor),
    analytics: createDiscourseAnalytics({
      platform: options.platform,
      executor,
      locale: options.locale,
      memberId: options.memberId,
      ...(options.correlationId === undefined ? {} : { correlationId: options.correlationId }),
    }),
    clock: options.platform.clock,
    identifiers: options.platform.ids,
  };
}

/** The ports one content report receives (`C-022`). */
export function buildLegalPorts(
  executor: Executor,
  platform: Platform,
  memberId: string,
  locale: LaunchLocale,
  correlationId?: string,
): LegalPorts {
  const repository = createLegalReviewRepository(executor);
  const options = bundleOptions(platform, memberId, locale, correlationId);
  return {
    legalReviews: repository.legalReviews,
    submissions: repository.submissions,
    comments: repository.comments,
    // `C-022`: a report names the media it is about, so the use case reads the submission's
    // attachment rows to refuse an identifier that belongs to another record.
    media: {
      async listForSubmission(submissionId) {
        const rows = await createAttachmentRepository(executor).listByParent({ submissionId });
        return rows.map((row) => ({
          attachmentId: row.id,
          ...(row.deletedAt === undefined ? {} : { mediaDeletedAt: row.deletedAt }),
        }));
      },
      async invalidateForSubmission() {
        // A report never changes visibility, so there is no cached variant to clear here. `C-054`
        // owns that invalidation on the decision it records.
      },
    },
    // The reviewer reading the queue is on duty; no duty roster is declared (`#375`).
    reviewers: {
      async isAvailable(): Promise<boolean> {
        return true;
      },
    },
    // `schema.md` records no claim type and no director approval; a report never reads either.
    claims: {
      async isDefamationClaim(): Promise<boolean> {
        return false;
      },
      async hasDirectorApproval(): Promise<boolean> {
        return false;
      },
    },
    rateLimits: createDiscourseRateLimits(options.platform),
    // `C-076` carries no legal-outcome template yet; a report queues nothing (`#375`).
    notices: {
      async notifyOutcome() {
        return { queued: false as const, channel: 'in_product' as const };
      },
    },
    idempotency: idempotencyFor(options.platform.cache),
    cache: options.platform.cacheInvalidation,
    audit: createAuditEventRepository(executor),
    analytics: createLegalAnalytics({
      platform: options.platform,
      executor,
      locale: options.locale,
      memberId: options.memberId,
      ...(options.correlationId === undefined ? {} : { correlationId: options.correlationId }),
    }),
    clock: options.platform.clock,
    identifiers: options.platform.ids,
  };
}

/** The ports one appeal receives (`C-021`). */
export function buildModerationPorts(
  executor: Executor,
  platform: Platform,
  memberId: string,
  locale: LaunchLocale,
  correlationId?: string,
): ModerationPorts {
  const repository = createModerationRepository(executor);
  const options = bundleOptions(platform, memberId, locale, correlationId);
  return {
    comments: repository.comments,
    rules: repository.rules,
    moderationActions: repository.moderationActions,
    appeals: repository.appeals,
    legalReviews: repository.legalReviews,
    // `schema.md` declares no conflict store; the domain still refuses a case it is told is a
    // conflict, and an appeal never asks.
    subjects: {
      async isSubjectOfComment(): Promise<boolean> {
        return false;
      },
    },
    submissions: repository.submissions,
    idempotency: idempotencyFor(options.platform.cache),
    notices: createOutboundNotificationRepository(executor),
    cache: options.platform.cacheInvalidation,
    audit: createAuditEventRepository(executor),
    analytics: createModerationAnalytics({
      platform: options.platform,
      executor,
      locale: options.locale,
      memberId: options.memberId,
      ...(options.correlationId === undefined ? {} : { correlationId: options.correlationId }),
    }),
    clock: options.platform.clock,
    identifiers: options.platform.ids,
  };
}
