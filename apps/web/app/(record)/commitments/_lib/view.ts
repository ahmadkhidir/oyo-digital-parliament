/**
 * The Commitment Register's view model (`screens/08-commitment-register.md`, `C-024`, `FEAT-007`).
 *
 * The page hands this module the contract's page and the messages; it returns what the screen
 * renders, already worded. Three rules are visible here because the screen makes them visible:
 *
 * - **The totals are the register's, not the page's.** A filter narrows the rows and the result
 *   count; the four figures above the list stay the campaign's, and they carry the instant they were
 *   read (`C-024`, and the screen's Register totals component).
 * - **A status is never a bare token.** The row renders the catalogue's word and the token family's
 *   marker, and a withdrawal keeps the row with its own marker (`FEAT-007`).
 * - **Absence is stated, not implied.** An empty result names the filter that emptied it and offers
 *   the way back; a register that has never held a commitment says so with its as-at date.
 */
import {
  DECISION_PILLARS,
  type CommitmentRegisterPage,
  type CommitmentRegisterRow,
} from '@odp/domain';
import type { StatusKey } from '@odp/ui';
import { NO_MEDIA_INDICATOR, type MediaIndicator } from '../../../../lib/format/media-indicator.tsx';
import { formatInstant, interpolate } from '../../../../lib/i18n/format';
import type { LaunchLocale, Messages } from '../../../../messages';
import { formatRecordDate } from '../../me/_lib/dates';
import { clearRegisterHref, registerHref, type RegisterFilters } from './filters';

/** The catalogue slice this module words. */
export type RegisterCopy = Messages['commitments'];

/** One figure above the list. */
export interface RegisterTotalView {
  readonly label: string;
  readonly value: string;
}

/** One commitment line, in the row's own slots. */
export interface RegisterRowView {
  readonly href: string;
  readonly reference: string;
  /** The commitment's identifier, which the staff status form posts back (`C-045`). */
  readonly id: string;
  readonly pillarLabel: string;
  readonly detail: readonly string[];
  readonly flag: string | null;
  readonly statusKey: StatusKey;
  readonly statusWord: string;
  /** `C-024` media indicator: kinds carried, never a path; `present:false` carries nothing. */
  readonly media: MediaIndicator;
}

/** A filter the screen names when the result is empty. */
export interface ActiveFilterView {
  readonly kind: 'ward' | 'area' | 'pillar' | 'status';
  readonly label: string;
  readonly value: string;
  readonly clearHref: string;
}

/** Everything the register renders, already translated. */
export interface RegisterView {
  readonly heading: string;
  readonly intro: string;
  readonly totalsHeading: string;
  readonly totalsNote: string;
  readonly totals: readonly RegisterTotalView[];
  readonly totalsAsAt: string | null;
  /** The instant the totals were read, formatted; used inside a sentence that is not `At {date}`. */
  readonly readAt: string | null;
  readonly resultLine: string;
  readonly rows: readonly RegisterRowView[];
  readonly activeFilters: readonly ActiveFilterView[];
  readonly ledgerHref: string;
  readonly ledgerLabel: string;
  readonly nextHref: string | null;
  readonly nextLabel: string;
  readonly firstHref: string | null;
  readonly firstLabel: string;
  readonly clearHref: string;
  readonly clearLabel: string;
}

/** The locale's own digits and grouping. */
export function formatCount(locale: LaunchLocale, count: number): string {
  return new Intl.NumberFormat(locale).format(count);
}

/** The pillar's name in the catalogue, by its `schema.md` value. */
export function pillarLabel(messages: Messages, pillar: string): string {
  return (DECISION_PILLARS as readonly string[]).includes(pillar)
    ? messages.submit.pillar.options[pillar as (typeof DECISION_PILLARS)[number]]
    : pillar;
}

/** The commitment's status word and token key, from the catalogue. */
export function statusLabel(
  messages: Messages,
  status: CommitmentRegisterRow['status'],
): { readonly statusKey: StatusKey; readonly statusWord: string } {
  return {
    statusKey: status,
    statusWord: messages.submissionDetail.commitment.statuses[status],
  };
}

/**
 * The row's detail lines: who owns it, its cost band, when it is due and, where the register holds
 * one, the reason published with its status.
 *
 * Each line is one labelled sentence from the catalogue; none is assembled from fragments.
 */
export function rowDetail(
  copy: RegisterCopy,
  messages: Messages,
  locale: LaunchLocale,
  row: CommitmentRegisterRow,
): readonly string[] {
  const lines = [
    interpolate(copy.row.owner, { owner: row.owner }),
    interpolate(copy.row.costBand, { band: messages.submit.costBand.options[row.costBand] }),
    interpolate(copy.row.target, {
      date: formatRecordDate(locale, `${row.targetDate}T00:00:00Z`),
    }),
  ];
  if (row.statusReason !== null && row.statusReason.trim() !== '') {
    lines.push(interpolate(copy.row.reason, { reason: row.statusReason }));
  }
  return lines;
}

/** One row, in the shape the shared Commitment Row takes. */
export function rowView(
  copy: RegisterCopy,
  messages: Messages,
  locale: LaunchLocale,
  row: CommitmentRegisterRow,
): RegisterRowView {
  const status = statusLabel(messages, row.status);
  return {
    href: `/s/${row.reference}`,
    reference: row.reference,
    id: row.id,
    pillarLabel: pillarLabel(messages, row.pillar),
    detail: rowDetail(copy, messages, locale, row),
    flag: row.withdrawnByAuthor ? copy.row.withdrawnFlag : null,
    statusKey: status.statusKey,
    statusWord: status.statusWord,
    media: readRowMedia(row),
  };
}

/** The `C-024` `media` indicator `readRegister` adds; a row without one carries none. */
function readRowMedia(row: CommitmentRegisterRow): MediaIndicator {
  const media = (row as CommitmentRegisterRow & { readonly media?: MediaIndicator }).media;
  return media ?? NO_MEDIA_INDICATOR;
}

/** The filters in force, each with the label that names it and the way to clear it. */
export function activeFilterViews(
  copy: RegisterCopy,
  messages: Messages,
  filters: RegisterFilters,
  wardName: (wardId: string) => string | null,
): readonly ActiveFilterView[] {
  const active: ActiveFilterView[] = [];
  if (filters.wardId !== null) {
    active.push({
      kind: 'ward',
      label: copy.filters.ward,
      value: wardName(filters.wardId) ?? filters.wardId,
      clearHref: registerHref(filters, { ward: null, c: null }),
    });
  }
  if (filters.localGovernmentArea !== null) {
    active.push({
      kind: 'area',
      label: copy.filters.area,
      value: filters.localGovernmentArea,
      clearHref: registerHref(filters, { area: null, c: null }),
    });
  }
  if (filters.pillar !== null) {
    active.push({
      kind: 'pillar',
      label: copy.filters.pillar,
      value: pillarLabel(messages, filters.pillar),
      clearHref: registerHref(filters, { pillar: null, c: null }),
    });
  }
  if (filters.status !== null) {
    active.push({
      kind: 'status',
      label: copy.filters.status,
      value: statusLabel(messages, filters.status as CommitmentRegisterRow['status']).statusWord,
      clearHref: registerHref(filters, { status: null, c: null }),
    });
  }
  return active;
}

/** Whether the register has never held anything at all (`C-024` totals, all zero). */
export function neverPopulated(page: CommitmentRegisterPage): boolean {
  const { committed, delivered, slipped, dropped } = page.totals;
  return committed + delivered + slipped + dropped === 0;
}

/** What the view needs besides the page itself. */
export interface RegisterViewInput {
  readonly messages: Messages;
  readonly locale: LaunchLocale;
  readonly page: CommitmentRegisterPage;
  readonly filters: RegisterFilters;
  /** The ward names the filter and the active-filter line show, by identifier. */
  readonly wards: ReadonlyMap<string, string>;
}

/**
 * Builds the register's rendered state.
 *
 * @param input - The contract's page, the filters and the resolved ward names.
 */
export function buildRegisterView(input: RegisterViewInput): RegisterView {
  const { messages, locale, page, filters, wards } = input;
  const copy = messages.commitments;
  const count = formatCount(locale, page.resultCount);
  const activeFilters = activeFilterViews(
    copy,
    messages,
    filters,
    (wardId) => wards.get(wardId) ?? null,
  );
  const anyFilter = activeFilters.length > 0;
  const readAt = formatInstant(locale, page.totals.asAt);

  return {
    heading: copy.heading,
    intro: copy.intro,
    totalsHeading: copy.totals.heading,
    totalsNote: copy.totals.note,
    totals: [
      { label: copy.totals.committed, value: formatCount(locale, page.totals.committed) },
      { label: copy.totals.delivered, value: formatCount(locale, page.totals.delivered) },
      { label: copy.totals.slipped, value: formatCount(locale, page.totals.slipped) },
      { label: copy.totals.dropped, value: formatCount(locale, page.totals.dropped) },
    ],
    totalsAsAt: interpolate(copy.totals.asAt, { date: readAt }),
    readAt,
    resultLine: anyFilter
      ? page.resultCount === 1
        ? copy.results.countOne
        : interpolate(copy.results.countOther, { count })
      : page.resultCount === 1
        ? copy.results.countAllOne
        : interpolate(copy.results.countAll, { count }),
    rows: (page.commitments as readonly (CommitmentRegisterRow & { readonly media?: MediaIndicator })[]).map(
      (row) => rowView(copy, messages, locale, row),
    ),
    activeFilters,
    ledgerHref: page.ledgerPath,
    ledgerLabel: copy.ledgerLink,
    nextHref: page.nextCursor === null ? null : registerHref(filters, { c: page.nextCursor }),
    nextLabel: copy.pager.more,
    firstHref: filters.cursor === null ? null : registerHref(filters, { c: null }),
    firstLabel: copy.pager.first,
    clearHref: clearRegisterHref(filters),
    clearLabel: copy.filters.clear,
  };
}

/** The retry address for a failed read: the same view, asked for again. */
export function retryHref(filters: RegisterFilters): string {
  return registerHref(filters);
}
