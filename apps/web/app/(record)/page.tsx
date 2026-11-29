/**
 * Record Home — `docs/OyoDigitalParliament/screens/01-record-home.md`, wired to `C-024` (the
 * commitment register read) and `C-025` (the public ledger read).
 *
 * The screen's states resolve on the server wherever a datum decides them:
 *
 * - **Loaded** - the ward summary, the five most recent commitments and the way into both registers.
 * - **Empty** - nothing at all has been recorded for this scope; the panel says so with the as-at
 *   date instead of presenting four zeroes as a record.
 * - **Partial** - one of the two reads refused. The figures that answered still render with their
 *   date, and an inline error takes the place of the part that failed: a summary without its list,
 *   or a list without the ledger's three figures.
 * - **Error** - neither read answered; the retry re-asks for the page.
 * - **Suppressed** - a count below `FEAT-009`'s threshold could identify an author, so the figure is
 *   replaced by the suppression notice (`./commitments/_lib/home-view.ts`).
 * - **Unresolved ward** - a signed-in member has not confirmed a ward, so there is no ward summary to
 *   read; the panel is a link to complete ward confirmation.
 * - **Signed out** - the header carries the sign-in action, the summary speaks for the campaign's
 *   record as a whole, and the note states that signing in shows their ward's own record.
 * - **Offline** - the banner states it; the last state the server sent stays readable.
 *
 * The screen declares the record's masthead and the shared Footer. The group layout that will carry
 * both for every record route arrives with the public record task; until then this page carries them
 * itself, as `/me`, `/contact` and `/submit` do.
 *
 * The screen's Open session card is not rendered: the platform has no session read in this slice
 * (`C-028` arrives with the Sessions phase), so a card here would be a stub rather than the next
 * scheduled session. That absence is reported to the coordinator against the screen's component
 * table.
 *
 * The screen's Loading state is deliberately not a route `loading.tsx`: a streamed fallback keeps the
 * record hidden until scripting swaps it in, and this is the page every external link lands on. The
 * response is buffered so the record is complete in the first response.
 *
 * Two reads feed the panel: the register filtered to the member's ward (its result count is the
 * ward's commitments, and its rows are the five most recent) and the ledger filtered to the same ward
 * (its three totals are what the ward's record declines, leaves past the answer date and withholds).
 * The ledger's `unanswered` figure is the screen's overdue count, derived by the same twenty-one-day
 * rule the record uses. The screen's separate "submissions" figure has no read in this slice — the
 * ward report's counters (`C-026`) arrive with the Reporting phase — so the panel publishes the
 * figures it can stand behind and names them exactly. That gap is reported to the coordinator.
 */
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import {
  Button,
  CommitmentRow,
  Notice,
  RecordFooter,
  RecordHeader,
  StatusLabel,
  buttonClasses,
  focusRingClasses,
} from '@odp/ui';
import { OfflineNote } from '../(entry)/join/_shared/offline';
import { getMessages, type LaunchLocale } from '../../messages';
import { resolveLocale } from '../../lib/i18n/locale';
import { presentedMemberSessionToken } from '../../lib/session/session-cookies';
import { changeLocaleAction } from './commitments/actions';
import { buildHomeView, type HomeView } from './commitments/_lib/home-view';
import {
  getRecordRuntime,
  readLedger,
  readRegister,
  readSearch,
  type RecordRuntime,
} from './commitments/_lib/runtime';
import { readWardName, resolveMyRecordSession } from './me/_lib/runtime';

/** How many recent commitments the screen shows. */
const RECENT_LIMIT = 5;

/** The ledger's totals are computed from its scope, so one row is enough to read them (`C-025`). */
const LEDGER_TOTALS_LIMIT = 1;

/** The page size the search asks for (`C-038`: default 20, maximum 50). */
const SEARCH_LIMIT = 20;

/** The address the page re-reads when a read failed. */
const SELF = '/';

export async function generateMetadata(): Promise<Metadata> {
  const copy = getMessages(await resolveLocale()).recordHome;
  return { title: copy.title, description: copy.intro };
}

/** One commitment line, in the shared row's own slots. */
function CommitmentRowItem({
  row,
}: {
  readonly row: HomeView['recent']['rows'][number];
}): ReactNode {
  return (
    <CommitmentRow
      href={row.href}
      reference={row.reference}
      pillarLabel={row.pillarLabel}
      detail={
        <span className="flex flex-col">
          {row.detail.map((line) => (
            <span key={line}>{line}</span>
          ))}
        </span>
      }
      flag={row.flag}
      status={{ statusKey: row.statusKey, word: row.statusWord }}
    />
  );
}

/** An inline refusal with its retry. */
function ReadFailure({
  title,
  body,
  retry,
}: {
  readonly title: string;
  readonly body: string;
  readonly retry: string;
}): ReactNode {
  return (
    <Notice
      tone="error"
      role="alert"
      title={title}
      action={
        <a
          href={SELF}
          className={`inline-flex min-h-button items-center underline underline-offset-2 ${focusRingClasses}`}
        >
          {retry}
        </a>
      }
    >
      {body}
    </Notice>
  );
}

/** The two reads the panel needs, each resolved independently so a partial state is possible. */
async function readHome(
  runtime: RecordRuntime,
  wardId: string | undefined,
): Promise<{
  readonly register: Awaited<ReturnType<typeof readRegister>>;
  readonly ledger: Awaited<ReturnType<typeof readLedger>>;
}> {
  const [register, ledger] = await Promise.all([
    readRegister(runtime, {
      ...(wardId === undefined ? {} : { wardId }),
      limit: RECENT_LIMIT,
    }),
    readLedger(runtime, {
      ...(wardId === undefined ? {} : { wardId }),
      limit: LEDGER_TOTALS_LIMIT,
    }),
  ]);
  return { register, ledger };
}

export default async function RecordHomePage({
  searchParams,
}: {
  readonly searchParams: Promise<Readonly<Record<string, string | string[] | undefined>>>;
}) {
  const rawQuery = (await searchParams)['q'];
  const query = typeof rawQuery === 'string' ? rawQuery : null;

  const token = await presentedMemberSessionToken();
  const session = await resolveMyRecordSession(token);
  const locale: LaunchLocale =
    session.kind === 'member' ? session.member.locale : await resolveLocale();
  const messages = getMessages(locale);
  const copy = messages.recordHome;
  const brand = messages.brand;
  const footerCopy = messages.footer;

  const signedIn = session.kind === 'member';
  const wardResolved =
    session.kind === 'member' &&
    session.member.wardStatus === 'resolved' &&
    session.member.wardId !== undefined;
  // A member without a confirmed ward has no ward summary to read, so the page asks for nothing and
  // states the one thing it can: the way to complete the ward (`screens/01` Unresolved ward).
  const unresolved = signedIn && !wardResolved;
  const wardName = wardResolved ? await readWardName(session.member.wardId) : null;

  // A search is its own reading of the record: it replaces the ward summary rather than sitting
  // beside it, so the reader is not asked to compare two different lists (`C-038`).
  const searching = query !== null;
  const runtime = unresolved || searching ? null : await getRecordRuntime();
  const reads =
    runtime === null
      ? null
      : await readHome(runtime, wardResolved ? session.member.wardId : undefined);
  const searchResult = searching
    ? await readSearch(await getRecordRuntime(), { q: query, limit: SEARCH_LIMIT })
    : null;

  const view: HomeView = buildHomeView({
    messages,
    locale,
    signedIn,
    wardScoped: wardResolved,
    register: reads !== null && reads.register.ok ? reads.register : null,
    ledger: reads !== null && reads.ledger.ok ? reads.ledger : null,
    search:
      searchResult !== null && searchResult.ok ? { query: query ?? '', page: searchResult } : null,
  });

  const bothFailed = reads !== null && !reads.register.ok && !reads.ledger.ok;
  const figuresIncomplete = reads !== null && !reads.ledger.ok;
  const showRecord = reads !== null && !bothFailed && view.search === null;

  // A refused search names the field it refused; `C-038` refuses an empty or one-character term.
  const searchRefusal =
    searchResult === null || searchResult.ok
      ? null
      : searchResult.code === 'SERVICE_DEGRADED'
        ? copy.search.degradedBody
        : (() => {
            const reason = searchResult.fields['q'];
            return reason === 'REQUIRED' || reason === 'TOO_SHORT'
              ? copy.search.errors[reason]
              : copy.search.errors.PATTERN_MISMATCH;
          })();

  return (
    <div className="flex min-h-dvh flex-col bg-surface">
      <RecordHeader
        productName={brand.name}
        homeHref="/"
        markSrc="/brand/mark.svg"
        markAlt=""
        menuLabel={footerCopy.navLabel}
        destinations={[
          { href: '/', label: footerCopy.links.commitments },
          { href: '/declined', label: footerCopy.links.ledger },
          { href: '/report-card', label: footerCopy.links.reportCard },
          { href: '/me', label: footerCopy.links.myRecord },
        ]}
        ward={
          signedIn
            ? {
                href: '/join/ward',
                label: wardResolved
                  ? (wardName ?? messages.myRecord.wardUnresolved)
                  : messages.myRecord.wardUnresolved,
              }
            : null
        }
        signIn={
          signedIn
            ? null
            : { href: '/sign-in?returnTo=%2F', label: messages.myRecord.signedOutAction }
        }
      />

      <div className="flex-1 pt-button pb-button tablet:pb-0">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-xl px-lg py-xl">
          <header className="flex flex-col gap-sm">
            <h1 className="font-display text-h1 text-text-primary">{view.heading}</h1>
            <p className="max-w-prose text-body text-text-secondary">{view.intro}</p>
          </header>

          <OfflineNote message={view.offlineNote} />

          {/* The record's one search (`C-038`, `NFR-009`): a plain GET form, so it works without scripting. */}
          <section aria-labelledby="record-search-heading" className="flex flex-col gap-sm">
            <h2 id="record-search-heading" className="font-display text-h2 text-text-primary">
              {copy.search.headingShort}
            </h2>
            <form method="get" action="/" className="flex flex-wrap items-end gap-md">
              <div className="flex flex-col gap-xs">
                <label htmlFor="record-search" className="text-small text-text-primary">
                  {copy.search.label}
                </label>
                <input
                  id="record-search"
                  name="q"
                  type="search"
                  defaultValue={query ?? ''}
                  aria-describedby="record-search-hint"
                  className={`h-input rounded-md border border-border bg-surface px-sm text-body text-text-primary ${focusRingClasses}`}
                />
                <p id="record-search-hint" className="max-w-prose text-small text-text-secondary">
                  {copy.search.hint}
                </p>
              </div>
              <Button variant="secondary" type="submit">
                {copy.search.submit}
              </Button>
            </form>
            {searchRefusal === null ? null : (
              <Notice tone="warning" role="alert">
                {searchRefusal}
              </Notice>
            )}
          </section>

          {view.search === null ? null : (
            <section aria-labelledby="search-results" className="flex flex-col gap-sm">
              <h2 id="search-results" className="font-display text-h2 text-text-primary">
                {view.search.heading}
              </h2>
              <p className="text-body text-text-primary">{view.search.resultLine}</p>

              {view.search.degraded === null ? null : (
                <Notice
                  tone="warning"
                  role="status"
                  title={copy.search.degradedHeading}
                  action={
                    <span className="flex flex-wrap gap-md">
                      <a
                        href={view.search.degraded.fallbackHref}
                        className={`inline-flex min-h-button items-center underline underline-offset-2 ${focusRingClasses}`}
                      >
                        {copy.search.degradedFallback}
                      </a>
                      <a
                        href="/commitments"
                        className={`inline-flex min-h-button items-center underline underline-offset-2 ${focusRingClasses}`}
                      >
                        {copy.search.degradedRegister}
                      </a>
                    </span>
                  }
                >
                  {view.search.degraded.body}
                </Notice>
              )}

              {view.search.emptyLine === null ? null : (
                <p className="max-w-prose text-body text-text-secondary">{view.search.emptyLine}</p>
              )}

              {view.search.results.length === 0 ? null : (
                <ul className="flex list-none flex-col gap-md p-0">
                  {view.search.results.map((result) => (
                    <li
                      key={result.reference}
                      className="flex flex-col gap-xs rounded-md border border-border bg-surface p-md"
                    >
                      <div className="flex flex-wrap items-center gap-sm">
                        <a
                          href={result.href}
                          className={`inline-flex min-h-button items-center text-body-strong text-text-primary underline underline-offset-2 ${focusRingClasses}`}
                        >
                          {result.reference}
                        </a>
                        <span className="text-small text-text-secondary">{result.pillarLabel}</span>
                        {result.statusKey === null ? (
                          <span className="inline-flex items-center rounded-sm bg-neutral-100 px-sm py-xs text-caption text-neutral-900">
                            {result.statusWord}
                          </span>
                        ) : (
                          <StatusLabel statusKey={result.statusKey} word={result.statusWord} />
                        )}
                      </div>
                      <p className="text-body-strong text-text-primary">{result.title}</p>
                      <p className="max-w-prose text-body text-text-secondary">{result.snippet}</p>
                    </li>
                  ))}
                </ul>
              )}

              <div className="flex flex-wrap gap-md">
                <a
                  href={view.search.clearHref}
                  className={`inline-flex min-h-button items-center underline underline-offset-2 ${focusRingClasses}`}
                >
                  {copy.search.clear}
                </a>
                {view.search.nextHref === null ? null : (
                  <a
                    href={view.search.nextHref}
                    className={`inline-flex min-h-button items-center underline underline-offset-2 ${focusRingClasses}`}
                  >
                    {copy.search.more}
                  </a>
                )}
              </div>
            </section>
          )}

          {bothFailed ? (
            <ReadFailure
              title={copy.states.errorHeading}
              body={copy.states.errorBody}
              retry={copy.states.retry}
            />
          ) : null}

          {signedIn && !wardResolved ? (
            <section
              aria-labelledby="ward-unresolved"
              className="flex flex-col gap-sm rounded-md border border-border bg-surface p-md shadow-sm"
            >
              <h2 id="ward-unresolved" className="font-display text-h2 text-text-primary">
                {copy.unresolved.heading}
              </h2>
              <p className="max-w-prose text-body text-text-secondary">{copy.unresolved.body}</p>
              <a href="/join/ward" className={buttonClasses('primary', 'w-fit')}>
                {copy.unresolved.action}
              </a>
            </section>
          ) : null}

          {showRecord ? (
            <>
              <section
                aria-labelledby="ward-summary"
                className="flex flex-col gap-sm rounded-md border border-border bg-surface p-md shadow-sm"
              >
                <h2 id="ward-summary" className="font-display text-h2 text-text-primary">
                  {view.summary.heading}
                </h2>

                {view.summary.emptyBody === null ? (
                  <dl className="flex flex-wrap gap-x-xl gap-y-md">
                    {view.summary.figures.map((figure) => (
                      <div key={figure.label} className="flex flex-col gap-xs">
                        <dt className="text-caption text-text-secondary">{figure.label}</dt>
                        <dd className="text-h2 text-text-primary">
                          {figure.value ?? copy.summary.suppressedMark}
                        </dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <p className="max-w-prose text-body text-text-primary">
                    {view.summary.emptyBody}
                  </p>
                )}

                {view.summary.asAt === null || view.summary.emptyBody !== null ? null : (
                  <p className="text-small text-text-secondary">{view.summary.asAt}</p>
                )}
                <p className="max-w-prose text-small text-text-secondary">
                  {view.summary.scopeNote}
                </p>
                {view.summary.figures.some((figure) => figure.value === null) ? (
                  <p className="max-w-prose text-small text-text-secondary">
                    {view.summary.suppressedNote}
                  </p>
                ) : null}
                {view.summary.signedOutNote === null ? null : (
                  <p className="max-w-prose text-small text-text-secondary">
                    {view.summary.signedOutNote}
                  </p>
                )}
                {figuresIncomplete ? (
                  <p className="max-w-prose text-small text-text-secondary">
                    {copy.states.figuresError}
                  </p>
                ) : null}
                <div className="mt-xs flex flex-wrap gap-md">
                  <a
                    href={view.registerHref}
                    className={`inline-flex min-h-button items-center text-small text-primary-500 underline underline-offset-2 ${focusRingClasses}`}
                  >
                    {view.registerLabel}
                  </a>
                  <a
                    href={view.ledgerHref}
                    className={`inline-flex min-h-button items-center text-small text-primary-500 underline underline-offset-2 ${focusRingClasses}`}
                  >
                    {view.ledgerLabel}
                  </a>
                </div>
              </section>

              <section aria-labelledby="recent-commitments" className="flex flex-col gap-sm">
                <h2 id="recent-commitments" className="font-display text-h2 text-text-primary">
                  {view.recent.heading}
                </h2>
                {view.listError === null ? (
                  view.recent.rows.length === 0 ? (
                    <p className="max-w-prose text-body text-text-secondary">{view.recent.empty}</p>
                  ) : (
                    <ul className="flex list-none flex-col gap-sm p-0">
                      {view.recent.rows.map((row, index) => (
                        <CommitmentRowItem key={`${row.reference}-${String(index)}`} row={row} />
                      ))}
                    </ul>
                  )
                ) : (
                  <ReadFailure
                    title={view.listError.heading}
                    body={view.listError.body}
                    retry={copy.states.retry}
                  />
                )}
                <a
                  href={view.recent.allHref}
                  className={`inline-flex min-h-button w-fit items-center underline underline-offset-2 ${focusRingClasses}`}
                >
                  {view.recent.allLabel}
                </a>
              </section>

              <section aria-labelledby="how-record-works" className="flex flex-col gap-sm">
                <h2 id="how-record-works" className="font-display text-h2 text-text-primary">
                  {view.howHeading}
                </h2>
                {view.howItems.map((item) => (
                  <details
                    key={item.label}
                    className="rounded-md border border-border bg-surface p-md"
                  >
                    <summary
                      className={`cursor-pointer text-body-strong text-text-primary ${focusRingClasses}`}
                    >
                      {item.label}
                    </summary>
                    <p className="mt-xs max-w-prose text-body text-text-secondary">{item.body}</p>
                  </details>
                ))}
              </section>

              <div className="flex flex-wrap gap-md">
                <a href={view.raiseHref} className={buttonClasses('primary')}>
                  {view.raiseLabel}
                </a>
              </div>
            </>
          ) : null}
        </div>
      </div>

      <RecordFooter
        disclosure={footerCopy.disclosure}
        navLabel={footerCopy.navLabel}
        recordLinks={[
          { href: '/commitments', label: footerCopy.links.commitments },
          { href: '/declined', label: footerCopy.links.ledger },
          { href: '/report-card', label: footerCopy.links.reportCard },
          { href: '/me', label: footerCopy.links.myRecord },
        ]}
        privacy={{ href: '/privacy', label: footerCopy.links.privacy }}
        contact={{ href: '/contact', label: footerCopy.links.contact }}
        dataRights={{ href: '/me', label: footerCopy.links.myRecord }}
        languageSwitch={{
          id: 'footer-locale',
          name: 'locale',
          legend: footerCopy.languageLegend,
          action: changeLocaleAction,
          currentValue: locale,
          options: [
            { value: 'en-NG', label: footerCopy.languages['en-NG'] },
            { value: 'yo-NG', label: footerCopy.languages['yo-NG'] },
          ],
          submitLabel: footerCopy.languageApply,
        }}
      />
    </div>
  );
}
