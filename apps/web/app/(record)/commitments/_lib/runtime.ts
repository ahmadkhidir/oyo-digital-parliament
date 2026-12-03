/**
 * The record reads' runtime seam (`C-024`, `C-025`, `C-038`; `FEAT-007`, `FEAT-008`).
 *
 * The Record Home, the Commitment Register and the Public Ledger read the same three public
 * projections, so they compose one bundle here and hand each read to the domain's own use case:
 * nothing in these routes opens a query, and no figure is computed in the web layer. The bundle is
 * the identity composition's platform and database handle, so the deployable keeps one pool and one
 * Redis connection, and the reporting repository satisfies every port the three reads declare.
 *
 * `C-038` is composed into the bundle because the contract's port is part of the reporting read
 * surface, but no screen in this slice renders a search field: the contract's own transport is the
 * `/api/search` route handler, owned by its own task.
 *
 * The ward reference is read for the register's and the ledger's ward filter. It is paged through
 * `C-009` until the cursor runs out, because a filter that hid wards with no commitments would hide
 * exactly the absence the register exists to show (`screens/08-commitment-register.md`, Edge Cases).
 */
import {
  createAnalyticsEventRepository,
  createAuditEventRepository,
  createCommitmentRepository,
  createDecisionRepository,
  createReportingRepository,
  createSubmissionRepository,
  type DatabaseHandle,
  type Executor,
} from '@odp/db';
import {
  listWards,
  readCommitmentRegister,
  readPublicLedger,
  searchSubmissions,
  type CommitmentAnalyticsPort,
  type CommitmentPorts,
  type CommitmentRegisterRow,
  type PublicLedgerEntry,
  type ReadCommitmentRegisterInput,
  type ReadCommitmentRegisterResult,
  type ReadPublicLedgerInput,
  type ReadPublicLedgerResult,
  type ReportingFailure,
  type ReportingPorts,
  type SearchSubmissionsInput,
  type SearchSubmissionsResult,
} from '@odp/domain';
import type { Platform } from '@odp/platform';
import {
  NO_MEDIA_INDICATOR,
  mediaIndicatorForSubmission,
  readSubmissionAttachments,
  type MediaIndicator,
} from '../../../../lib/format/media-indicator.tsx';
import type { LaunchLocale } from '../../../../messages';
import { recordReadCacheFor } from '../../../../lib/cache/reporting-read-cache';
import { getMemberDependencies } from '../../../../lib/identity/ports';
import { presentedStaffSessionToken } from '../../../../lib/staff-session/cookies';
import { readStaffAccess } from '../../../../lib/staff-session/session';
import { createDurableAnalyticsSink, createTelemetryDispatcher } from '../../../../lib/telemetry';
import { buildWardReadPorts } from '../../../(entry)/join/ward/_lib/runtime';

/** Everything the three record screens receive from the identity composition root. */
export interface RecordRuntime {
  readonly platform: Platform;
  readonly database: DatabaseHandle;
  readonly reporting: ReportingPorts;
}

let cached: Promise<RecordRuntime> | null = null;

/**
 * The process-wide bundle.
 *
 * The platform and the database handle are the identity bundle's own objects. A construction
 * failure throws, which is the configured boot behaviour: a missing service is a failed request,
 * never a silently degraded provider.
 */
export function getRecordRuntime(): Promise<RecordRuntime> {
  cached ??= (async () => {
    const identity = await getMemberDependencies();
    return {
      platform: identity.platform,
      database: identity.database,
      reporting: buildReportingPorts(identity.database.db, identity.platform),
    };
  })();
  return cached;
}

/**
 * The reporting ports bound to one executor.
 *
 * The read cache is the record's own bundle (`apps/web/lib/cache/reporting-read-cache.ts`): the
 * register and the ledger are cached on the families a commitment change and a decision publication
 * invalidate, and the copy each read returns carries the as-at instant it was read at (`C-075`).
 *
 * @param executor - The shared client, or an open transaction a caller already holds.
 * @param platform - The platform bucket the clock, the cache and its configured expiries come from.
 */
export function buildReportingPorts(executor: Executor, platform: Platform): ReportingPorts {
  const repository = createReportingRepository(executor);
  return {
    registers: repository,
    ledger: repository,
    search: repository,
    wards: repository,
    clock: platform.clock,
    cache: recordReadCacheFor(platform).reporting,
  };
}

/** `C-024` `media`: the indicator `C-024` places on every entry; the domain read does not emit it. */
export interface CommitmentMediaCarrier {
  readonly media: MediaIndicator;
}

/** `C-024` page with each commitment's media indicator added. */
export type CommitmentRegisterPageWithMedia = Omit<
  Extract<ReadCommitmentRegisterResult, { ok: true }>,
  'commitments'
> & {
  readonly commitments: readonly (CommitmentRegisterRow & CommitmentMediaCarrier)[];
};

/** The `C-024` answer with `media`, or the refusal that stopped it. */
export type ReadCommitmentRegisterWithMedia =
  | ({ readonly ok: true } & CommitmentRegisterPageWithMedia)
  | ReportingFailure;

/** `C-025` page with each entry's media indicator added. */
export type PublicLedgerPageWithMedia = Omit<
  Extract<ReadPublicLedgerResult, { ok: true }>,
  'entries'
> & {
  readonly entries: readonly (PublicLedgerEntry & CommitmentMediaCarrier)[];
};

/** The `C-025` answer with `media`, or the refusal that stopped it. */
export type ReadPublicLedgerWithMedia =
  | ({ readonly ok: true } & PublicLedgerPageWithMedia)
  | ReportingFailure;

/**
 * Reads one page of the commitment register, through `C-024`, and adds each commitment's `media`
 * indicator (`C-024`): kinds `image`/`video`, never a path, a filename, a byte count or personal
 * data. A withheld or withdrawn-to-private submission carries no indicator.
 */
export async function readRegister(
  runtime: RecordRuntime,
  input: ReadCommitmentRegisterInput,
): Promise<ReadCommitmentRegisterWithMedia> {
  const result = await readCommitmentRegister({ kind: 'public' }, runtime.reporting, input);
  if (!result.ok) return result;
  const executor = runtime.database.db;
  const submissions = createSubmissionRepository(executor);
  const commitments = await Promise.all(
    result.commitments.map(async (row): Promise<CommitmentRegisterRow & CommitmentMediaCarrier> => {
      let media: MediaIndicator = NO_MEDIA_INDICATOR;
      try {
        const submission = await submissions.findByReference(row.reference);
        if (submission !== null) {
          const attachments = await readSubmissionAttachments(executor, submission.id);
          media = mediaIndicatorForSubmission(submission.status, attachments);
        }
      } catch {
        // The indicator is an extra fact; a store that cannot answer adds none, never fails the read.
        media = NO_MEDIA_INDICATOR;
      }
      return { ...row, media };
    }),
  );
  return { ...result, commitments };
}

/**
 * Reads one page of the public ledger, through `C-025`, and adds each entry's `media` indicator
 * (`C-025`). A withheld entry carries `present:false` and no kinds, because its media is private
 * with the record; the ledger serves no media on any entry.
 */
export async function readLedger(
  runtime: RecordRuntime,
  input: ReadPublicLedgerInput,
): Promise<ReadPublicLedgerWithMedia> {
  const result = await readPublicLedger({ kind: 'public' }, runtime.reporting, input);
  if (!result.ok) return result;
  const executor = runtime.database.db;
  const submissions = createSubmissionRepository(executor);
  const entries = await Promise.all(
    result.entries.map(async (entry): Promise<PublicLedgerEntry & CommitmentMediaCarrier> => {
      let media: MediaIndicator = NO_MEDIA_INDICATOR;
      try {
        // A withheld entry carries no media and no indicator (`screens/09`, `C-025`).
        if (entry.outcomeLabel !== 'withheld') {
          const submission = await submissions.findByReference(entry.reference);
          if (submission !== null) {
            const attachments = await readSubmissionAttachments(executor, submission.id);
            media = mediaIndicatorForSubmission(submission.status, attachments);
          }
        }
      } catch {
        media = NO_MEDIA_INDICATOR;
      }
      return { ...entry, media };
    }),
  );
  return { ...result, entries };
}

/**
 * One page of in-product search, through `C-038`.
 *
 * The read is public and answers a degraded index as a success with no results and a ward fallback,
 * so the Record Home can offer the ward list instead of an error (`NFR-009`).
 */
export function readSearch(
  runtime: RecordRuntime,
  input: SearchSubmissionsInput,
): Promise<SearchSubmissionsResult> {
  return searchSubmissions({ kind: 'public' }, runtime.reporting, input);
}

/** One ward a filter may name. */
export interface WardChoice {
  readonly id: string;
  readonly name: string;
}

/** The two lists the register's and the ledger's ward filter selects offer. */
export interface WardFilterChoices {
  readonly wards: readonly WardChoice[];
  /** The local government areas the reference holds, in the reference's own order. */
  readonly areas: readonly string[];
}

/** The page size the ward reference is walked in (`C-009`: default 20, maximum 50). */
const WARD_PAGE_LIMIT = 50;

/**
 * How many pages of the ward reference a filter walks before it stops.
 *
 * Oyo State's reference is far below this bound; the cap exists so a store that answered with a
 * cursor that never closes cannot hold a page open. A truncated list is still usable, because the
 * register's other filters do not depend on it.
 */
const WARD_PAGE_CAP = 24;

/** The reference could not be walked; thrown inside the cached read so no partial list is kept. */
class WardReferenceUnavailable extends Error {
  constructor() {
    super('the ward reference could not be read');
    this.name = 'WardReferenceUnavailable';
  }
}

/**
 * Walks the whole ward reference for a filter's select.
 *
 * Every ward is listed, including wards with no commitments: the screen requires their absence to be
 * visible rather than hidden behind a short list. The caller renders the "every ward" choice itself.
 *
 * @param runtime - The process-wide bundle.
 * @throws WardReferenceUnavailable when the reference cannot answer, so a failed walk is never cached.
 */
async function walkWardReference(runtime: RecordRuntime): Promise<WardFilterChoices> {
  const { wards } = buildWardReadPorts(runtime.database);
  const choices: WardChoice[] = [];
  const areas = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < WARD_PAGE_CAP; page += 1) {
    let result: Awaited<ReturnType<typeof listWards>>;
    try {
      result = await listWards(
        { kind: 'public' },
        { wards },
        { limit: WARD_PAGE_LIMIT, ...(cursor === undefined ? {} : { cursor }) },
      );
    } catch {
      throw new WardReferenceUnavailable();
    }
    if (!result.ok) throw new WardReferenceUnavailable();
    for (const ward of result.wards) {
      choices.push({ id: ward.id, name: ward.name });
      areas.add(ward.localGovernmentArea);
    }
    if (result.nextCursor === null) return { wards: choices, areas: [...areas] };
    cursor = result.nextCursor;
  }
  return { wards: choices, areas: [...areas] };
}

/**
 * Reads the ward reference for a filter's select, through the record's read cache.
 *
 * The walk is one reference read repeated per page of wards, so it is the most expensive per-request
 * query a public page performs; it is cached as one whole-family copy and rebuilt only when the
 * configured expiry runs out (`C-009`, `C-075`).
 *
 * @param runtime - The process-wide bundle.
 */
export async function listWardChoices(
  runtime: RecordRuntime,
): Promise<{ readonly ok: true; readonly choices: WardFilterChoices } | { readonly ok: false }> {
  try {
    const choices = await recordReadCacheFor(runtime.platform).wardChoices(() =>
      walkWardReference(runtime),
    );
    return { ok: true, choices };
  } catch (error) {
    if (error instanceof WardReferenceUnavailable) return { ok: false };
    throw error;
  }
}

/**
 * The response-staff identity behind the register's Staff mode (`screens/08`, `C-045`, `C-092`).
 *
 * Only a satisfied staff session holding the response role reaches the status controls. A signed-out
 * visitor, a signed-in member, a colleague in another role and an unreachable session store all
 * answer `null`, which is the screen's No permission state: the register as everyone else reads it.
 * The page renders a boolean, never a staff name, and the action re-resolves the same fact at its own
 * boundary rather than trusting the rendered control.
 *
 * `NFR-026` makes the member's browser the member's: `readStaffAccess` ignores a staff credential
 * left beside a live member session, so this answers `null` for that browser too and the register
 * renders the member's own view with no staff control (`user-flow.md` Authentication Gate).
 */
export async function resolveRegisterStaff(): Promise<{ readonly staffId: string } | null> {
  // The cookie read is the cheap check: a public read with no staff cookie never composes the staff
  // console's bundle or touches its session store.
  if ((await presentedStaffSessionToken()) === null) return null;
  try {
    const access = await readStaffAccess();
    return access.kind === 'ready' && access.staff.role === 'response_staff'
      ? { staffId: access.staff.id }
      : null;
  } catch {
    return null;
  }
}

/** The analytics identity prefix `C-089` requires. */
const ANALYTICS_USER_PREFIX = 'usr';

/** A staff identifier in the `C-001` form. */
const STAFF_ID_PATTERN = /^stf_([0-9A-Z]{4,26})$/;

/** The release string every `C-089` envelope carries. */
const APP_VERSION = '2026.11.0';

/**
 * The pseudonymous analytics identity of one staff member.
 *
 * `C-089` types `user_id` as `usr_` while the record names a staff member `stf_`; the convention is
 * to keep the opaque body and change the prefix, exactly as `analyticsUserIdFor` does for members.
 *
 * @param staffId - The `stf_` identifier the commitment module names as the subject.
 */
export function analyticsUserIdForStaff(staffId: string): string {
  const match = STAFF_ID_PATTERN.exec(staffId);
  return match === null ? staffId : `${ANALYTICS_USER_PREFIX}_${match[1]}`;
}

/** What the commitment event adapter needs from the deployable. */
interface CommitmentAnalyticsOptions {
  readonly executor: Executor;
  readonly locale: LaunchLocale;
  readonly clock: { now(): Date };
  readonly identifiers: { next(prefix: string): string };
  readonly correlationId?: string;
}

/**
 * The commitment module's product-event emitter (`EVT-028`, `C-089`).
 *
 * The domain hands over the taxonomy-checked name and properties plus the staff subject; this adapter
 * supplies the clock, the opaque session identifier, the release and the locale, and stores through
 * the durable sink. A refusal or an unreachable store is reported and buffered, never thrown into the
 * status change that produced it (`C-089`).
 */
function createCommitmentAnalytics(options: CommitmentAnalyticsOptions): CommitmentAnalyticsPort {
  const sink = createDurableAnalyticsSink(createAnalyticsEventRepository(options.executor));
  return {
    async emit(event) {
      const dispatcher = createTelemetryDispatcher({
        context: {
          // `C-089` requires a `session_id`; the staff session token is a credential and never leaves
          // the transport, so the event carries an opaque identifier minted for it.
          sessionId: options.identifiers.next('ses'),
          userId: analyticsUserIdForStaff(event.subject.staffId),
          anonymousId: null,
          locale: options.locale,
          ...(options.correlationId === undefined ? {} : { correlationId: options.correlationId }),
        },
        sink,
        clock: options.clock,
        identifiers: options.identifiers,
        appVersion: APP_VERSION,
      });
      await dispatcher.emit('commitment_status_changed', event.properties);
    },
  };
}

/**
 * The port bundle one commitment status change receives (`C-045`, `C-074`).
 *
 * The commitment repository is the register's own; the live decision and the case it reads come from
 * the same repository, and the durable idempotency store is the decision surface's implementation of
 * the same `(key, fingerprint, result)` contract `C-001` fixes. The audit append, the cache
 * invalidator, the clock and the identifier factory are the deployable's one instance of each, so the
 * write opens no second pool and no second Redis connection.
 *
 * @param runtime - The process-wide bundle.
 * @param locale - The locale the product event is filed under.
 * @param correlationId - The request identifier the audit row carries.
 */
export function commitmentPortsFor(
  runtime: RecordRuntime,
  locale: LaunchLocale,
  correlationId: string,
): CommitmentPorts {
  const commitments = createCommitmentRepository(runtime.database.db);
  return {
    commitments,
    decisions: commitments,
    cases: commitments,
    idempotency: createDecisionRepository(runtime.database.db),
    cache: runtime.platform.cacheInvalidation,
    audit: createAuditEventRepository(runtime.database.db),
    analytics: createCommitmentAnalytics({
      executor: runtime.database.db,
      locale,
      clock: runtime.platform.clock,
      identifiers: runtime.platform.ids,
      correlationId,
    }),
    clock: runtime.platform.clock,
    identifiers: runtime.platform.ids,
  };
}
