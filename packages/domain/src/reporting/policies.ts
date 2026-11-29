/**
 * The reporting rules that outlive one call site (`C-024`, `C-025`, `C-038`; `FEAT-008`).
 *
 * Pure, total functions only: the page limit, the enum filters, the ledger month, the search term, the
 * ledger's presentation label, the search result title, the days an unanswered entry has run past
 * its twenty-one-day deadline, the suppression rule and the summary it governs. No I/O, no clock read,
 * no argument mutation.
 */
import type { DecisionCommitmentStatus, DecisionPillar } from '../decision/entities.ts';
import { DECISION_PILLARS, DECISION_COMMITMENT_STATUSES } from '../decision/entities.ts';
import { daysOverdue as decisionDaysOverdue } from '../decision/policies.ts';
import {
  LEDGER_ALL_PERIOD,
  RECORD_SUMMARY_METRICS,
  type LedgerOutcomeLabel,
  type RecordSummary,
  type RecordSummaryFacts,
  type RecordSummaryFigure,
  type ReportingFieldReason,
} from './entities.ts';

/** `C-024`, `C-025`, `C-038`: the page size when the caller names none. */
export const REPORTING_DEFAULT_LIMIT = 20;
/** `C-024`, `C-025`, `C-038`: the largest page any public read returns. */
export const REPORTING_MAX_LIMIT = 50;

/** `C-038`: the shortest query the search accepts. */
export const SEARCH_MIN_QUERY_LENGTH = 2;

/** `C-025`: the calendar month the ledger filters on. */
export const LEDGER_MONTH_PATTERN = /^[0-9]{4}-(0[1-9]|1[0-2])$/;

/** `C-001`: a pagination cursor. */
export const REPORTING_CURSOR_PATTERN = /^cur_[0-9A-Z]{4,26}$/;

/** `C-024`: the ledger is one step from the register, whatever the filter says. */
export const COMMITMENT_REGISTER_LEDGER_PATH = '/declined';

/**
 * `C-025`: the catalogue key the ledger resolves its reconciliation sentence from.
 *
 * The sentence states the two facts a reader needs to trust the figures: they come from the same
 * record as the published answer rate, and a submission from outside Oyo State never enters them.
 * Those are interface words, so each launch locale's catalogue owns them; the domain publishes only
 * the stable key and never the copy.
 */
export const LEDGER_RECONCILIATION_NOTE_KEY = 'ledger.note';

/** A search result title is a presentation projection, never a stored field. */
export const SEARCH_TITLE_MAX_LENGTH = 80;

/**
 * `FEAT-009`, `screens/01`: the smallest count the record publishes.
 *
 * A count of one to four in a ward's figure identifies its author as surely as a name would; zero
 * identifies nobody, so it is published as itself. This is a product rule, not a presentation choice,
 * and it lives here so no screen can restate a different number.
 */
export const SUPPRESSION_THRESHOLD = 5;

/** Whether a count is too small to publish without identifying an author (`FEAT-009`). */
export function isSuppressedCount(count: number): boolean {
  return count > 0 && count < SUPPRESSION_THRESHOLD;
}

/**
 * The record home's summary (`screens/01`), with the suppression rule applied to every figure.
 *
 * A figure the caller could not read is omitted rather than published as zero, so a refused read never
 * reads as an empty ward. A figure that answered and fell under the threshold is withheld and the
 * summary says so, which is what lets the screen state the rule instead of restating the number.
 */
export function summariseRecord(facts: RecordSummaryFacts): RecordSummary {
  const figures: RecordSummaryFigure[] = [];
  for (const metric of RECORD_SUMMARY_METRICS) {
    const count = facts[metric];
    if (count === undefined || count === null) continue;
    figures.push({ metric, count: isSuppressedCount(count) ? null : count });
  }
  return {
    figures,
    suppressionApplied: figures.some((figure) => figure.count === null),
    empty:
      figures.length === RECORD_SUMMARY_METRICS.length &&
      figures.every((figure) => figure.count === 0),
  };
}

/** One reading from a request value. */
export type Reading<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly field: string; readonly reason: ReportingFieldReason };

/** Reads a page size: default 20, between 1 and 50 inclusive (`C-024`, `C-025`, `C-038`). */
export function readReportingLimit(value: unknown): Reading<number> {
  if (value === undefined || value === null || value === '') {
    return { ok: true, value: REPORTING_DEFAULT_LIMIT };
  }
  const parsed = typeof value === 'string' ? Number(value) : value;
  if (typeof parsed !== 'number' || !Number.isInteger(parsed)) {
    return { ok: false, field: 'limit', reason: 'OUT_OF_BAND' };
  }
  if (parsed < 1 || parsed > REPORTING_MAX_LIMIT) {
    return { ok: false, field: 'limit', reason: 'OUT_OF_BAND' };
  }
  return { ok: true, value: parsed };
}

/** Reads the pillar filter (`C-024`, `C-038`): a `schema.md` pillar, or none. */
export function readPillarFilter(value: unknown): Reading<DecisionPillar | null> {
  if (value === undefined || value === null || value === '') return { ok: true, value: null };
  if (typeof value !== 'string' || !(DECISION_PILLARS as readonly string[]).includes(value)) {
    return { ok: false, field: 'pillar', reason: 'ENUM_MISMATCH' };
  }
  return { ok: true, value: value as DecisionPillar };
}

/** Reads the commitment status filter (`C-024`): a `Commitment.status`, or none. */
export function readCommitmentStatusFilter(
  value: unknown,
): Reading<DecisionCommitmentStatus | null> {
  if (value === undefined || value === null || value === '') return { ok: true, value: null };
  if (typeof value !== 'string' || !(DECISION_COMMITMENT_STATUSES as readonly string[]).includes(value)) {
    return { ok: false, field: 'status', reason: 'ENUM_MISMATCH' };
  }
  return { ok: true, value: value as DecisionCommitmentStatus };
}

/** Reads the ward filter: any non-empty string, or none. Existence is the adapter's question. */
export function readWardFilter(value: unknown): Reading<string | null> {
  if (value === undefined || value === null || value === '') return { ok: true, value: null };
  if (typeof value !== 'string') return { ok: false, field: 'wardId', reason: 'PATTERN_MISMATCH' };
  return { ok: true, value: value };
}

/**
 * Reads the ledger month (`C-025`): `YYYY-MM`, or none for the whole published record.
 *
 * The period is the month the submission was published in, because that is when its answer clock
 * started; the ledger's rows and totals use the same bound.
 */
export function readLedgerMonth(value: unknown): Reading<string | null> {
  if (value === undefined || value === null || value === '') return { ok: true, value: null };
  if (typeof value !== 'string' || !LEDGER_MONTH_PATTERN.test(value)) {
    return { ok: false, field: 'month', reason: 'PATTERN_MISMATCH' };
  }
  return { ok: true, value };
}

/** The first instant of a month and the first instant after it, in `C-001` form. */
export function monthBounds(month: string): { readonly start: string; readonly end: string } {
  const [yearText, monthText] = month.split('-');
  const year = Number(yearText);
  const monthIndex = Number(monthText) - 1;
  const start = new Date(Date.UTC(year, monthIndex, 1));
  const end = new Date(Date.UTC(year, monthIndex + 1, 1));
  return { start: toIsoSeconds(start), end: toIsoSeconds(end) };
}

/** The period label a page publishes: the month, or `all` when the whole record is read. */
export function ledgerPeriod(month: string | null): string {
  return month ?? LEDGER_ALL_PERIOD;
}

/** Reads a cursor: a well-formed one, or `null` when the caller's value cannot be used. */
export function readReportingCursor(value: unknown): string | null {
  return typeof value === 'string' && REPORTING_CURSOR_PATTERN.test(value) ? value : null;
}

/** Reads the search term (`C-038`): required, trimmed, and at least two characters. */
export function readSearchQuery(value: unknown): Reading<string> {
  if (value === undefined || value === null) return { ok: false, field: 'q', reason: 'REQUIRED' };
  if (typeof value !== 'string') return { ok: false, field: 'q', reason: 'PATTERN_MISMATCH' };
  const trimmed = value.trim();
  if (trimmed === '') return { ok: false, field: 'q', reason: 'REQUIRED' };
  if (trimmed.length < SEARCH_MIN_QUERY_LENGTH) {
    return { ok: false, field: 'q', reason: 'TOO_SHORT' };
  }
  return { ok: true, value: trimmed };
}

/** The facts the ledger label is derived from (`C-025`). */
export interface LedgerLabelFacts {
  readonly status: 'awaiting_decision' | 'decided' | 'withdrawn' | 'withheld' | 'out_of_area';
  readonly hasDeclineDecision: boolean;
  readonly liveDecisionType: 'commit' | 'decline' | 'refer' | null;
}

/**
 * Derives the `C-025` presentation label.
 *
 * A withheld submission is labelled first, because the legal note is the reason it is in the ledger.
 * A withdrawn submission keeps its row and is labelled withdrawn. A submission a decline answered is
 * `later_accepted` once a commit is the live answer, and `declined` otherwise; a decline revised to a
 * referral stays visible as a decline rather than disappearing from the record. Everything else is
 * the unanswered entry the twenty-one-day rule put there.
 */
export function ledgerOutcomeLabel(facts: LedgerLabelFacts): LedgerOutcomeLabel {
  if (facts.status === 'withheld') return 'withheld';
  if (facts.status === 'withdrawn') return 'withdrawn';
  if (facts.hasDeclineDecision) {
    return facts.liveDecisionType === 'commit' ? 'later_accepted' : 'declined';
  }
  return 'unanswered';
}

/** Days past the twenty-one-day deadline, for an entry whose label is `unanswered`. */
export function entryDaysOverdue(submittedAt: string, at: string): number | null {
  return decisionDaysOverdue(submittedAt, at);
}

/**
 * Derives a search result title from the published body (`C-038` contract field).
 *
 * The submission has no title in `schema.md`, so the first sentence of the author's own words stands
 * in for one. It is cut at a word boundary so the list never shows half a word, and a trailing full
 * stop is dropped because a title is not a sentence.
 */
export function titleFromBody(body: string): string {
  const normalised = body.trim().replace(/\s+/g, ' ');
  const firstSentence = normalised.split(/(?<=[.!?])\s+/)[0] ?? normalised;
  const withoutStop = firstSentence.replace(/[.!?]+$/, '').trim();
  if (withoutStop.length <= SEARCH_TITLE_MAX_LENGTH) return withoutStop;
  const cut = withoutStop.slice(0, SEARCH_TITLE_MAX_LENGTH);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > SEARCH_TITLE_MAX_LENGTH / 2 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

/** `C-038`: the ward a degraded search offers instead of results. */
export function searchFallbackPath(wardId: string | null): string {
  return wardId === null ? '/wards' : `/wards/${wardId}`;
}

/** Converts a `Date` to the `C-001` instant form. */
export function toIsoSeconds(at: Date): string {
  return at.toISOString().replace(/\.\d{3}Z$/, 'Z');
}
