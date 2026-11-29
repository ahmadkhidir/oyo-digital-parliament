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
import { createReportingRepository, type DatabaseHandle, type Executor } from '@odp/db';
import {
  listWards,
  readCommitmentRegister,
  readPublicLedger,
  searchSubmissions,
  type ReadCommitmentRegisterInput,
  type ReadCommitmentRegisterResult,
  type ReadPublicLedgerInput,
  type ReadPublicLedgerResult,
  type ReportingPorts,
  type SearchSubmissionsInput,
  type SearchSubmissionsResult,
} from '@odp/domain';
import type { Platform } from '@odp/platform';
import { getMemberDependencies } from '../../../../lib/identity/ports';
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
 * @param executor - The shared client, or an open transaction a caller already holds.
 * @param platform - The platform bucket the clock comes from.
 */
export function buildReportingPorts(executor: Executor, platform: Platform): ReportingPorts {
  const repository = createReportingRepository(executor);
  return {
    registers: repository,
    ledger: repository,
    search: repository,
    wards: repository,
    clock: platform.clock,
  };
}

/** One page of the commitment register, through `C-024`. */
export function readRegister(
  runtime: RecordRuntime,
  input: ReadCommitmentRegisterInput,
): Promise<ReadCommitmentRegisterResult> {
  return readCommitmentRegister({ kind: 'public' }, runtime.reporting, input);
}

/** One page of the public ledger, through `C-025`. */
export function readLedger(
  runtime: RecordRuntime,
  input: ReadPublicLedgerInput,
): Promise<ReadPublicLedgerResult> {
  return readPublicLedger({ kind: 'public' }, runtime.reporting, input);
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

/**
 * Reads the ward reference for a filter's select.
 *
 * Every ward is listed, including wards with no commitments: the screen requires their absence to be
 * visible rather than hidden behind a short list. The caller renders the "every ward" choice itself.
 *
 * @param runtime - The process-wide bundle.
 */
export async function listWardChoices(
  runtime: RecordRuntime,
): Promise<{ readonly ok: true; readonly choices: WardFilterChoices } | { readonly ok: false }> {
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
      return { ok: false };
    }
    if (!result.ok) return { ok: false };
    for (const ward of result.wards) {
      choices.push({ id: ward.id, name: ward.name });
      areas.add(ward.localGovernmentArea);
    }
    if (result.nextCursor === null) {
      return { ok: true, choices: { wards: choices, areas: [...areas] } };
    }
    cursor = result.nextCursor;
  }
  return { ok: true, choices: { wards: choices, areas: [...areas] } };
}
