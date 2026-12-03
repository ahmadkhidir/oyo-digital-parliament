/**
 * The Public Ledger's view model (`screens/09-public-ledger.md`, `C-025`, `FEAT-008`).
 *
 * The page hands this module the contract's page and the messages; it returns what the screen
 * renders, already worded. The rules the screen makes visible:
 *
 * - **The total is the statement.** The three figures sit above the rows and carry the period they
 *   cover and the instant they were read; a takedown or a withdrawal changes a label, never a count
 *   (`FEAT-008`).
 * - **The label is derived, never stored.** The contract's `outcomeLabel` selects the word and the
 *   status marker; a declined submission a commit later answered is `later accepted`, and a
 *   withdrawal keeps its row.
 * - **A refusal is printed in full.** A decision renders its signatory, its date and the reason
 *   without truncation, and a withheld entry renders the public legal note in place of its body.
 */
import type { PublicLedgerPage, PublicLedgerEntry } from '@odp/domain';
import type { StatusKey } from '@odp/ui';
import { NO_MEDIA_INDICATOR, type MediaIndicator } from '../../../../lib/format/media-indicator';
import { formatInstant, interpolate } from '../../../../lib/i18n/format';
import type { LaunchLocale, Messages } from '../../../../messages';
import { formatRecordDate } from '../../me/_lib/dates';
import { clearLedgerHref, ledgerHref, type LedgerFilters } from './filters';

/** The catalogue slice this module words. */
export type LedgerCopy = Messages['ledger'];

/** The status marker each outcome label takes, from the token family's own keys. */
const OUTCOME_KEYS: Readonly<Record<PublicLedgerEntry['outcomeLabel'], StatusKey>> = {
  declined: 'declined',
  unanswered: 'overdue',
  withheld: 'withheld',
  later_accepted: 'committed',
  withdrawn: 'withdrawn',
};

/** One decision, worded for the block. */
export interface LedgerDecisionView {
  readonly title: string;
  readonly signatory: string;
  readonly reason: string;
}

/** One ledger row, resolved. */
export interface LedgerEntryView {
  readonly reference: string;
  readonly href: string;
  readonly outcomeWord: string;
  readonly outcomeKey: StatusKey;
  readonly wardLine: string;
  readonly submittedLine: string;
  readonly overdueLine: string | null;
  readonly decision: LedgerDecisionView | null;
  readonly legalNote: string | null;
  readonly legalNoteLabel: string;
  /** `C-025` `media` indicator: kinds carried, never a path; `present:false` carries nothing. */
  readonly media: MediaIndicator;
}

/** One figure above the rows. */
export interface LedgerTotalView {
  readonly label: string;
  readonly value: string;
}

/** Everything the ledger renders, already translated. */
export interface LedgerView {
  readonly heading: string;
  readonly intro: string;
  readonly totalsHeading: string;
  readonly totals: readonly LedgerTotalView[];
  readonly totalsAsAt: string;
  /** The instant the totals were read, formatted, for sentences that already carry their own word. */
  readonly readAt: string;
  readonly periodLine: string;
  readonly note: string;
  readonly entriesLabel: string;
  readonly entries: readonly LedgerEntryView[];
  readonly emptyHeading: string;
  readonly emptyBody: string;
  readonly registerHref: string;
  readonly registerLabel: string;
  readonly nextHref: string | null;
  readonly nextLabel: string;
  readonly firstHref: string | null;
  readonly firstLabel: string;
  readonly clearHref: string;
  readonly clearLabel: string;
}

/** The locale's own digits and grouping. */
function formatCount(locale: LaunchLocale, count: number): string {
  return new Intl.NumberFormat(locale).format(count);
}

/** The plural form the catalogue offers for a count. */
function oneOrOther(locale: LaunchLocale, count: number): 'one' | 'other' {
  try {
    return new Intl.PluralRules(locale).select(count) === 'one' ? 'one' : 'other';
  } catch {
    return count === 1 ? 'one' : 'other';
  }
}

/**
 * The period line: the whole published record, or the calendar month the totals cover.
 *
 * The contract answers a month as `YYYY-MM`; the month is rendered through `Intl` so the reader's
 * locale chooses its name and its order, and a value that is not a month falls back to the record.
 */
export function periodLine(copy: LedgerCopy, locale: LaunchLocale, period: string): string {
  if (/^\d{4}-\d{2}$/.test(period)) {
    const year = Number(period.slice(0, 4));
    const month = Number(period.slice(5, 7));
    const start = Date.UTC(year, month - 1, 1);
    return interpolate(copy.totals.periodMonth, {
      period: new Intl.DateTimeFormat(locale, {
        timeZone: 'UTC',
        year: 'numeric',
        month: 'long',
      }).format(start),
    });
  }
  return copy.totals.periodAll;
}

/** One decision block, in full (`screens/09` Decision block). */
function decisionView(
  copy: LedgerCopy,
  locale: LaunchLocale,
  decision: NonNullable<PublicLedgerEntry['decision']>,
): LedgerDecisionView {
  const title =
    decision.type === 'commit'
      ? copy.decision.commit
      : decision.type === 'decline'
        ? copy.decision.decline
        : copy.decision.refer;
  return {
    title,
    signatory: interpolate(copy.decision.signatory, {
      name: decision.signatoryDisplayName,
      date: formatRecordDate(locale, decision.publishedAt),
    }),
    reason: decision.reason,
  };
}

/**
 * The `C-025` `media` indicator `readLedger` adds; a withheld entry carries none. A row without one
 * carries none. `packages/domain` `PublicLedgerEntry` is not modified; the web layer passes it down.
 */
function readEntryMedia(entry: PublicLedgerEntry): MediaIndicator {
  // A withheld entry carries `present:false` and no kinds; its media is private with the record.
  if (entry.outcomeLabel === 'withheld') return NO_MEDIA_INDICATOR;
  const media = (entry as PublicLedgerEntry & { readonly media?: MediaIndicator }).media;
  return media ?? NO_MEDIA_INDICATOR;
}

/** One row, resolved. */
export function entryView(
  messages: Messages,
  locale: LaunchLocale,
  entry: PublicLedgerEntry,
): LedgerEntryView {
  const copy = messages.ledger;
  return {
    reference: entry.reference,
    href: `/s/${entry.reference}`,
    outcomeWord: copy.outcomes[entry.outcomeLabel],
    outcomeKey: OUTCOME_KEYS[entry.outcomeLabel],
    wardLine:
      entry.ward === null
        ? copy.entry.wardUnknown
        : interpolate(copy.entry.ward, { ward: entry.ward.name }),
    submittedLine: interpolate(copy.entry.submitted, {
      date: formatRecordDate(locale, entry.submittedAt),
    }),
    overdueLine:
      entry.daysOverdue === null
        ? null
        : oneOrOther(locale, entry.daysOverdue) === 'one'
          ? copy.entry.overdueOne
          : interpolate(copy.entry.overdueOther, {
              days: formatCount(locale, entry.daysOverdue),
            }),
    decision: entry.decision === null ? null : decisionView(copy, locale, entry.decision),
    legalNote: entry.legalNote,
    legalNoteLabel: copy.entry.legalNoteLabel,
    media: readEntryMedia(entry),
  };
}

/** What the view needs besides the page itself. */
export interface LedgerViewInput {
  readonly messages: Messages;
  readonly locale: LaunchLocale;
  readonly page: PublicLedgerPage;
  readonly filters: LedgerFilters;
}

/**
 * Builds the ledger's rendered state.
 *
 * @param input - The contract's page and the filters in force.
 */
export function buildLedgerView(input: LedgerViewInput): LedgerView {
  const { messages, locale, page, filters } = input;
  const copy = messages.ledger;
  const readAt = formatInstant(locale, page.totals.asAt);
  const asAt = interpolate(copy.totals.asAt, { date: readAt });
  const period = periodLine(copy, locale, page.totals.period);

  return {
    heading: copy.heading,
    intro: copy.intro,
    totalsHeading: copy.totals.heading,
    totals: [
      { label: copy.totals.declined, value: formatCount(locale, page.totals.declined) },
      { label: copy.totals.unanswered, value: formatCount(locale, page.totals.unanswered) },
      { label: copy.totals.withheld, value: formatCount(locale, page.totals.withheld) },
    ],
    totalsAsAt: asAt,
    readAt,
    periodLine: period,
    note: copy.note,
    entriesLabel: copy.entriesLabel,
    entries: page.entries.map((entry) => entryView(messages, locale, entry)),
    emptyHeading: copy.states.emptyHeading,
    emptyBody: interpolate(copy.states.emptyBody, { date: readAt }),
    registerHref: '/commitments',
    registerLabel: copy.registerLink,
    nextHref: page.nextCursor === null ? null : ledgerHref(filters, { c: page.nextCursor }),
    nextLabel: copy.pager.more,
    firstHref: filters.cursor === null ? null : ledgerHref(filters, { c: null }),
    firstLabel: copy.pager.first,
    clearHref: clearLedgerHref(filters),
    clearLabel: copy.filters.clear,
  };
}
