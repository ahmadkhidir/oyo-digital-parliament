/**
 * The legal review runtime (`C-053`, `C-054`; `screens/18-legal-review.md`).
 *
 * The page composes this bundle once per process and hands each read or write to the legal module's own
 * use case; no page opens a query of its own. The repository is the one adapter that joins the held
 * submission or comment, its review and the requester's display name, so a case always arrives with the
 * text and the reason it was raised (`packages/db` legal repository).
 *
 * Three facts the legal module takes as declared ports have no store this deployment can read:
 *
 * - **Reviewer availability.** `schema.md` declares no duty roster, so the reviewer reading the queue is
 *   the availability: a legal reviewer is signed in and working their own queue. The screen's
 *   "no reviewer available" state still renders whatever the port answers, and the adapter reports the
 *   absent roster rather than inventing one (`doc-gap` #375).
 * - **The defamation claim and the director's approval.** `schema.md` records neither the claim type nor
 *   an approval on `LegalReview`; both are declared facts, and this deployment holds neither
 *   (`doc-gap` #375 item 2).
 * - **The author's outcome notice.** `C-076`'s frozen template set carries no legal-outcome template, so
 *   the notice cannot be enqueued until the specification adds one (`doc-gap` #375 item 3). The port
 *   answers that nothing was queued; the decision itself never depends on it (`C-054`).
 */
import {
  createAuditEventRepository,
  createLegalReviewRepository,
  type DatabaseHandle,
  type LegalReviewRepository,
} from '@odp/db';
import {
  readLegalReviewQueue,
  toIsoSeconds,
  type LegalCaller,
  type LegalFailure,
  type LegalPorts,
  type LegalQueueRead,
  type ReadLegalReviewQueueResult,
} from '@odp/domain';
import type { Platform } from '@odp/platform';
import type { LaunchLocale } from '../../../../../messages';
import { createCacheIdempotency, getStaffAdminDependencies } from '../../../../../lib/staff-session/deps';
import { createLegalAnalytics } from './analytics';

/** Everything the legal review screen composes once per process. */
export interface LegalRuntime {
  readonly platform: Platform;
  readonly database: DatabaseHandle;
  readonly legal: LegalReviewRepository;
  readonly audit: ReturnType<typeof createAuditEventRepository>;
}

let cached: Promise<LegalRuntime> | null = null;

/** The process-wide bundle, built from the staff console's own objects. */
export function getLegalRuntime(): Promise<LegalRuntime> {
  cached ??= (async () => {
    const dependencies = await getStaffAdminDependencies();
    return {
      platform: dependencies.platform,
      database: dependencies.database,
      legal: createLegalReviewRepository(dependencies.database.db),
      audit: createAuditEventRepository(dependencies.database.db),
    };
  })();
  return cached;
}

/**
 * The port bundle one legal read or write receives.
 *
 * The caller carries its own correlation identifier into the audit row; this bundle needs only the
 * effects the use cases reach.
 *
 * @param runtime - The process-wide bundle.
 * @param locale - The locale the product event is filed under.
 */
export function legalPortsFor(runtime: LegalRuntime, locale: LaunchLocale): LegalPorts {
  const replay = createCacheIdempotency(runtime.platform.cache);

  return {
    legalReviews: runtime.legal.legalReviews,
    submissions: runtime.legal.submissions,
    comments: runtime.legal.comments,
    // The reviewer reading the queue is on duty; no duty roster is declared (module docstring).
    reviewers: {
      async isAvailable(): Promise<boolean> {
        return true;
      },
    },
    // `schema.md` records no claim type and no director approval; see the module docstring.
    claims: {
      async isDefamationClaim(): Promise<boolean> {
        return false;
      },
      async hasDirectorApproval(): Promise<boolean> {
        return false;
      },
    },
    rateLimits: runtime.platform.sessions.rateLimits,
    // `C-076` carries no legal-outcome template yet; see the module docstring.
    notices: {
      async notifyOutcome() {
        return { queued: false as const, channel: 'in_product' as const };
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
    cache: runtime.platform.cacheInvalidation,
    audit: runtime.audit,
    analytics: createLegalAnalytics({
      executor: runtime.database.db,
      locale,
      clock: runtime.platform.clock,
      identifiers: runtime.platform.ids,
    }),
    clock: runtime.platform.clock,
    identifiers: runtime.platform.ids,
  };
}

/** The address's status filter, case selection and cursor. */
export interface LegalQueueQuery {
  /** `open`, `cleared`, `withheld` or `takedown`; absent is the open queue. */
  readonly status?: string;
  readonly case?: string;
  readonly cursor?: string;
}

/** The legal queue's whole read: the cases and the instant they were read at. */
export interface LegalQueuePageRead {
  readonly ok: true;
  readonly queue: LegalQueueRead;
  readonly asAt: string;
}

/** The read, or the refusal that stopped it. */
export type ReadLegalQueuePageResult = LegalQueuePageRead | LegalFailure;

/**
 * Reads one page of the legal review queue through `C-053`.
 *
 * A refusal is the screen's error state: a case is never shown without the reason it was raised.
 *
 * @param runtime - The process-wide bundle.
 * @param caller - The legal reviewer's staff session.
 * @param query - The address's status filter and cursor.
 * @param locale - The locale the request is filed under.
 */
export async function readLegalQueuePage(
  runtime: LegalRuntime,
  caller: LegalCaller,
  query: LegalQueueQuery,
  locale: LaunchLocale,
): Promise<ReadLegalQueuePageResult> {
  const ports = legalPortsFor(runtime, locale);
  const asAt = toIsoSeconds(runtime.platform.clock.now());

  const read: ReadLegalReviewQueueResult = await readLegalReviewQueue(caller, ports, {
    ...(query.status === undefined ? {} : { status: query.status }),
    ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
    limit: 20,
  });
  if (!read.ok) return read;

  return { ok: true, queue: read, asAt };
}
