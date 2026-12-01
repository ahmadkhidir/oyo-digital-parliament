/**
 * Reading the public ledger (`C-025`; `FEAT-008`, `NFR-003`).
 *
 * What the campaign declined, what it left unanswered past twenty-one days, and what it withheld, with
 * the totals above the rows because the number is the statement. Three rules are applied here rather
 * than in the adapter:
 *
 * - a submission from outside Oyo State never enters the ledger: no decision was promised, so it has
 *   no place in the count (`FEAT-008`);
 * - a withheld entry keeps its row and publishes its legal note, so a tally cannot fall because of a
 *   takedown;
 * - the label is derived now, from the submission's state, its decision history and the legal review,
 *   and is never stored (`C-025`).
 */
import type { PublicLedgerEntry, PublicLedgerPage, ReportingCaller, ReportingFailure } from '../entities.ts';
import {
  LEDGER_RECONCILIATION_NOTE_KEY,
  entryDaysOverdue,
  ledgerOutcomeLabel,
  ledgerPeriod,
  REPORTING_DEFAULT_LIMIT,
  readReportingLimit,
  readReportingCursor,
  readWardFilter,
  toIsoSeconds,
} from '../policies.ts';
import type { PublicLedgerQuery, PublicLedgerRead, ReportingPorts } from '../ports.ts';
import { allRead, cachedRead, queryFailure, storeUnavailable, wardNotFound } from '../support.ts';

/** The `C-025` request. */
export interface ReadPublicLedgerInput {
  readonly wardId?: string;
  readonly cursor?: string;
  readonly limit?: number | string;
}

/** The `C-025` answer, or the refusal that stopped it. */
export type ReadPublicLedgerResult =
  | ({ readonly ok: true } & PublicLedgerPage)
  | ReportingFailure;

/**
 * Reads one page of the public ledger.
 *
 * @param caller - Public, member or staff; the ledger is public either way.
 * @param deps - The ledger, ward and clock ports.
 * @param input - The ward and the page.
 */
export async function readPublicLedger(
  caller: ReportingCaller,
  deps: ReportingPorts,
  input: ReadPublicLedgerInput,
): Promise<ReadPublicLedgerResult> {
  void caller.correlationId;

  const limit = readReportingLimit(input.limit);
  const ward = readWardFilter(input.wardId);
  if (!allRead([limit, ward])) {
    return queryFailure(
      'PUBLIC_LEDGER_QUERY_INVALID',
      'One of the ledger filters cannot be used as sent.',
      [limit, ward],
    );
  }

  const at = toIsoSeconds(deps.clock.now());

  if (ward.ok && ward.value !== null) {
    let known: boolean;
    try {
      known = await deps.wards.exists(ward.value);
    } catch {
      return storeUnavailable(
        'PUBLIC_LEDGER_UNAVAILABLE',
        'The ledger could not be read right now.',
        at,
      );
    }
    if (!known) return wardNotFound();
  }

  const cursor = readReportingCursor(input.cursor);
  const query: PublicLedgerQuery = {
    ...(ward.ok && ward.value !== null ? { wardId: ward.value } : {}),
    ...(cursor === null ? {} : { cursor }),
    limit: limit.ok ? limit.value : REPORTING_DEFAULT_LIMIT,
    at,
  };

  // The ledger page is cached on the family a decision publication and the overdue check invalidate.
  // The copy carries the instant the twenty-one-day rule was applied at, so a row served from cache
  // states its own as-at rather than implying the count is live (`C-025`).
  let page: { readonly at: string; readonly read: PublicLedgerRead };
  try {
    page = await cachedRead(deps, { kind: 'public_ledger', query }, async () => ({
      at,
      read: await deps.ledger.readPublicLedger(query),
    }));
  } catch {
    return storeUnavailable(
      'PUBLIC_LEDGER_UNAVAILABLE',
      'The ledger could not be read right now.',
      at,
    );
  }

  const read = page.read;
  const entries: PublicLedgerEntry[] = read.entries.map((row) => {
    const outcomeLabel = ledgerOutcomeLabel({
      status: row.status,
      hasDeclineDecision: row.hasDeclineDecision,
      liveDecisionType: row.liveDecision === null ? null : row.liveDecision.type,
    });
    return {
      reference: row.reference,
      outcomeLabel,
      ward: row.ward,
      submittedAt: row.submittedAt,
      daysOverdue:
        outcomeLabel === 'unanswered' ? entryDaysOverdue(row.submittedAt, page.at) : null,
      decision: row.liveDecision,
      legalNote: row.legalNote,
    };
  });

  return {
    ok: true,
    totals: {
      ...read.totals,
      asAt: page.at,
      period: ledgerPeriod(),
    },
    reconciliationNote: LEDGER_RECONCILIATION_NOTE_KEY,
    entries,
    nextCursor: read.nextCursor,
    hasMore: read.hasMore,
  };
}
