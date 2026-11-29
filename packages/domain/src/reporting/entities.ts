/**
 * The reporting domain types (`C-024`, `C-025`, `C-038`; `FEAT-007`, `FEAT-008`).
 *
 * These are the public read shapes: the commitment register, the public ledger and in-product search.
 * Field names and enum spellings mirror `schema.md` and the frozen contracts verbatim, so the
 * projection to the wire stays a rename-free mapping.
 *
 * Every figure here is computed from the record at read time. `asAt` travels with each total because
 * `C-024`, `C-025` and `C-038` refuse a stale figure without its date.
 */
import type {
  DecisionCallerRole,
  DecisionCommitmentStatus,
  DecisionCostBand,
  DecisionPillar,
} from '../decision/entities.ts';

export type { DecisionCallerRole, DecisionCommitmentStatus, DecisionCostBand, DecisionPillar };

/** `C-025`: the presentation label a ledger entry carries. Not a stored enum. */
export const LEDGER_OUTCOME_LABELS = [
  'declined',
  'unanswered',
  'withheld',
  'later_accepted',
  'withdrawn',
] as const;
export type LedgerOutcomeLabel = (typeof LEDGER_OUTCOME_LABELS)[number];

/** `C-025`: the run of the published record the ledger covers when no month is named. */
export const LEDGER_ALL_PERIOD = 'all';

/** Who is asking. Both public reads and the search accept an unauthenticated caller. */
export type ReportingCaller =
  | { readonly kind: 'public'; readonly correlationId?: string }
  | {
      readonly kind: 'staff';
      readonly staffId: string;
      readonly role: DecisionCallerRole;
      readonly correlationId?: string;
    };

/** A ward as the public projections name it (`schema.md` Ward). */
export interface ReportingWard {
  readonly id: string;
  readonly name: string;
}

/** The `C-024` totals: the register by status, at an instant. */
export interface CommitmentRegisterTotals {
  readonly committed: number;
  readonly delivered: number;
  readonly slipped: number;
  readonly dropped: number;
  readonly asAt: string;
}

/** One commitment row in the register (`C-024`). */
export interface CommitmentRegisterRow {
  readonly id: string;
  readonly reference: string;
  readonly pillar: DecisionPillar;
  readonly owner: string;
  readonly costBand: DecisionCostBand;
  readonly targetDate: string;
  readonly status: DecisionCommitmentStatus;
  readonly statusReason: string | null;
  readonly withdrawnByAuthor: boolean;
  readonly ward: ReportingWard;
  readonly updatedAt: string;
}

/** The `C-024` page: totals, the filtered count and one page of rows. */
export interface CommitmentRegisterPage {
  readonly totals: CommitmentRegisterTotals;
  readonly resultCount: number;
  readonly commitments: readonly CommitmentRegisterRow[];
  /** `C-024`: the ledger is always one step from the register. */
  readonly ledgerPath: string;
  readonly nextCursor: string | null;
  readonly hasMore: boolean;
}

/** The `C-025` totals: what the campaign declined, left unanswered or withheld. */
export interface PublicLedgerTotals {
  readonly declined: number;
  readonly unanswered: number;
  readonly withheld: number;
  readonly asAt: string;
  readonly period: string;
}

/**
 * `FEAT-009`, `screens/01`: the figures the record home summarises.
 *
 * The order is fixed, so the panel cannot reorder itself between two reads.
 */
export const RECORD_SUMMARY_METRICS = ['commitments', 'declined', 'unanswered', 'withheld'] as const;
export type RecordSummaryMetric = (typeof RECORD_SUMMARY_METRICS)[number];

/** One summary figure after the suppression rule: `count` is `null` when the figure is withheld. */
export interface RecordSummaryFigure {
  readonly metric: RecordSummaryMetric;
  readonly count: number | null;
}

/** The facts a summary is derived from; an absent or `null` fact is a read that did not answer. */
export interface RecordSummaryFacts {
  readonly commitments?: number | null;
  readonly declined?: number | null;
  readonly unanswered?: number | null;
  readonly withheld?: number | null;
}

/** The record's summary with the suppression rule already applied (`FEAT-009`). */
export interface RecordSummary {
  readonly figures: readonly RecordSummaryFigure[];
  /** True when at least one figure was too small to publish. */
  readonly suppressionApplied: boolean;
  /** True when every figure answered and every one is zero: the record has nothing to report. */
  readonly empty: boolean;
}

/** The decision a ledger entry publishes, when one exists (`C-025`). */
export interface LedgerDecision {
  readonly type: 'commit' | 'decline' | 'refer';
  readonly reason: string;
  readonly signatoryDisplayName: string;
  readonly publishedAt: string;
}

/** One entry in the public ledger (`C-025`). */
export interface PublicLedgerEntry {
  readonly reference: string;
  readonly outcomeLabel: LedgerOutcomeLabel;
  readonly ward: ReportingWard | null;
  readonly submittedAt: string;
  readonly daysOverdue: number | null;
  readonly decision: LedgerDecision | null;
  readonly legalNote: string | null;
}

/** The `C-025` page: the totals that are the statement, and the rows that evidence it. */
export interface PublicLedgerPage {
  readonly totals: PublicLedgerTotals;
  /** A catalogue key (`LEDGER_RECONCILIATION_NOTE_KEY`); the caller resolves it in its locale. */
  readonly reconciliationNote: string;
  readonly entries: readonly PublicLedgerEntry[];
  readonly nextCursor: string | null;
  readonly hasMore: boolean;
}

/** One search result (`C-038`). */
export interface SearchResultRow {
  readonly reference: string;
  readonly title: string;
  readonly snippet: string;
  readonly pillar: DecisionPillar;
  readonly wardId?: string;
  readonly status: 'awaiting_decision' | 'decided' | 'withdrawn' | 'withheld' | 'out_of_area';
  readonly rank: number;
}

/** The `C-038` answer. A degraded index is still `200`, with the fallback path and no results. */
export interface SearchPage {
  readonly results: readonly SearchResultRow[];
  readonly resultCount: number;
  readonly fallbackPath: string | null;
  /** True when the index could not be read; `degradedReason` then names the cause. */
  readonly degraded: boolean;
  readonly degradedReason?: string;
  readonly nextCursor: string | null;
  readonly hasMore: boolean;
}

/** The `C-001` failure codes a reporting read can answer. */
export type ReportingFailureCode = 'VALIDATION_FAILED' | 'NOT_FOUND' | 'SERVICE_DEGRADED';

/** A field-level reason token from the frozen `C-001` set. */
export type ReportingFieldReason =
  | 'REQUIRED'
  | 'PATTERN_MISMATCH'
  | 'OUT_OF_BAND'
  | 'TOO_SHORT'
  | 'ENUM_MISMATCH';

/** Recovery metadata a refusal carries where its contract defines one (`C-001`). */
export interface ReportingFailureMeta {
  /** `C-024`, `C-025`: the instant of the last figure the caller may still show. */
  readonly asAt?: string;
  /** `C-001`: the page a refused caller is sent to. */
  readonly recoveryPath?: string;
}

/** A refused reporting read, in the `C-001` shape the web layer wraps into an error envelope. */
export interface ReportingFailure {
  readonly ok: false;
  readonly code: ReportingFailureCode;
  /** Stable upper-snake token naming the specific reason. */
  readonly cause: string;
  readonly message: string;
  readonly fields: Readonly<Record<string, ReportingFieldReason>>;
  readonly meta?: ReportingFailureMeta;
}

/** Builds a refusal. */
export function reportingFailure(
  code: ReportingFailureCode,
  cause: string,
  message: string,
  fields: Readonly<Record<string, ReportingFieldReason>> = {},
  meta?: ReportingFailureMeta,
): ReportingFailure {
  return meta === undefined
    ? { ok: false, code, cause, message, fields }
    : { ok: false, code, cause, message, fields, meta };
}

/** Whether a value is a reporting refusal. */
export function isReportingFailure(value: unknown): value is ReportingFailure {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<string, unknown>)['ok'] === false &&
    typeof (value as Record<string, unknown>)['code'] === 'string'
  );
}
