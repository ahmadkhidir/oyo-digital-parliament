/**
 * The legal review screen's presentation model (`screens/18-legal-review.md`, `C-053`, `C-054`).
 *
 * The domain performs the read and derives every state: the status filter, the case order, the count
 * and the days a case has been open. This module turns that answer into the sentences a reviewer reads
 * in their locale, formats the instants with `lib/i18n`, and invents no figure. It widens no projection
 * to a member field: the only person named is the requester by the display name `C-053` already returns.
 */
import type { LegalCaseRow, LegalQueueRead, LegalReviewStatus } from '@odp/domain';
import type { LaunchLocale, Messages } from '../../../../../messages';
import { formatInstant, interpolate } from '../../../../../lib/i18n/format';

/** The statuses the screen offers as filters; `open` is the queue's own default. */
export const LEGAL_FILTERS = ['open', 'cleared', 'withheld', 'takedown'] as const;

/** One filter the reviewer can switch between. */
export interface LegalFilterView {
  readonly key: LegalReviewStatus;
  readonly label: string;
  readonly href: string;
  readonly current: boolean;
}

/** The outcome panel a decided case shows in place of the decision form. */
export interface LegalStateNotice {
  readonly tone: 'success' | 'warning' | 'neutral';
  readonly heading: string;
  readonly body: string;
}

/** One case, resolved for one reader. */
export interface LegalCaseView {
  readonly id: string;
  readonly caseType: 'submission' | 'comment';
  /** The submission or comment exactly as written; the screen's declared focus. */
  readonly heldText: string;
  /** The short line the case list prints; the full text stays in the panel. */
  readonly excerpt: string;
  /** Why the case was raised, beside the held text. */
  readonly reason: string;
  /** The display name the requester is shown by; never a real name or member identifier. */
  readonly requestedByDisplayName: string;
  readonly requestedText: string;
  readonly status: LegalReviewStatus;
  readonly statusLabel: string;
  readonly daysOpen: number;
  readonly daysOpenText: string;
  /** A case that is still open takes one of the three decisions. */
  readonly canDecide: boolean;
  /** A withheld or taken-down case can be restored with a recorded reason. */
  readonly canRestore: boolean;
  readonly href: string;
}

/** The whole screen, resolved for one locale and one reader. */
export interface LegalView {
  readonly asAtText: string;
  readonly openText: string;
  /** False when no legal reviewer is on duty; the queue publishes the delay rather than hiding it. */
  readonly reviewerUnavailable: boolean;
  readonly filters: readonly LegalFilterView[];
  readonly activeFilter: LegalReviewStatus;
  readonly cases: readonly LegalCaseView[];
  readonly selected: LegalCaseView | null;
  /** True when the filter and the read found no case at all. */
  readonly empty: boolean;
  readonly nextHref: string | null;
  readonly stateNotice: LegalStateNotice | null;
}

/** What the view builder receives. */
export interface LegalViewInput {
  readonly copy: Messages['staff']['legal'];
  readonly locale: LaunchLocale;
  readonly queue: LegalQueueRead;
  readonly asAt: string;
  readonly activeFilter: LegalReviewStatus;
  readonly selectedId?: string;
  /** The outcome just recorded, so a restored case reads as restored rather than cleared. */
  readonly decided?: string;
  /** Builds the link to one case, keeping the status filter. */
  readonly caseHref: (legalReviewId: string) => string;
  /** Builds the link to the next page, keeping the status filter. */
  readonly nextHref: (cursor: string) => string;
  /** Builds the link for one status filter. */
  readonly filterHref: (status: LegalReviewStatus) => string;
}

/** The status labels, in the catalogue's own words. */
function statusLabel(copy: Messages['staff']['legal'], status: LegalReviewStatus): string {
  return copy.statuses[status];
}

/** The days-open sentence for one case. */
function daysOpenText(copy: Messages['staff']['legal'], days: number): string {
  if (days <= 0) return copy.daysOpenToday;
  return interpolate(days === 1 ? copy.daysOpenOne : copy.daysOpen, { days });
}

/**
 * The reason a case was raised, as a sentence.
 *
 * A declared legal hold records a stable category token rather than a sentence
 * (`AUTHOR_DECLARED_NAMED_ENTITY`, `CLASSIFIED_NAMED_ALLEGATION`); a member's report records their own
 * words. The two categories are named in the reader's locale, and any other value is printed exactly as
 * the requester wrote it.
 */
function reasonText(copy: Messages['staff']['legal'], reason: string): string {
  const categories = copy.reasonCategories as Readonly<Record<string, string>>;
  return categories[reason] ?? reason;
}

/** The outcome panel for a decided case; `restored` is only known from the decision just recorded. */
function stateNoticeFor(
  copy: Messages['staff']['legal'],
  selected: LegalCaseView,
  decided: string | undefined,
): LegalStateNotice | null {
  if (selected.status === 'open') return null;
  if (selected.status === 'cleared') {
    const restored = decided === 'restored';
    return {
      tone: 'success',
      heading: restored ? copy.states.restored.heading : copy.states.cleared.heading,
      body: restored ? copy.states.restored.body : copy.states.cleared.body,
    };
  }
  if (selected.status === 'withheld') {
    return {
      tone: 'warning',
      heading: copy.states.withheld.heading,
      body: copy.states.withheld.body,
    };
  }
  return {
    tone: 'neutral',
    heading: copy.states.takedown.heading,
    body: copy.states.takedown.body,
  };
}

/** Builds the legal review screen's view. */
export function buildLegalView(input: LegalViewInput): LegalView {
  const { copy, locale, queue, activeFilter } = input;

  const cases = queue.cases.map(
    (row: LegalCaseRow): LegalCaseView => ({
      id: row.id,
      caseType: row.commentId === null ? 'submission' : 'comment',
      heldText: row.heldText,
      excerpt:
        row.heldText.length > 140 ? `${row.heldText.slice(0, 137).trimEnd()}…` : row.heldText,
      reason: reasonText(copy, row.reason),
      requestedByDisplayName: row.requestedByDisplayName,
      requestedText: formatInstant(locale, row.requestedAt),
      status: row.status,
      statusLabel: statusLabel(copy, row.status),
      daysOpen: row.daysOpen,
      daysOpenText: daysOpenText(copy, row.daysOpen),
      canDecide: row.status === 'open',
      canRestore: row.status === 'withheld' || row.status === 'takedown',
      href: input.caseHref(row.id),
    }),
  );

  const selected = cases.find((row) => row.id === input.selectedId) ?? cases[0] ?? null;

  return {
    asAtText: interpolate(copy.asAt, { time: formatInstant(locale, input.asAt) }),
    openText:
      queue.openCount === 1
        ? copy.openCountOne
        : interpolate(copy.openCount, { count: queue.openCount }),
    reviewerUnavailable: !queue.reviewerAvailable,
    filters: LEGAL_FILTERS.map((status) => ({
      key: status,
      label: copy.filters[status],
      href: input.filterHref(status),
      current: status === activeFilter,
    })),
    activeFilter,
    cases,
    selected,
    empty: cases.length === 0,
    nextHref: queue.nextCursor === null ? null : input.nextHref(queue.nextCursor),
    stateNotice: selected === null ? null : stateNoticeFor(copy, selected, input.decided),
  };
}
