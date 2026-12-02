/**
 * The moderation log's presentation model (`screens/17-moderation-log.md`, `C-049`, `C-051`).
 *
 * The domain performs both reads and derives every state: the five-day window, the invalid removal
 * that cited no rule, the reassigned case and the appeal's decision date. This module turns that answer
 * into the sentences a reader sees, in the locale the request is in. It formats dates with `Intl`,
 * invents no figure, and never widens a projection to a member field — the only person it ever names is
 * the staff moderator who recorded the action (`C-049`).
 */
import { MODERATION_WINDOW_DAYS, type ModerationReviewStatus } from '@odp/domain';
import type { LaunchLocale, Messages } from '../../../../../messages';
import type { ModerationLogRead } from './runtime';

/** The five-day window in milliseconds, derived once from the domain's own constant. */
const WINDOW_MS = MODERATION_WINDOW_DAYS * 24 * 60 * 60 * 1000;

/** One appeal, as the case panel prints it. */
export interface ModerationAppealView {
  readonly id: string;
  readonly reason: string;
  readonly statusLabel: string;
  /** The `C-051` decision date; `null` when the appeal queue could not be read. */
  readonly deadlineText: string | null;
  readonly overdue: boolean;
}

/** One removal case, resolved for one reader. */
export interface ModerationCaseView {
  readonly id: string;
  readonly commentId: string;
  readonly removedText: string;
  /** The short line the case list prints; the full text stays in the panel. */
  readonly excerpt: string;
  readonly rule: { readonly code: string; readonly title: string; readonly text: string } | null;
  readonly moderatorName: string;
  readonly occurredText: string;
  readonly routingFlagLabel: string | null;
  readonly reviewStatus: ModerationReviewStatus;
  readonly reviewStatusLabel: string;
  readonly appeal: ModerationAppealView | null;
  /** The five-day deadline for the removal itself. */
  readonly deadlineText: string;
  readonly late: boolean;
  readonly lateText: string | null;
  readonly reassigned: boolean;
  readonly assignedToViewer: boolean;
  /** A removal that cited no rule: invalid on review and restored automatically (`FEAT-011`). */
  readonly invalid: boolean;
  readonly canDecide: boolean;
  readonly href: string;
}

/** The whole screen, resolved for one locale and one reader. */
export interface ModerationView {
  readonly asAtText: string;
  readonly openText: string;
  readonly pastFiveDaysText: string;
  readonly appealOverdueText: string | null;
  readonly appealWindowUnavailable: boolean;
  readonly cases: readonly ModerationCaseView[];
  readonly selected: ModerationCaseView | null;
  readonly empty: boolean;
  readonly nextHref: string | null;
  readonly historyHref: string;
  readonly openOnlyHref: string;
  readonly showHistory: boolean;
}

/** What the view builder receives. */
export interface ModerationViewInput {
  readonly copy: Messages['staff']['moderation'];
  readonly locale: LaunchLocale;
  readonly read: ModerationLogRead;
  readonly viewerStaffId: string;
  readonly viewerRole: 'moderator' | 'external_reviewer';
  readonly selectedId?: string;
  readonly showHistory: boolean;
  /** Builds the link to one case, keeping the history switch. */
  readonly caseHref: (moderationActionId: string) => string;
  /** Builds the next-page link, keeping the history switch and dropping the selection. */
  readonly nextHref: (cursor: string) => string;
  readonly historyHref: string;
  readonly openOnlyHref: string;
}

/** Fills a one-placeholder sentence from the catalogue. */
function fill(template: string, values: Readonly<Record<string, string | number>>): string {
  return Object.entries(values).reduce(
    (sentence, [key, value]) => sentence.replaceAll(`{${key}}`, String(value)),
    template,
  );
}

/** Formats a `C-001` instant with its time, in the reader's locale. */
function formatInstant(locale: LaunchLocale, instant: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(instant),
  );
}

/** The deadline the reviewer owes for one removal. */
function removalDeadline(occurredAt: string): string {
  return new Date(Date.parse(occurredAt) + WINDOW_MS).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** The late sentence for one case, or `null` when the window is still open. */
function lateTextFor(
  copy: Messages['staff']['moderation'],
  deadline: string,
  asAt: string,
): { readonly late: boolean; readonly lateText: string | null } {
  if (Date.parse(deadline) >= Date.parse(asAt)) return { late: false, lateText: null };
  const days = Math.max(
    1,
    Math.ceil((Date.parse(asAt) - Date.parse(deadline)) / (24 * 60 * 60 * 1000)),
  );
  return {
    late: true,
    lateText: days === 1 ? copy.deadlineLateOne : fill(copy.deadlineLate, { days }),
  };
}

/** The supporting figure for removals past the five-day window. */
function pastFiveDaysText(copy: Messages['staff']['moderation'], count: number): string {
  return count === 1 ? copy.pastFiveDaysOne : fill(copy.pastFiveDays, { count });
}

/** The supporting figure for open cases. */
function openText(copy: Messages['staff']['moderation'], count: number): string {
  return count === 1 ? copy.openCountOne : fill(copy.openCount, { count });
}

/** Builds the moderation log's view. */
export function buildModerationView(input: ModerationViewInput): ModerationView {
  const { copy, locale, read, viewerStaffId, viewerRole, showHistory } = input;
  const { cases: queue, appeals, asAt } = read;

  const appealByComment = new Map(
    (appeals?.appeals ?? []).map((appeal) => [appeal.commentId, appeal] as const),
  );

  const cases = [...queue.cases]
    .sort((left, right) => Date.parse(left.occurredAt) - Date.parse(right.occurredAt))
    .map((row): ModerationCaseView => {
      const deadline = removalDeadline(row.occurredAt);
      const late = lateTextFor(copy, deadline, asAt);
      // The five-day marker is a fact about work still owed; a decided case is no longer late.
      const stillOpen = row.reviewStatus === 'open';
      const appealRow = row.appeal === null ? undefined : appealByComment.get(row.commentId);
      const appealDeadline = appealRow?.decideBy ?? null;
      const assigned = row.assignedReviewerId !== null;
      const canDecide =
        viewerRole === 'external_reviewer' &&
        stillOpen &&
        row.appeal !== null &&
        (!assigned || row.assignedReviewerId === viewerStaffId);

      return {
        id: row.moderationActionId,
        commentId: row.commentId,
        removedText: row.commentBody,
        excerpt:
          row.commentBody.length > 140
            ? `${row.commentBody.slice(0, 137).trimEnd()}…`
            : row.commentBody,
        rule:
          row.rule === null
            ? null
            : { code: row.rule.code, title: row.rule.title, text: row.rule.text },
        moderatorName: row.moderatorDisplayName,
        occurredText: formatInstant(locale, row.occurredAt),
        routingFlagLabel: row.routingFlag === null ? null : copy.routingFlags[row.routingFlag],
        reviewStatus: row.reviewStatus,
        reviewStatusLabel: copy.reviewStatuses[row.reviewStatus],
        appeal:
          row.appeal === null
            ? null
            : {
                id: row.appeal.id,
                reason: row.appeal.reason,
                statusLabel: copy.appealStatuses[row.appeal.status],
                deadlineText:
                  appealDeadline === null ? null : formatInstant(locale, appealDeadline),
                overdue: appealDeadline !== null && Date.parse(appealDeadline) < Date.parse(asAt),
              },
        deadlineText: formatInstant(locale, deadline),
        late: stillOpen && late.late,
        lateText: stillOpen ? late.lateText : null,
        reassigned: assigned,
        assignedToViewer: row.assignedReviewerId === viewerStaffId,
        invalid: row.rule === null,
        canDecide,
        href: input.caseHref(row.moderationActionId),
      };
    });

  const selected = cases.find((row) => row.id === input.selectedId) ?? cases[0] ?? null;

  const appealOverdueCount = appeals?.overdueCount ?? 0;

  return {
    asAtText: fill(copy.asAt, { time: formatInstant(locale, asAt) }),
    openText: openText(copy, queue.openCount),
    pastFiveDaysText: pastFiveDaysText(copy, queue.pastFiveDaysCount),
    appealOverdueText:
      appeals === null || appealOverdueCount === 0
        ? null
        : appealOverdueCount === 1
          ? copy.appealOverdueOne
          : fill(copy.appealOverdue, { count: appealOverdueCount }),
    appealWindowUnavailable: appeals === null && viewerRole === 'external_reviewer',
    cases,
    selected,
    empty: cases.length === 0,
    nextHref: queue.nextCursor === null ? null : input.nextHref(queue.nextCursor),
    historyHref: input.historyHref,
    openOnlyHref: input.openOnlyHref,
    showHistory,
  };
}
