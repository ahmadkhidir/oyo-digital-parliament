/**
 * The decision queue and composer runtime (`C-040` to `C-044`, `screens/15-decision-queue.md`,
 * `screens/16-decision-composer.md`).
 *
 * The pages compose this bundle once per process and hand each read or write to the domain's own use
 * case; no page opens a query of its own. Every decision port is the one repository that writes
 * `Decision`, `DecisionDraft`, `Commitment` and their idempotency records, so a publication and the
 * reservation it consumes stay one unit of work. The outbound queue, the audit log, the cache
 * invalidator, the clock and the identifier factory come from the same objects the rest of the staff
 * console uses, so this screen never opens a second pool or a second Redis connection.
 */
import {
  createAuditEventRepository,
  createBackingRepository,
  createDecisionRepository,
  createOutboundNotificationRepository,
  createSubmissionRepository,
  createWardRepository,
  type DatabaseHandle,
} from '@odp/db';
import {
  type DecisionCaller,
  type DecisionPorts,
  type DecisionQueueRead,
  type DecisionQueueState,
  type ReadDecisionQueueResult,
  readDecisionQueue,
  toIsoSeconds,
} from '@odp/domain';
import type { Platform } from '@odp/platform';
import type { LaunchLocale } from '../../../../../messages';
import { getStaffAdminDependencies } from '../../../../../lib/staff-session/deps';
import { createDecisionAnalytics } from './analytics';

/** Everything a decision screen composes once per process. */
export interface DecisionRuntime {
  readonly platform: Platform;
  readonly database: DatabaseHandle;
  readonly decisions: ReturnType<typeof createDecisionRepository>;
  readonly submissions: ReturnType<typeof createSubmissionRepository>;
  readonly backing: ReturnType<typeof createBackingRepository>;
  readonly wards: ReturnType<typeof createWardRepository>;
  readonly audit: ReturnType<typeof createAuditEventRepository>;
  readonly notices: ReturnType<typeof createOutboundNotificationRepository>;
}

let cached: Promise<DecisionRuntime> | null = null;

/** The process-wide bundle, built from the staff console's own objects. */
export function getDecisionRuntime(): Promise<DecisionRuntime> {
  cached ??= (async () => {
    const dependencies = await getStaffAdminDependencies();
    return {
      platform: dependencies.platform,
      database: dependencies.database,
      decisions: createDecisionRepository(dependencies.database.db),
      submissions: createSubmissionRepository(dependencies.database.db),
      backing: createBackingRepository(dependencies.database.db),
      wards: createWardRepository(dependencies.database.db),
      audit: createAuditEventRepository(dependencies.database.db),
      notices: createOutboundNotificationRepository(dependencies.database.db),
    };
  })();
  return cached;
}

/**
 * The port bundle one decision read or write receives.
 *
 * The caller carries its own correlation identifier into every audit row; this bundle needs only the
 * effects the use cases reach.
 *
 * @param runtime - The process-wide bundle.
 * @param locale - The locale the product event is filed under.
 */
export function decisionPortsFor(
  runtime: DecisionRuntime,
  locale: LaunchLocale,
): DecisionPorts {
  return {
    cases: runtime.decisions,
    drafts: runtime.decisions,
    decisions: runtime.decisions,
    commitments: runtime.decisions,
    queue: runtime.decisions,
    idempotency: runtime.decisions,
    notices: runtime.notices,
    cache: runtime.platform.cacheInvalidation,
    audit: runtime.audit,
    analytics: createDecisionAnalytics({
      executor: runtime.database.db,
      locale,
      clock: runtime.platform.clock,
      identifiers: runtime.platform.ids,
    }),
    clock: runtime.platform.clock,
    identifiers: runtime.platform.ids,
  };
}

/** The queue's query, as the address or a link carries it. */
export interface DecisionQueueQuery {
  /** `lga:<name>` or `ward:<id>`; absent means every ward. */
  readonly area?: string;
  readonly state?: string;
  readonly cursor?: string;
}

/** One parsed area filter. */
export type DecisionQueueArea =
  | { readonly kind: 'all' }
  | { readonly kind: 'ward'; readonly id: string }
  | { readonly kind: 'localGovernmentArea'; readonly name: string };

/** Parses the screen's single area control into the contract's two filter parameters. */
export function readQueueArea(value: string | undefined): DecisionQueueArea {
  if (value === undefined || value === '') return { kind: 'all' };
  if (value.startsWith('lga:')) {
    const name = value.slice('lga:'.length).trim();
    return name === '' ? { kind: 'all' } : { kind: 'localGovernmentArea', name };
  }
  if (value.startsWith('ward:')) {
    const id = value.slice('ward:'.length).trim();
    return id === '' ? { kind: 'all' } : { kind: 'ward', id };
  }
  return { kind: 'all' };
}

/** The `area` query value an area filter writes back into a link. */
export function areaQueryValue(area: DecisionQueueArea): string | undefined {
  switch (area.kind) {
    case 'all':
      return undefined;
    case 'ward':
      return `ward:${area.id}`;
    case 'localGovernmentArea':
      return `lga:${area.name}`;
  }
}

/** The `C-040` state values this screen accepts. */
const QUEUE_STATES = ['awaiting', 'due', 'overdue', 'decided', 'all'] as const;

/**
 * Reads the queue state from the address; an absent or unknown value is `awaiting`.
 *
 * `awaiting` is the work the queue exists for — every submission that still owes an answer — so it is
 * the state a reader lands on. `all` and `decided` stay reachable from the address as the explicit
 * history view, never as the default.
 */
export function readScreenQueueState(value: string | undefined): DecisionQueueState {
  return (QUEUE_STATES as readonly string[]).includes(value ?? '')
    ? (value as DecisionQueueState)
    : 'awaiting';
}

/**
 * Reads one page of the queue through `C-040`.
 *
 * The read opens on `awaiting` rather than `all`: `C-040`'s `all` lists decided submissions beside
 * the ones still owed, and this screen exists to put the owed work in front of the reader.
 *
 * @param runtime - The process-wide bundle.
 * @param caller - The staff session reading.
 * @param query - The address's filter, state and cursor.
 * @param locale - The locale the request is filed under.
 */
export async function readQueuePage(
  runtime: DecisionRuntime,
  caller: DecisionCaller,
  query: DecisionQueueQuery,
  locale: LaunchLocale,
): Promise<ReadDecisionQueueResult> {
  const area = readQueueArea(query.area);
  const input = {
    state: readScreenQueueState(query.state),
    ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
    ...(area.kind === 'ward' ? { wardId: area.id } : {}),
    ...(area.kind === 'localGovernmentArea' ? { localGovernmentArea: area.name } : {}),
    limit: 20,
  };
  return readDecisionQueue(caller, decisionPortsFor(runtime, locale), input);
}

/** The instant a read is stamped with, in the `C-001` form. */
export function asAtNow(runtime: DecisionRuntime): string {
  return toIsoSeconds(runtime.platform.clock.now());
}

/**
 * The queue read's shape, re-exported for the view builder.
 *
 * `DecisionQueueRead` is the contract's payload; naming it here keeps the page and its tests on the
 * domain's type rather than a second, drifting copy.
 */
export type QueueRead = DecisionQueueRead;
