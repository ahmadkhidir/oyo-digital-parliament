/**
 * The Decision Queue's presentation model (`screens/15-decision-queue.md`, `C-040`).
 *
 * The domain performs the read and derives every state — the overdue flag, the days on either side of
 * the deadline, the answer rate and the colleague's reservation. This module only turns that answer
 * into the sentences a reader sees, in the locale the request is in: it formats dates and numbers with
 * `Intl`, never invents a figure, and never exposes the private content of a colleague's draft.
 */
import type { DecisionCaseStatus } from '@odp/domain';
import type { LaunchLocale, Messages } from '../../../../../messages';
import type { DecisionQueueArea, QueueRead } from './runtime';

/** One row of the screen. */
export interface QueueRowView {
  readonly reference: string;
  readonly href: string;
  readonly wardName: string | null;
  readonly submittedText: string;
  readonly dueText: string;
  readonly timeLabel: string;
  readonly isOverdue: boolean;
  readonly statusLabel: string;
  readonly status: DecisionCaseStatus;
  readonly backingText: string;
  readonly draftText: string | null;
  readonly decided: boolean;
}

/** The whole screen, resolved for one locale and one reader. */
export interface QueueView {
  readonly asAtText: string;
  readonly answerRatePercent: string;
  readonly answerRateCounts: string;
  readonly answerRatePeriod: string;
  readonly dueTodayText: string;
  readonly overdueText: string;
  readonly overdueCount: number;
  readonly rows: readonly QueueRowView[];
  readonly empty: boolean;
  readonly filteredEmpty: boolean;
  readonly filterLabel: string;
  readonly nextHref: string | null;
}

/** What the view builder receives. */
export interface QueueViewInput {
  readonly copy: Messages['staff']['queue'];
  readonly locale: LaunchLocale;
  readonly result: QueueRead;
  readonly asAt: string;
  readonly area: DecisionQueueArea;
  readonly areaLabel: string;
  readonly viewerStaffId: string;
  readonly nextCursor: string | null;
  /** Builds the page link that keeps the current filter and state. */
  readonly pageHref: (cursor: string) => string;
}

/** Formats a calendar date without letting the reader's timezone move it. */
function formatCalendarDate(locale: LaunchLocale, date: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(
    new Date(`${date}T12:00:00Z`),
  );
}

/** Formats a `C-001` instant in the reader's locale. */
function formatInstant(locale: LaunchLocale, instant: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(instant));
}

/** Formats a `C-001` instant with its time, for a reservation that expires within a day. */
function formatInstantWithTime(locale: LaunchLocale, instant: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(instant),
  );
}

/** Fills a one-placeholder sentence from the catalogue. */
function fill(template: string, values: Readonly<Record<string, string | number>>): string {
  return Object.entries(values).reduce(
    (sentence, [key, value]) => sentence.replaceAll(`{${key}}`, String(value)),
    template,
  );
}

/** The two counts the queue pins above the list. */
function dueTodayText(copy: Messages['staff']['queue'], count: number): string {
  return count === 1 ? copy.dueTodayOne : fill(copy.dueToday, { count });
}

function overdueText(copy: Messages['staff']['queue'], count: number): string {
  return count === 1 ? copy.overdueOne : fill(copy.overdue, { count });
}

/** The backing sentence, with its singular form. */
function backingText(copy: Messages['staff']['queue'], count: number, checked: number): string {
  if (count === 0) return copy.noBackings;
  return count === 1
    ? fill(copy.backingsOne, { checked })
    : fill(copy.backings, { count, checked });
}

/** The time label for one row. */
function timeLabelFor(
  copy: Messages['staff']['queue'],
  row: QueueRead['rows'][number],
): string {
  if (row.status === 'decided') return copy.decidedRow;
  if (row.daysOverdue !== null) {
    return row.daysOverdue === 1
      ? copy.overdueByOne
      : fill(copy.overdueBy, { days: row.daysOverdue });
  }
  if (row.daysRemaining === 0) return copy.dueTodayRow;
  return row.daysRemaining === 1
    ? copy.dueInOne
    : fill(copy.dueIn, { days: row.daysRemaining });
}

/**
 * The reservation sentence for one row.
 *
 * The repository already filters to live reservations, but a row read just before an expiry can carry
 * one in the same response; the view names that honestly instead of showing a holder who has gone.
 */
function draftTextFor(
  copy: Messages['staff']['queue'],
  locale: LaunchLocale,
  row: QueueRead['rows'][number],
  asAt: string,
  viewerStaffId: string,
): string | null {
  const draft = row.decisionDraft;
  if (draft === null) return null;
  if (Date.parse(draft.reservedUntil) <= Date.parse(asAt)) return copy.reservedExpired;
  const fields = { name: draft.staffDisplayName, time: formatInstantWithTime(locale, draft.reservedUntil) };
  return draft.staffId === viewerStaffId
    ? fill(copy.reservedByYou, { time: fields.time })
    : fill(copy.reservedBy, fields);
}

/**
 * Builds the queue's view.
 *
 * Overdue rows are placed first explicitly, even though `C-040` already orders by the deadline, so the
 * visual focus the screen names never depends on an adapter's ordering detail.
 *
 * @param input - The read, the filter, the reader and the catalogue.
 */
export function buildQueueView(input: QueueViewInput): QueueView {
  const { copy, locale, result, asAt, area, areaLabel, viewerStaffId } = input;
  const rows = [...result.rows]
    .sort((left, right) => {
      const leftOverdue = left.daysOverdue === null ? 1 : 0;
      const rightOverdue = right.daysOverdue === null ? 1 : 0;
      if (leftOverdue !== rightOverdue) return leftOverdue - rightOverdue;
      return Date.parse(left.decisionDueAt) - Date.parse(right.decisionDueAt);
    })
    .map((row): QueueRowView => ({
      reference: row.reference,
      href: `/admin/queue/${row.reference}/decide`,
      wardName: row.ward?.name ?? null,
      submittedText: formatInstant(locale, row.submittedAt),
      dueText: formatInstant(locale, row.decisionDueAt),
      timeLabel: timeLabelFor(copy, row),
      isOverdue: row.daysOverdue !== null,
      statusLabel: copy.statuses[row.status],
      status: row.status,
      backingText: backingText(copy, row.backingCount, row.checkedBackingCount),
      draftText: draftTextFor(copy, locale, row, asAt, viewerStaffId),
      decided: row.status === 'decided',
    }));

  const [periodStart, periodEnd] = result.answerRate.period.split('/');
  const period =
    periodStart !== undefined && periodEnd !== undefined
      ? fill(copy.answerRatePeriod, {
          start: formatCalendarDate(locale, periodStart),
          end: formatCalendarDate(locale, periodEnd),
        })
      : copy.answerRatePeriodUnknown;

  return {
    asAtText: fill(copy.asAt, {
      time: new Intl.DateTimeFormat(locale, {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(asAt)),
    }),
    answerRatePercent: new Intl.NumberFormat(locale, {
      style: 'percent',
      maximumFractionDigits: 0,
    }).format(result.answerRate.value),
    answerRateCounts: fill(copy.answerRateValue, {
      answered: result.answerRate.answeredWithin21Days,
      eligible: result.answerRate.eligible,
    }),
    answerRatePeriod: period,
    dueTodayText: dueTodayText(copy, result.dueTodayCount),
    overdueText: overdueText(copy, result.overdueCount),
    overdueCount: result.overdueCount,
    rows,
    empty: rows.length === 0,
    filteredEmpty: rows.length === 0 && area.kind !== 'all',
    filterLabel: areaLabel,
    nextHref: input.nextCursor === null ? null : input.pageHref(input.nextCursor),
  };
}
