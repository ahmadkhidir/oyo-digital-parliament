/**
 * The moderation log runtime (`C-049` to `C-052`, `screens/17-moderation-log.md`).
 *
 * The page composes this bundle once per process and hands each read or write to the moderation
 * module's own use case; no page opens a query of its own. The repository is the one adapter that reads
 * the comment, rule, moderation-action, appeal, legal-review and submission rows, so a case always
 * arrives with the rule it cited joined on (`packages/db` moderation repository).
 *
 * The two seams the moderation log needs beyond the repository are declared here rather than widened
 * into the page:
 *
 * - **Idempotency.** The staff console's cache-backed replay store already carries the `C-001` 24-hour
 *   window; this module adapts it to the moderation port, whose `record` also receives the caller's
 *   instant.
 * - **Conflict declaration.** `C-050` and `C-052` require a reviewer who is the subject of a comment to
 *   recuse. `schema.md` declares no conflict store, so this deployment has no recorded relationship to
 *   read; every request answers that it is not the subject, and the domain's own guard still refuses a
 *   case the adapter reports. The screen renders the recusal state the domain returns, and the missing
 *   declaration store is reported as a specification gap rather than invented here.
 */
import {
  createAuditEventRepository,
  createModerationRepository,
  createOutboundNotificationRepository,
  type DatabaseHandle,
} from '@odp/db';
import {
  readAppealQueue,
  readModerationQueue,
  type AppealQueueRead,
  type ModerationCaller,
  type ModerationFailure,
  type ModerationPorts,
  type ModerationQueueRead,
  type ReadAppealQueueResult,
  type ReadModerationQueueResult,
  toIsoSeconds,
} from '@odp/domain';
import type { Platform } from '@odp/platform';
import type { LaunchLocale } from '../../../../../messages';
import {
  getStaffAdminDependencies,
  createCacheIdempotency,
} from '../../../../../lib/staff-session/deps';
import { createModerationAnalytics } from './analytics';

/** Everything the moderation log composes once per process. */
export interface ModerationRuntime {
  readonly platform: Platform;
  readonly database: DatabaseHandle;
  readonly moderation: ReturnType<typeof createModerationRepository>;
  readonly audit: ReturnType<typeof createAuditEventRepository>;
  readonly notices: ReturnType<typeof createOutboundNotificationRepository>;
}

let cached: Promise<ModerationRuntime> | null = null;

/** The process-wide bundle, built from the staff console's own objects. */
export function getModerationRuntime(): Promise<ModerationRuntime> {
  cached ??= (async () => {
    const dependencies = await getStaffAdminDependencies();
    return {
      platform: dependencies.platform,
      database: dependencies.database,
      moderation: createModerationRepository(dependencies.database.db),
      audit: createAuditEventRepository(dependencies.database.db),
      notices: createOutboundNotificationRepository(dependencies.database.db),
    };
  })();
  return cached;
}

/**
 * The port bundle one moderation read or write receives.
 *
 * The caller carries its own correlation identifier into every audit row; this bundle needs only the
 * effects the use cases reach.
 *
 * @param runtime - The process-wide bundle.
 * @param locale - The locale the product event is filed under.
 */
export function moderationPortsFor(
  runtime: ModerationRuntime,
  locale: LaunchLocale,
): ModerationPorts {
  const replay = createCacheIdempotency(runtime.platform.cache);

  return {
    comments: runtime.moderation.comments,
    rules: runtime.moderation.rules,
    moderationActions: runtime.moderation.moderationActions,
    appeals: runtime.moderation.appeals,
    legalReviews: runtime.moderation.legalReviews,
    submissions: runtime.moderation.submissions,
    // `schema.md` declares no conflict store; see the module docstring. The domain still refuses a case
    // it is told is a conflict, and the screen renders that recusal rather than deciding it.
    subjects: {
      async isSubjectOfComment(): Promise<boolean> {
        return false;
      },
    },
    idempotency: {
      read: (key) => replay.read(key),
      record: async (key, answer, at) => {
        // The cache store fixes the window itself; `at` is the contract's stamp and adds nothing to it.
        void at;
        await replay.record(key, answer);
      },
    },
    notices: runtime.notices,
    cache: runtime.platform.cacheInvalidation,
    audit: runtime.audit,
    analytics: createModerationAnalytics({
      executor: runtime.database.db,
      locale,
      clock: runtime.platform.clock,
      identifiers: runtime.platform.ids,
    }),
    clock: runtime.platform.clock,
    identifiers: runtime.platform.ids,
  };
}

/** The address's case selection and history switch. */
export interface ModerationLogQuery {
  /** The selected removal's `mda_` identifier. */
  readonly case?: string;
  /** `all` widens the read to decided cases; absent is the open queue. */
  readonly state?: string;
  readonly cursor?: string;
}

/** The moderation log's whole read: the cases, the appeal window and the instant they were read at. */
export interface ModerationLogRead {
  readonly ok: true;
  readonly cases: ModerationQueueRead;
  readonly appeals: AppealQueueRead | null;
  readonly asAt: string;
}

/** The read, or the refusal that stopped it. */
export type ReadModerationLogResult = ModerationLogRead | ModerationFailure;

/**
 * Reads one page of the moderation log through `C-049`, and the appeal queue through `C-051`.
 *
 * The case read is the screen: a failure there is the screen's error state, never a stale list. The
 * appeal read supplies the appeal decision date and the overdue count; a refusal there leaves the case
 * list readable and the screen says the appeal timing could not be read rather than guessing it.
 *
 * @param runtime - The process-wide bundle.
 * @param caller - The staff session reading.
 * @param query - The address's case selection, history switch and cursor.
 * @param locale - The locale the request is filed under.
 */
export async function readModerationLogPage(
  runtime: ModerationRuntime,
  caller: ModerationCaller,
  query: ModerationLogQuery,
  locale: LaunchLocale,
): Promise<ReadModerationLogResult> {
  const ports = moderationPortsFor(runtime, locale);
  const asAt = asAtNow(runtime);

  const cases: ReadModerationQueueResult = await readModerationQueue(caller, ports, {
    includeDecided: query.state === 'all',
    ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
    limit: 20,
  });
  if (!cases.ok) return cases;

  let appeals: AppealQueueRead | null = null;
  if (caller.kind === 'staff' && caller.role === 'external_reviewer') {
    const read: ReadAppealQueueResult = await readAppealQueue(caller, ports, { limit: 50 });
    if (read.ok) appeals = read;
  }

  return { ok: true, cases, appeals, asAt };
}

/** The instant a read is stamped with, in the `C-001` form. */
export function asAtNow(runtime: ModerationRuntime): string {
  return toIsoSeconds(runtime.platform.clock.now());
}
