/**
 * The Submission Form's runtime seam (`C-012`, `C-013`, `C-014`, `C-016`, `C-017`).
 *
 * Builds, once per process, what the page, its actions and the Similar Submission sheet need: the
 * identity bundle's platform and database handle, the submission and backing ports composed over the
 * repositories that already own those tables, the release-flag read, and the member session read.
 * Nothing here opens a second pool, reads an environment variable or decides a rule: the use cases in
 * `@odp/domain` own the rules and the repositories own the rows.
 *
 * Two effects have no store yet and are composed as refusals rather than pretend implementations:
 *
 * - the durable write queue (`C-001` `WRITE_QUEUED`) has no entity or table; the gap is #228, so a
 *   primary-store failure answers `SERVICE_DEGRADED` instead of promising a durable queue that does
 *   not exist;
 * - the platform's operator-configured rate-limit buckets name registration, sign-in and data
 *   requests but not submissions or backings. `NFR-027` requires a per-account and per-ward cap, so
 *   this module applies one over the platform's cache with the caps stated beside it; moving the caps
 *   into `packages/platform` is reported to the coordinator rather than done from this area.
 */
import { createHash } from 'node:crypto';
import {
  createAnalyticsEventRepository,
  createAuditEventRepository,
  createBackingRepository,
  createFeatureFlagRepository,
  createMemberRepository,
  createSubmissionDraftRepository,
  createSubmissionIdempotencyRepository,
  createSubmissionRepository,
  createSubmissionSearchRepository,
  type DatabaseHandle,
  type Executor,
} from '@odp/db';
import {
  analyticsUserIdFor,
  isDraftExpired,
  isFeatureFlagEnabled,
  toIsoSeconds,
  type BackingAnalyticsEvent,
  type BackingAnalyticsPort,
  type BackingPorts,
  type SubmissionAnalyticsEvent,
  type SubmissionAnalyticsPort,
  type SubmissionMemberPort,
  type SubmissionMemberState,
  type SubmissionDraft,
  type SubmissionPorts,
  type SubmissionRateLimitPort,
  type SessionMemberProjection,
} from '@odp/domain';
import type { Platform } from '@odp/platform';
import {
  getMyRecordRuntime,
  readWardName as readRecordWardName,
  resolveMyRecordSession,
} from '../../me/_lib/runtime';
import { createJsonLogger, type Logger } from '../../../../lib/logging';
import {
  createDurableAnalyticsSink,
  createTelemetryDispatcher,
  type TelemetryDispatcher,
  type TelemetryReporter,
} from '../../../../lib/telemetry';

/** The release string `C-089` carries, pinned per release train (matches the rest of the deployable). */
const APP_VERSION = '2026.11.0';

/** The two launch locales an event may be filed under (`C-001`). */
export type SubmitLocale = 'en-NG' | 'yo-NG';

/** Where this module reports its own failures. No payload, no person. */
const logger: Logger = createJsonLogger({ service: 'web' });

/**
 * The analytics failure reporter (`C-089`). A low-criticality path: the write stands whatever this
 * says, and the line carries a lifecycle and a cause rather than a property value or a person.
 */
const analyticsReporter: TelemetryReporter = {
  report(failure) {
    switch (failure.kind) {
      case 'REJECTED':
        logger.warn('analytics_event_rejected', {
          code: failure.code,
          cause: failure.cause,
          fields: failure.fields,
        });
        return;
      case 'QUEUE_FULL':
        logger.warn('analytics_buffer_full', { droppedEventId: failure.droppedEventId });
        return;
      case 'NOT_STORED':
        logger.warn('analytics_store_unavailable', { cause: failure.cause });
        return;
    }
  },
};

/** Everything the submission surface receives from the composition root. */
export interface SubmissionRuntime {
  readonly platform: Platform;
  readonly database: DatabaseHandle;
}

let cached: Promise<SubmissionRuntime> | null = null;

/**
 * The process-wide bundle.
 *
 * The platform and database handle are the identity bundle's own objects, so this screen never opens
 * a second Redis or PostgreSQL client. A construction failure throws, which is the configured boot
 * behaviour: a missing service is a failed request, never a silently degraded provider.
 */
export function getSubmissionRuntime(): Promise<SubmissionRuntime> {
  cached ??= (async () => {
    const identity = await getMyRecordRuntime();
    return { platform: identity.platform, database: identity.database };
  })();
  return cached;
}

/** The member the screen acts for, or the state that stops it. */
export type SubmissionSession =
  | { readonly kind: 'member'; readonly token: string; readonly member: SessionMemberProjection }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'degraded' };

/**
 * Resolves the signed-in member the form acts for.
 *
 * A signed-out visitor is sent to registration before the form accepts text
 * (`screens/06-submission-form.md` Edge Cases); a store that cannot answer is the error state, not a
 * signed-out verdict.
 */
export async function resolveSubmitSession(token: string | null): Promise<SubmissionSession> {
  if (token === null || token === '') return { kind: 'signed-out' };
  try {
    const session = await resolveMyRecordSession(token);
    if (session.kind === 'degraded') return { kind: 'degraded' };
    if (session.kind !== 'member') return { kind: 'signed-out' };
    return { kind: 'member', token, member: session.member };
  } catch {
    return { kind: 'degraded' };
  }
}

/** The ward's name for the header label, or `null` when it cannot be read. */
export async function readWardName(wardId: string | undefined): Promise<string | null> {
  return readRecordWardName(wardId);
}

/** One draft the page may show: the resident's own, unexpired copy, or why it is not shown. */
export interface MemberDraftReading {
  readonly draft: SubmissionDraft | null;
  /** The draft identifier named a row that is gone, another member's, or past thirty days. */
  readonly expired: boolean;
  /** The store did not answer; the form still works, but the draft is not shown. */
  readonly failed: boolean;
}

/**
 * Reads the draft the browser's cookie names (`C-012`).
 *
 * A draft is private from the moment it is written: a row owned by another member reads exactly like
 * an expired one, so the page cannot become an ownership oracle. The repository read is the only
 * query this page opens, and it returns the row without widening it.
 */
export async function readMemberDraft(
  runtime: SubmissionRuntime,
  memberId: string,
  draftId: string,
): Promise<MemberDraftReading> {
  let draft: SubmissionDraft | null;
  try {
    draft = await createSubmissionDraftRepository(runtime.database.db).findById(draftId);
  } catch {
    return { draft: null, expired: false, failed: true };
  }
  if (draft === null || draft.authorId !== memberId) {
    return { draft: null, expired: true, failed: false };
  }
  const at = toIsoSeconds(runtime.platform.clock.now());
  if (isDraftExpired(draft.expiresAt, at)) return { draft: null, expired: true, failed: false };
  return { draft, expired: false, failed: false };
}

/**
 * Whether the Similar Submission sheet may open (`C-069`, `release.md`).
 *
 * The stored flag row decides, not the environment default and not a cache. A store that cannot
 * answer reads as off, so the safe failure is the direct publication path.
 */
export async function similarSuggestionsEnabled(database: DatabaseHandle): Promise<boolean> {
  return isFeatureFlagEnabled(
    { flags: createFeatureFlagRepository(database.db) },
    'similar_submission_suggestions',
  );
}

/**
 * The per-account and per-ward caps `NFR-027` requires.
 *
 * `NFR-027` fixes the requirement but no numbers, and the operator's bucket list in
 * `packages/platform` has no submission or backing bucket yet. These are the values this deployable
 * applies over the platform's own configured window; the move into operator configuration is
 * reported to the coordinator rather than invented silently in a second place.
 */
const DAILY_CAPS: Readonly<Record<string, number>> = {
  submission_publish: 10,
  submission_publish_ward: 60,
  backing_create: 60,
  backing_create_ward: 300,
};

/** One day, the window the screen's "today" wording promises. */
const RATE_WINDOW_SECONDS = 24 * 60 * 60;

/** A `C-001`-safe limiter over the platform cache: the subject is digested, never stored raw. */
function createSubmissionRateLimits(platform: Platform): SubmissionRateLimitPort {
  return {
    async consume(input) {
      const cap = DAILY_CAPS[input.bucket];
      if (cap === undefined) {
        throw new Error(`no submission rate-limit cap is configured for "${input.bucket}"`);
      }
      const now = platform.clock.now().getTime();
      const windowMs = RATE_WINDOW_SECONDS * 1000;
      const windowIndex = Math.floor(now / windowMs);
      const digest = createHash('sha256')
        .update(`${input.subject.kind}:${input.subject.value}`)
        .digest('hex')
        .slice(0, 32);
      const count = await platform.cache.increment(
        `odp:submission-limit:${input.bucket}:${digest}:${windowIndex}`,
        RATE_WINDOW_SECONDS * 2,
      );
      const allowed = count <= cap;
      return {
        allowed,
        retryAfterSeconds: allowed
          ? 0
          : Math.max(1, Math.ceil(((windowIndex + 1) * windowMs - now) / 1000)),
      };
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

/** Reads a member through the accounts repository into the narrow shape a submission needs. */
function createSubmissionMembers(executor: Executor): SubmissionMemberPort {
  const members = createMemberRepository(executor);
  return {
    async get(memberId): Promise<SubmissionMemberState | null> {
      const member = await members.get(memberId);
      if (member === null) return null;
      return {
        id: member.id,
        ...(member.wardId === undefined ? {} : { wardId: member.wardId }),
        wardStatus: member.wardStatus,
        displayName: member.displayName,
        locale: member.locale,
        deleted: member.deletedAt !== undefined,
      };
    },
  };
}

/** The dispatcher one member's request writes through (`C-089`). */
function createDispatcher(
  executor: Executor,
  platform: Platform,
  memberId: string,
  locale: SubmitLocale,
  correlationId: string | undefined,
): TelemetryDispatcher {
  return createTelemetryDispatcher({
    context: {
      // The member cookie's token is a credential and never leaves the transport; the event gets an
      // event-scoped identifier, and funnels join on the stable pseudonymous `user_id` instead.
      sessionId: platform.ids.next('ses'),
      userId: analyticsUserIdFor(memberId),
      anonymousId: null,
      locale,
      ...(correlationId === undefined ? {} : { correlationId }),
    },
    sink: createDurableAnalyticsSink(createAnalyticsEventRepository(executor)),
    clock: platform.clock,
    identifiers: platform.ids,
    appVersion: APP_VERSION,
    reporter: analyticsReporter,
  });
}

/** Hands one submission event to the typed dispatcher (`EVT-010`, `EVT-012`, `EVT-013`). */
async function emitSubmissionEvent(
  dispatcher: TelemetryDispatcher,
  event: SubmissionAnalyticsEvent,
): Promise<void> {
  switch (event.name) {
    case 'submission_drafted':
      await dispatcher.emit('submission_drafted', event.properties);
      return;
    case 'submission_published':
      await dispatcher.emit('submission_published', event.properties);
      return;
    case 'submission_publish_failed':
      await dispatcher.emit('submission_publish_failed', event.properties);
      return;
    default: {
      const unreachable: never = event;
      void unreachable;
    }
  }
}

/** Hands one backing event to the typed dispatcher (`EVT-015` to `EVT-017`). */
async function emitBackingEvent(
  dispatcher: TelemetryDispatcher,
  event: BackingAnalyticsEvent,
): Promise<void> {
  switch (event.name) {
    case 'backing_recorded':
      await dispatcher.emit('backing_recorded', event.properties);
      return;
    case 'backing_withdrawn':
      await dispatcher.emit('backing_withdrawn', event.properties);
      return;
    case 'backing_voided':
      await dispatcher.emit('backing_voided', event.properties);
      return;
    default: {
      const unreachable: never = event;
      void unreachable;
    }
  }
}

/** The submission ports bound to one executor (the shared client or an open transaction). */
export function buildSubmissionPorts(
  executor: Executor,
  platform: Platform,
  memberId: string,
  locale: SubmitLocale,
  correlationId?: string,
): SubmissionPorts {
  const dispatcher = createDispatcher(executor, platform, memberId, locale, correlationId);
  const submissions = createSubmissionRepository(executor);
  const analytics: SubmissionAnalyticsPort = {
    async emit(event) {
      await emitSubmissionEvent(dispatcher, event);
    },
  };
  return {
    members: createSubmissionMembers(executor),
    drafts: createSubmissionDraftRepository(executor),
    submissions,
    records: submissions,
    search: createSubmissionSearchRepository(executor),
    legalHolds: submissions,
    commitments: submissions,
    idempotency: createSubmissionIdempotencyRepository(executor),
    rateLimits: createSubmissionRateLimits(platform),
    queuedWrites: QUEUE_REFUSAL,
    audit: createAuditEventRepository(executor),
    analytics,
    clock: platform.clock,
    identifiers: platform.ids,
  };
}

/** The backing ports bound to one executor (`C-017`). */
export function buildBackingPorts(
  executor: Executor,
  platform: Platform,
  memberId: string,
  locale: SubmitLocale,
  correlationId?: string,
): BackingPorts {
  const dispatcher = createDispatcher(executor, platform, memberId, locale, correlationId);
  const analytics: BackingAnalyticsPort = {
    async emit(event) {
      await emitBackingEvent(dispatcher, event);
    },
  };
  return {
    members: createMemberRepository(executor),
    submissions: createSubmissionRepository(executor),
    backings: createBackingRepository(executor),
    idempotency: createSubmissionIdempotencyRepository(executor),
    rateLimits: createSubmissionRateLimits(platform),
    queuedWrites: QUEUE_REFUSAL,
    audit: createAuditEventRepository(executor),
    analytics,
    clock: platform.clock,
    identifiers: platform.ids,
  };
}

/**
 * Emits one event the form owns directly: the sheet shown, the choice recorded, and the model
 * suggestion accepted or rejected (`EVT-011`, `EVT-014`, `EVT-039`, `EVT-040`).
 *
 * These are not the submission module's events: the sheet is the screen's, and the choice is recorded
 * here because the publication action is where the author's decision is known.
 */
export async function emitFormEvent(
  runtime: SubmissionRuntime,
  memberId: string,
  locale: SubmitLocale,
  correlationId: string | undefined,
  event:
    | {
        readonly name: 'similar_submission_shown';
        readonly properties: { readonly candidate_count: number; readonly top_similarity_band: string };
      }
    | {
        readonly name: 'duplicate_choice_recorded';
        readonly properties: { readonly choice: 'backed' | 'continued' };
      }
    | {
        readonly name: 'model_suggestion_accepted';
        readonly properties: { readonly capability: 'similar_submission'; readonly rank: number };
      }
    | {
        readonly name: 'model_suggestion_rejected';
        readonly properties: { readonly capability: 'similar_submission' };
      },
): Promise<void> {
  const dispatcher = createDispatcher(
    runtime.database.db,
    runtime.platform,
    memberId,
    locale,
    correlationId,
  );
  switch (event.name) {
    case 'similar_submission_shown':
      await dispatcher.emit('similar_submission_shown', event.properties);
      return;
    case 'duplicate_choice_recorded':
      await dispatcher.emit('duplicate_choice_recorded', event.properties);
      return;
    case 'model_suggestion_accepted':
      await dispatcher.emit('model_suggestion_accepted', event.properties);
      return;
    case 'model_suggestion_rejected':
      await dispatcher.emit('model_suggestion_rejected', event.properties);
      return;
  }
}

/** The similarity band `EVT-011` records, from the top candidate's score (`C-079`). */
export function similarityBand(score: number): string {
  if (score >= 0.9) return 'very_close';
  if (score >= 0.7) return 'close';
  if (score >= 0.5) return 'related';
  return 'distant';
}
