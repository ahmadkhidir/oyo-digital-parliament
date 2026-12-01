/**
 * The reporting module (`FEAT-007`, `FEAT-008`, `FEAT-009`): the public reads that make the record
 * checkable — the commitment register, the public ledger and in-product search.
 *
 * Everything here is derived at read time from the record. Nothing is stored twice, nothing is
 * editable, and the ledger cannot be filtered out of the register (`C-024`): the lean-read surface is
 * the evidence, not a summary the campaign controls.
 */
export {
  LEDGER_ALL_PERIOD,
  LEDGER_OUTCOME_LABELS,
  RECORD_SUMMARY_METRICS,
  isReportingFailure,
  reportingFailure,
  type CommitmentRegisterPage,
  type CommitmentRegisterRow,
  type CommitmentRegisterTotals,
  type DecisionCallerRole,
  type DecisionCommitmentStatus,
  type DecisionCostBand,
  type DecisionPillar,
  type LedgerDecision,
  type LedgerOutcomeLabel,
  type PublicLedgerEntry,
  type PublicLedgerPage,
  type PublicLedgerTotals,
  type RecordSummary,
  type RecordSummaryFacts,
  type RecordSummaryFigure,
  type RecordSummaryMetric,
  type ReportingCaller,
  type ReportingFailure,
  type ReportingFailureCode,
  type ReportingFailureMeta,
  type ReportingFieldReason,
  type ReportingWard,
  type SearchPage,
  type SearchResultRow,
} from './entities.ts';

export {
  COMMITMENT_REGISTER_LEDGER_PATH,
  LEDGER_RECONCILIATION_NOTE_KEY,
  REPORTING_CURSOR_PATTERN,
  REPORTING_DEFAULT_LIMIT,
  REPORTING_MAX_LIMIT,
  SEARCH_MIN_QUERY_LENGTH,
  SEARCH_TITLE_MAX_LENGTH,
  SUPPRESSION_THRESHOLD,
  entryDaysOverdue,
  isSuppressedCount,
  ledgerOutcomeLabel,
  ledgerPeriod,
  readCommitmentStatusFilter,
  readReportingLimit,
  readPillarFilter,
  readReportingCursor,
  readSearchQuery,
  readWardFilter,
  searchFallbackPath,
  summariseRecord,
  titleFromBody,
  type LedgerLabelFacts,
} from './policies.ts';

export type {
  CommitmentRegisterPort,
  CommitmentRegisterQuery,
  CommitmentRegisterRead,
  LedgerRow,
  PublicLedgerPort,
  PublicLedgerQuery,
  PublicLedgerRead,
  ReportingCacheRead,
  ReportingCacheRequest,
  ReportingPorts,
  ReportingReadCachePort,
  ReportingSearchPort,
  ReportingWardPort,
  SearchQuery,
  SearchRead,
  SearchRow,
} from './ports.ts';

export * from './use-cases/index.ts';
