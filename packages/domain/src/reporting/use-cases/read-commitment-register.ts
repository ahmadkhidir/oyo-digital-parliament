/**
 * Reading the commitment register (`C-024`; `FEAT-007`, `NFR-001`).
 *
 * Every commitment the campaign has made, filtered by ward, local government area, pillar or status,
 * with the register's own totals above the rows and the ledger always one step away. No filter can
 * remove the ledger path or hide a status, and a filtered view never changes the headline totals:
 * those are the register's figures, and the result count is what the filter narrowed.
 */
import type {
  CommitmentRegisterTotals,
  CommitmentRegisterPage,
  ReportingCaller,
  ReportingFailure,
} from '../entities.ts';
import {
  COMMITMENT_REGISTER_LEDGER_PATH,
  REPORTING_DEFAULT_LIMIT,
  readCommitmentStatusFilter,
  readReportingLimit,
  readPillarFilter,
  readReportingCursor,
  readWardFilter,
  toIsoSeconds,
} from '../policies.ts';
import type { ReportingPorts } from '../ports.ts';
import { allRead, queryFailure, storeUnavailable, wardNotFound } from '../support.ts';

/** The `C-024` request. */
export interface ReadCommitmentRegisterInput {
  readonly wardId?: string;
  readonly localGovernmentArea?: string;
  readonly pillar?: string;
  readonly status?: string;
  readonly cursor?: string;
  readonly limit?: number | string;
}

/** The `C-024` answer, or the refusal that stopped it. */
export type ReadCommitmentRegisterResult =
  | ({ readonly ok: true } & CommitmentRegisterPage)
  | ReportingFailure;

/**
 * Reads one page of the commitment register.
 *
 * @param caller - Public, member or staff; the register is public either way.
 * @param deps - The register, ward and clock ports.
 * @param input - The filters and the page.
 */
export async function readCommitmentRegister(
  caller: ReportingCaller,
  deps: ReportingPorts,
  input: ReadCommitmentRegisterInput,
): Promise<ReadCommitmentRegisterResult> {
  void caller.correlationId;

  const limit = readReportingLimit(input.limit);
  const pillar = readPillarFilter(input.pillar);
  const status = readCommitmentStatusFilter(input.status);
  const ward = readWardFilter(input.wardId);
  if (!allRead([limit, pillar, status, ward])) {
    return queryFailure(
      'COMMITMENT_REGISTER_QUERY_INVALID',
      'One of the register filters cannot be used as sent.',
      [limit, pillar, status, ward],
    );
  }

  const at = toIsoSeconds(deps.clock.now());

  if (ward.ok && ward.value !== null) {
    let known: boolean;
    try {
      known = await deps.wards.exists(ward.value);
    } catch {
      return storeUnavailable(
        'COMMITMENT_REGISTER_UNAVAILABLE',
        'The commitment register could not be read right now.',
        at,
      );
    }
    if (!known) return wardNotFound();
  }

  const cursor = readReportingCursor(input.cursor);
  let read: Awaited<ReturnType<ReportingPorts['registers']['readCommitmentRegister']>>;
  try {
    read = await deps.registers.readCommitmentRegister({
      ...(ward.ok && ward.value !== null ? { wardId: ward.value } : {}),
      ...(input.localGovernmentArea === undefined || input.localGovernmentArea === ''
        ? {}
        : { localGovernmentArea: input.localGovernmentArea }),
      ...(pillar.ok && pillar.value !== null ? { pillar: pillar.value } : {}),
      ...(status.ok && status.value !== null ? { status: status.value } : {}),
      ...(cursor === null ? {} : { cursor }),
      limit: limit.ok ? limit.value : REPORTING_DEFAULT_LIMIT,
      at,
    });
  } catch {
    return storeUnavailable(
      'COMMITMENT_REGISTER_UNAVAILABLE',
      'The commitment register could not be read right now.',
      at,
    );
  }

  const totals: CommitmentRegisterTotals = { ...read.totals, asAt: at };
  return {
    ok: true,
    totals,
    resultCount: read.resultCount,
    commitments: read.commitments,
    ledgerPath: COMMITMENT_REGISTER_LEDGER_PATH,
    nextCursor: read.nextCursor,
    hasMore: read.hasMore,
  };
}
