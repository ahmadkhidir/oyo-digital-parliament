/**
 * The Public Ledger, in every state (`screens/09-public-ledger.md`, `C-025`, `FEAT-008`).
 *
 * The page owns the read, the ward filter and the state; this component renders them. The screen
 * file's order is kept: the totals first, because the number is the statement and the rows are its
 * evidence; then the ward filter and the register link; then the rows, each with its outcome label,
 * its decision in full or its public legal note; then the page controls.
 *
 * The filter is a plain GET form, so it works with scripting disabled. A withheld entry keeps its
 * row and shows the note that explains it; a withdrawn entry keeps its row and its label. Nothing is
 * removed here, because a total must never fall because an item was taken down (`FEAT-008`).
 */
import type { ReactNode } from 'react';
import { Button, DecisionReasonBlock, Notice, StatusLabel, focusRingClasses } from '@odp/ui';
import { interpolate } from '../../../../lib/i18n/format';
import { MediaIndicatorBadge } from '../../../../lib/format/media-indicator';
import type { Messages } from '../../../../messages';
import type { LedgerFilters } from '../_lib/filters';
import type { WardFilterChoices } from '../../commitments/_lib/runtime';
import type { LedgerEntryView, LedgerTotalView, LedgerView } from '../_lib/view';

/** The catalogue slice this component words. */
type LedgerCopy = Messages['ledger'];

/** One ledger row. */
function Entry({
  entry,
  mediaIndicatorCopy,
}: {
  readonly entry: LedgerEntryView;
  readonly mediaIndicatorCopy: Messages['mediaIndicator'];
}): ReactNode {
  return (
    <li className="flex flex-col gap-sm border-b border-border py-lg last:border-b-0">
      <div className="flex flex-wrap items-center gap-sm">
        <a
          href={entry.href}
          className={`inline-flex min-h-button items-center text-body-strong text-text-primary underline underline-offset-2 ${focusRingClasses}`}
        >
          {entry.reference}
        </a>
        <StatusLabel statusKey={entry.outcomeKey} word={entry.outcomeWord} />
        {/* `C-025` `media` indicator; a withheld entry carries none; no media served. */}
        <MediaIndicatorBadge copy={mediaIndicatorCopy} indicator={entry.media} />
      </div>
      <div className="flex flex-col gap-xs">
        <p className="text-small text-text-secondary">{entry.wardLine}</p>
        <p className="text-small text-text-secondary">{entry.submittedLine}</p>
        {entry.overdueLine === null ? null : (
          <p className="text-small text-text-primary">{entry.overdueLine}</p>
        )}
      </div>
      {entry.decision === null ? null : (
        <DecisionReasonBlock
          decision={entry.decision.title}
          signatory={entry.decision.signatory}
          reason={entry.decision.reason}
        />
      )}
      {entry.legalNote === null ? null : (
        <div className="flex flex-col gap-xs rounded-sm border border-warning-300 bg-warning-100 p-sm">
          <p className="text-caption text-warning-900">{entry.legalNoteLabel}</p>
          <p className="text-body text-warning-900">{entry.legalNote}</p>
        </div>
      )}
    </li>
  );
}

/** The figures above the rows. */
function Totals({
  heading,
  totals,
  periodLine,
  asAt,
  note,
}: {
  readonly heading: string;
  readonly totals: readonly LedgerTotalView[];
  readonly periodLine: string;
  readonly asAt: string;
  readonly note: string;
}): ReactNode {
  return (
    <section
      aria-labelledby="ledger-totals"
      className="flex flex-col gap-sm border-y border-border py-lg"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-sm">
        <h2 id="ledger-totals" className="font-display text-h3 text-text-primary">
          {heading}
        </h2>
        <p className="text-small text-text-secondary">{asAt}</p>
      </div>
      <dl className="flex flex-wrap gap-x-xl gap-y-md">
        {totals.map((total) => (
          <div key={total.label} className="flex flex-col gap-xs">
            <dt className="text-caption text-text-secondary">{total.label}</dt>
            <dd className="font-display text-display text-text-primary">{total.value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-small text-text-primary">{periodLine}</p>
      <p className="max-w-prose text-small text-text-secondary">{note}</p>
    </section>
  );
}

/** The ward filter, as one plain GET form. */
function FilterForm({
  copy,
  filters,
  choices,
  wardUnavailable,
}: {
  readonly copy: LedgerCopy;
  readonly filters: LedgerFilters;
  readonly choices: WardFilterChoices | null;
  readonly wardUnavailable: boolean;
}): ReactNode {
  return (
    <section aria-labelledby="ledger-filters" className="flex flex-col gap-sm">
      <h2 id="ledger-filters" className="font-display text-h3 text-text-primary">
        {copy.filters.heading}
      </h2>
      {wardUnavailable ? (
        <p className="max-w-prose text-small text-text-secondary">{copy.filters.wardUnavailable}</p>
      ) : null}
      <form method="get" action="/declined" className="flex flex-wrap items-end gap-md">
        {choices === null ? null : (
          <div className="flex w-full max-w-xs flex-col gap-xs">
            <label htmlFor="ledger-ward" className="text-small text-text-primary">
              {copy.filters.ward}
            </label>
            <select
              id="ledger-ward"
              name="ward"
              defaultValue={filters.wardId ?? ''}
              className={`h-input w-full rounded-md border border-border bg-surface px-sm text-body text-text-primary ${focusRingClasses}`}
            >
              <option value="">{copy.filters.allWards}</option>
              {choices.wards.map((ward) => (
                <option key={ward.id} value={ward.id}>
                  {ward.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <Button variant="secondary" type="submit" className="w-full tablet:w-fit">
          {copy.filters.apply}
        </Button>
      </form>
    </section>
  );
}

/** The page controls. */
function Pager({
  copy,
  view,
}: {
  readonly copy: LedgerCopy;
  readonly view: LedgerView;
}): ReactNode {
  if (view.nextHref === null && view.firstHref === null) return null;
  return (
    <nav aria-label={copy.pager.label} className="flex flex-wrap gap-md">
      {view.firstHref === null ? null : (
        <a
          href={view.firstHref}
          className={`inline-flex min-h-button items-center underline underline-offset-2 ${focusRingClasses}`}
        >
          {view.firstLabel}
        </a>
      )}
      {view.nextHref === null ? null : (
        <a
          href={view.nextHref}
          className={`inline-flex min-h-button items-center underline underline-offset-2 ${focusRingClasses}`}
        >
          {view.nextLabel}
        </a>
      )}
    </nav>
  );
}

/** What the page decided the screen is showing. */
export type LedgerState =
  | { readonly kind: 'loaded'; readonly view: LedgerView }
  | { readonly kind: 'empty'; readonly view: LedgerView }
  | {
      readonly kind: 'partial';
      readonly view: LedgerView;
      readonly asAt: string;
      readonly retryHref: string;
    }
  | { readonly kind: 'error'; readonly retryHref: string };

export interface PublicLedgerScreenProps {
  readonly messages: Messages;
  readonly state: LedgerState;
  readonly filters: LedgerFilters;
  readonly choices: WardFilterChoices | null;
  readonly wardUnavailable: boolean;
}

/**
 * The screen.
 *
 * @param props - The state the page resolved, the filters, and the wards the filter offers.
 */
export function PublicLedgerScreen({
  messages,
  state,
  filters,
  choices,
  wardUnavailable,
}: PublicLedgerScreenProps): ReactNode {
  const copy = messages.ledger;

  if (state.kind === 'error') {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-2xl px-lg py-2xl">
        <h1 className="font-display text-display text-text-primary">{copy.heading}</h1>
        <Notice
          tone="error"
          role="alert"
          title={copy.states.errorHeading}
          action={
            <a
              href={state.retryHref}
              className={`inline-flex min-h-button items-center underline underline-offset-2 ${focusRingClasses}`}
            >
              {copy.states.retry}
            </a>
          }
        >
          {copy.states.errorBody}
        </Notice>
      </div>
    );
  }

  const { view } = state;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-2xl px-lg py-2xl">
      <header className="flex flex-col gap-md">
        <h1 className="font-display text-display text-text-primary">{view.heading}</h1>
        <p className="max-w-prose text-body text-text-secondary">{view.intro}</p>
      </header>

      <Totals
        heading={view.totalsHeading}
        totals={view.totals}
        periodLine={view.periodLine}
        asAt={view.totalsAsAt}
        note={view.note}
      />

      {state.kind === 'partial' ? null : (
        <FilterForm
          copy={copy}
          filters={filters}
          choices={choices}
          wardUnavailable={wardUnavailable}
        />
      )}

      <a
        href={view.registerHref}
        className={`inline-flex min-h-button w-fit items-center text-small text-primary-500 underline underline-offset-2 ${focusRingClasses}`}
      >
        {view.registerLabel}
      </a>

      {state.kind === 'partial' ? (
        <Notice
          tone="warning"
          role="status"
          title={copy.states.partialHeading}
          action={
            <a
              href={state.retryHref}
              className={`inline-flex min-h-button items-center underline underline-offset-2 ${focusRingClasses}`}
            >
              {copy.states.retry}
            </a>
          }
        >
          {interpolate(copy.states.partialBody, { date: state.asAt })}
        </Notice>
      ) : null}

      {state.kind === 'empty' ? (
        <Notice tone="neutral" role="status" title={view.emptyHeading}>
          {view.emptyBody}
        </Notice>
      ) : null}

      {state.kind === 'loaded' ? (
        <>
          <ul aria-label={view.entriesLabel} className="flex list-none flex-col gap-md p-0">
            {view.entries.map((entry) => (
              <Entry
                key={entry.reference}
                entry={entry}
                mediaIndicatorCopy={messages.mediaIndicator}
              />
            ))}
          </ul>
          <Pager copy={copy} view={view} />
        </>
      ) : null}
    </div>
  );
}
