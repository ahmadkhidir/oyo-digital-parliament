/**
 * The Record Home's view model (`screens/01-record-home.md`; `C-024`, `C-025`).
 *
 * The home is the one screen a visitor meets first, so it has to say two things honestly: what this
 * ward's record shows, and what the campaign promised for it. Both come from the two public reads
 * the register and the ledger already use — the commitment register for the promises and the public
 * ledger for what was declined, left past the answer date or withheld — and neither read is re-derived
 * here.
 *
 * Two rules are visible in the mapping:
 *
 * - **A small figure is not published.** The screen declares a Suppressed state: a count small enough
 *   to identify an author is replaced by a suppression notice. The threshold is `FEAT-009`'s own
 *   ("fewer than five"), which lives in the domain for the ward report; the rule is restated here as
 *   a screen constant and reported to the coordinator, because the domain exposes no policy yet.
 * - **A promise is a row, not a number.** The recent commitments are the shared Commitment Row with
 *   its owner, cost band, due date, withdrawal marker and status word, exactly as the register shows
 *   them, so a resident cannot read two different versions of the same promise.
 */
import type {
  CommitmentRegisterPage,
  PublicLedgerPage,
  SearchPage,
  SearchResultRow,
} from '@odp/domain';
import type { StatusKey } from '@odp/ui';
import { formatInstant, interpolate } from '../../../../lib/i18n/format';
import type { LaunchLocale, Messages } from '../../../../messages';
import type { RegisterFilters } from './filters';
import { buildRegisterView, formatCount, type RegisterRowView } from './view';

/**
 * The ward-report suppression threshold (`FEAT-009`: "fewer than five submissions or commitments").
 *
 * A count of 1 to 4 identifies the author as surely as a name would; zero identifies nobody, so it
 * is published as itself.
 */
export const SUPPRESSION_THRESHOLD = 5;

/** One figure in the summary; `value` is `null` when the count is suppressed. */
export interface HomeFigure {
  readonly label: string;
  readonly value: string | null;
}

/** The summary panel the screen puts first. */
export interface HomeSummary {
  readonly heading: string;
  readonly figures: readonly HomeFigure[];
  readonly asAt: string | null;
  readonly scopeNote: string;
  readonly suppressedNote: string;
  /** Present for a signed-out visitor: the record is theirs once their ward is known. */
  readonly signedOutNote: string | null;
  /** Present when nothing at all has been recorded for this scope. */
  readonly emptyBody: string | null;
}

/** The five most recent commitments. */
export interface HomeRecent {
  readonly heading: string;
  readonly rows: readonly RegisterRowView[];
  readonly empty: string;
  readonly allHref: string;
  readonly allLabel: string;
}

/** One line of "How the record works". */
export interface HomeHowItem {
  readonly label: string;
  readonly body: string;
}

/** The status marker a search result takes; `null` where the status family has no shape. */
const SEARCH_STATUS_KEYS: Readonly<Record<SearchResultRow['status'], StatusKey | null>> = {
  awaiting_decision: 'awaiting-decision',
  decided: null,
  withdrawn: 'withdrawn',
  withheld: 'withheld',
  out_of_area: null,
};

/** One search result, resolved. */
export interface SearchResultView {
  readonly reference: string;
  readonly href: string;
  readonly title: string;
  readonly snippet: string;
  readonly pillarLabel: string;
  readonly statusKey: StatusKey | null;
  readonly statusWord: string;
}

/** The search section, in every state the contract can answer (`C-038`, `NFR-009`). */
export interface SearchView {
  readonly query: string;
  readonly heading: string;
  readonly resultLine: string;
  readonly results: readonly SearchResultView[];
  readonly emptyLine: string | null;
  /** Set when the index could not be read; the contract's fallback is offered, never an error. */
  readonly degraded: { readonly body: string; readonly fallbackHref: string } | null;
  readonly nextHref: string | null;
  readonly clearHref: string;
}

/** Everything the home renders, already translated. */
export interface HomeView {
  readonly heading: string;
  readonly intro: string;
  readonly summary: HomeSummary;
  readonly recent: HomeRecent;
  /** Set when the commitment list could not be read while the figures did (`Partial`). */
  readonly listError: { readonly heading: string; readonly body: string } | null;
  /** The search section, when the reader asked for one (`C-038`). */
  readonly search: SearchView | null;
  readonly howHeading: string;
  readonly howItems: readonly HomeHowItem[];
  readonly raiseLabel: string;
  readonly raiseHref: string;
  readonly registerHref: string;
  readonly registerLabel: string;
  readonly ledgerHref: string;
  readonly ledgerLabel: string;
  readonly offlineNote: string;
}

/** What the page knows when it builds the view. */
export interface HomeViewInput {
  readonly messages: Messages;
  readonly locale: LaunchLocale;
  readonly signedIn: boolean;
  /** True when the reads were narrowed to the member's confirmed ward. */
  readonly wardScoped: boolean;
  /** The register page, or `null` when its read refused. */
  readonly register: CommitmentRegisterPage | null;
  /** The ledger page, or `null` when its read refused. */
  readonly ledger: PublicLedgerPage | null;
  /** The search answer, when the reader asked for one. */
  readonly search: { readonly query: string; readonly page: SearchPage } | null;
}

/**
 * Builds the search section from a `C-038` answer.
 *
 * The contract makes a degraded index a success with no results and a fallback path, so this state
 * is not an error: the section says search is unavailable and offers the contract's fallback beside
 * the register, which is a route this slice ships.
 *
 * @param messages - The locale's catalogue.
 * @param locale - The locale in force.
 * @param input - The reader's own terms and the contract's answer.
 */
export function buildSearchView(
  messages: Messages,
  locale: LaunchLocale,
  input: { readonly query: string; readonly page: SearchPage },
): SearchView {
  const copy = messages.recordHome.search;
  const { query, page } = input;
  const count = formatCount(locale, page.resultCount);
  const base = `/?q=${encodeURIComponent(query)}`;

  return {
    query,
    heading: interpolate(copy.heading, { query }),
    resultLine:
      page.resultCount === 1 ? copy.countOne : interpolate(copy.countOther, { count, query }),
    results: page.results.map((row) => ({
      reference: row.reference,
      href: `/s/${row.reference}`,
      title: row.title,
      snippet: row.snippet,
      pillarLabel: messages.submit.pillar.options[row.pillar],
      statusKey: SEARCH_STATUS_KEYS[row.status],
      statusWord: messages.recordHome.search.statuses[row.status],
    })),
    emptyLine: page.degraded || page.resultCount > 0 ? null : copy.empty,
    degraded:
      page.degraded && page.fallbackPath !== null
        ? { body: copy.degradedBody, fallbackHref: page.fallbackPath }
        : null,
    nextHref: page.nextCursor === null ? null : `${base}&c=${encodeURIComponent(page.nextCursor)}`,
    clearHref: '/',
  };
}

/** One figure, suppressed when disclosing it could identify an author. */
function figure(locale: LaunchLocale, label: string, count: number): HomeFigure {
  if (count > 0 && count < SUPPRESSION_THRESHOLD) return { label, value: null };
  return { label, value: formatCount(locale, count) };
}

/**
 * Builds the home's rendered state.
 *
 * @param input - The two reads, the session's ward and the catalogue.
 */
export function buildHomeView(input: HomeViewInput): HomeView {
  const { messages, locale, signedIn, wardScoped, register, ledger, search } = input;
  const copy = messages.recordHome;

  const commitments = register === null ? null : register.resultCount;
  const declined = ledger === null ? null : ledger.totals.declined;
  const unanswered = ledger === null ? null : ledger.totals.unanswered;
  const withheld = ledger === null ? null : ledger.totals.withheld;

  const figures: HomeFigure[] = [];
  if (commitments !== null)
    figures.push(
      figure(
        locale,
        wardScoped ? copy.summary.commitments : copy.summary.commitmentsState,
        commitments,
      ),
    );
  if (declined !== null) figures.push(figure(locale, copy.summary.declined, declined));
  if (unanswered !== null) figures.push(figure(locale, copy.summary.unanswered, unanswered));
  if (withheld !== null) figures.push(figure(locale, copy.summary.withheld, withheld));

  const nothingRecorded = commitments === 0 && declined === 0 && unanswered === 0 && withheld === 0;
  const asAtInstant = register?.totals.asAt ?? ledger?.totals.asAt ?? null;

  // The recent commitments are the register's own rows, resolved exactly as the register resolves
  // them, so the two screens cannot disagree about a promise.
  const recent =
    register === null
      ? null
      : buildRegisterView({
          messages,
          locale,
          page: register,
          filters: emptyFilters(),
          wards: new Map(),
        });

  const listError =
    register === null
      ? { heading: copy.states.listErrorHeading, body: copy.states.listErrorBody }
      : null;

  return {
    heading: copy.heading,
    intro: copy.intro,
    summary: {
      heading: wardScoped ? copy.summary.headingWard : copy.summary.headingState,
      figures,
      asAt:
        asAtInstant === null
          ? null
          : interpolate(copy.summary.asAt, { date: formatInstant(locale, asAtInstant) }),
      scopeNote: wardScoped ? copy.summary.scopeNote : copy.summary.scopeNoteState,
      suppressedNote: copy.summary.suppressed,
      signedOutNote: signedIn ? null : copy.summary.signedOutNote,
      emptyBody: nothingRecorded
        ? interpolate(copy.summary.emptyBody, {
            date: asAtInstant === null ? '' : formatInstant(locale, asAtInstant),
          })
        : null,
    },
    recent: {
      heading: wardScoped ? copy.recent.headingWard : copy.recent.headingAll,
      rows: recent === null ? [] : recent.rows,
      empty: copy.recent.empty,
      allHref: '/commitments',
      allLabel: copy.recent.all,
    },
    listError,
    search: search === null ? null : buildSearchView(messages, locale, search),
    howHeading: copy.how.heading,
    howItems: [
      { label: copy.how.tableLabel, body: copy.how.tableBody },
      { label: copy.how.answerLabel, body: copy.how.answerBody },
      { label: copy.how.ledgerLabel, body: copy.how.ledgerBody },
      { label: copy.how.trackLabel, body: copy.how.trackBody },
    ],
    raiseLabel: copy.raise,
    raiseHref: signedIn ? '/submit' : '/join',
    registerHref: '/commitments',
    registerLabel: copy.register,
    ledgerHref: '/declined',
    ledgerLabel: copy.ledger,
    offlineNote: copy.offline,
  };
}

/** The filter state the home's register read carries: a ward the page already chose, no filters. */
function emptyFilters(): RegisterFilters {
  return {
    wardId: null,
    localGovernmentArea: null,
    pillar: null,
    status: null,
    cursor: null,
  };
}
