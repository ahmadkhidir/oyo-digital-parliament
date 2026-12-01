/**
 * The Commitment Register, in every state (`screens/08-commitment-register.md`, `C-024`, `FEAT-007`).
 *
 * The page owns the read, the filters and the state; this component renders them and decides
 * nothing. The screen file's order is kept: the totals first (they are the register's own figures),
 * then the filters, then the result count and the ledger link, then the rows, then the page controls.
 *
 * The filter is a plain GET form, so it works with scripting disabled and a chosen view survives a
 * reload in the address. The ledger link renders in every state that shows the register at all,
 * because `C-024` will not let a filter remove it.
 */
import type { ReactNode } from 'react';
import { DECISION_COMMITMENT_STATUSES, DECISION_PILLARS } from '@odp/domain';
import { Button, CommitmentRow, Notice, focusRingClasses } from '@odp/ui';
import { interpolate } from '../../../../lib/i18n/format';
import type { Messages } from '../../../../messages';
import type { RegisterFilters } from '../_lib/filters';
import type { WardFilterChoices } from '../_lib/runtime';
import type { RegisterTotalView, RegisterView } from '../_lib/view';

/** The catalogue slice this component words. */
type RegisterCopy = Messages['commitments'];

/** The figures above the list. */
function Totals({
  heading,
  note,
  totals,
  asAt,
}: {
  readonly heading: string;
  readonly note: string;
  readonly totals: readonly RegisterTotalView[];
  readonly asAt: string | null;
}): ReactNode {
  return (
    <section
      aria-labelledby="register-totals"
      className="flex flex-col gap-sm border-y border-border py-lg"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-sm">
        <h2 id="register-totals" className="font-display text-h3 text-text-primary">
          {heading}
        </h2>
        {asAt === null ? null : <p className="text-small text-text-secondary">{asAt}</p>}
      </div>
      <dl className="flex flex-wrap gap-x-xl gap-y-md">
        {totals.map((total) => (
          <div key={total.label} className="flex flex-col gap-xs">
            <dt className="text-caption text-text-secondary">{total.label}</dt>
            <dd className="font-display text-h2 text-text-primary">{total.value}</dd>
          </div>
        ))}
      </dl>
      <p className="max-w-prose text-small text-text-secondary">{note}</p>
    </section>
  );
}

/** The ward, pillar and status selects, as one plain GET form. */
function FilterForm({
  copy,
  messages,
  filters,
  choices,
  wardUnavailable,
}: {
  readonly copy: RegisterCopy;
  readonly messages: Messages;
  readonly filters: RegisterFilters;
  readonly choices: WardFilterChoices | null;
  readonly wardUnavailable: boolean;
}): ReactNode {
  const selectClasses = `h-input w-full rounded-md border border-border bg-surface px-sm text-body text-text-primary ${focusRingClasses}`;

  return (
    <section aria-labelledby="register-filters" className="flex flex-col gap-md">
      <h2 id="register-filters" className="font-display text-h3 text-text-primary">
        {copy.filters.heading}
      </h2>
      {wardUnavailable ? (
        <p className="max-w-prose text-small text-text-secondary">{copy.filters.wardUnavailable}</p>
      ) : null}
      <form
        method="get"
        action="/commitments"
        className="grid items-end gap-md tablet:grid-cols-2 desktop:grid-cols-4"
      >
        {choices === null ? null : (
          <>
            <div className="flex flex-col gap-xs">
              <label htmlFor="register-ward" className="text-small text-text-primary">
                {copy.filters.ward}
              </label>
              <select
                id="register-ward"
                name="ward"
                defaultValue={filters.wardId ?? ''}
                className={selectClasses}
              >
                <option value="">{copy.filters.allWards}</option>
                {choices.wards.map((ward) => (
                  <option key={ward.id} value={ward.id}>
                    {ward.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-xs">
              <label htmlFor="register-area" className="text-small text-text-primary">
                {copy.filters.area}
              </label>
              <select
                id="register-area"
                name="area"
                defaultValue={filters.localGovernmentArea ?? ''}
                className={selectClasses}
              >
                <option value="">{copy.filters.allAreas}</option>
                {choices.areas.map((area) => (
                  <option key={area} value={area}>
                    {area}
                  </option>
                ))}
              </select>
            </div>
          </>
        )}
        <div className="flex flex-col gap-xs">
          <label htmlFor="register-pillar" className="text-small text-text-primary">
            {copy.filters.pillar}
          </label>
          <select
            id="register-pillar"
            name="pillar"
            defaultValue={filters.pillar ?? ''}
            className={selectClasses}
          >
            <option value="">{copy.filters.allPillars}</option>
            {DECISION_PILLARS.map((pillar) => (
              <option key={pillar} value={pillar}>
                {messages.submit.pillar.options[pillar]}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-xs">
          <label htmlFor="register-status" className="text-small text-text-primary">
            {copy.filters.status}
          </label>
          <select
            id="register-status"
            name="status"
            defaultValue={filters.status ?? ''}
            className={selectClasses}
          >
            <option value="">{copy.filters.allStatuses}</option>
            {DECISION_COMMITMENT_STATUSES.map((status) => (
              <option key={status} value={status}>
                {messages.submissionDetail.commitment.statuses[status]}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-end tablet:col-span-2 desktop:col-span-4 desktop:justify-end">
          <Button variant="secondary" type="submit" className="w-full tablet:w-fit">
            {copy.filters.apply}
          </Button>
        </div>
      </form>
    </section>
  );
}

/** The commitment lines, in the shared row's own slots. */
function Rows({
  copy,
  view,
}: {
  readonly copy: RegisterCopy;
  readonly view: RegisterView;
}): ReactNode {
  return (
    <ul aria-label={copy.listLabel} className="flex list-none flex-col gap-sm p-0">
      {view.rows.map((row, index) => (
        <CommitmentRow
          key={`${row.reference}-${row.statusKey}-${String(index)}`}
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
      ))}
    </ul>
  );
}

/** The filters in force, each with the way back to the unfiltered register. */
function ActiveFilters({
  copy,
  view,
}: {
  readonly copy: RegisterCopy;
  readonly view: RegisterView;
}): ReactNode {
  return (
    <ul className="flex flex-wrap gap-x-lg gap-y-xs">
      {view.activeFilters.map((filter) => (
        <li key={filter.kind} className="text-small text-text-secondary">
          <span className="text-text-primary">
            {filter.label}: {filter.value}
          </span>{' '}
          <a
            href={filter.clearHref}
            aria-label={interpolate(copy.filters.clearNamed, { filter: filter.label })}
            className={`underline underline-offset-2 ${focusRingClasses}`}
          >
            {copy.filters.clearOne}
          </a>
        </li>
      ))}
    </ul>
  );
}

/** The page controls: back to the newest rows, and on to the next page. */
function Pager({
  copy,
  view,
}: {
  readonly copy: RegisterCopy;
  readonly view: RegisterView;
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
export type RegisterState =
  | { readonly kind: 'loaded'; readonly view: RegisterView }
  | { readonly kind: 'empty'; readonly view: RegisterView }
  | { readonly kind: 'never'; readonly view: RegisterView }
  | {
      readonly kind: 'partial';
      readonly view: RegisterView;
      readonly asAt: string;
      readonly retryHref: string;
    }
  | { readonly kind: 'error'; readonly retryHref: string }
  | { readonly kind: 'invalid'; readonly reason: string; readonly clearHref: string };

export interface CommitmentRegisterScreenProps {
  readonly messages: Messages;
  readonly state: RegisterState;
  readonly filters: RegisterFilters;
  readonly choices: WardFilterChoices | null;
  readonly wardUnavailable: boolean;
}

/**
 * The screen.
 *
 * @param props - The state the page resolved, the filters, and the wards the filter offers.
 */
export function CommitmentRegisterScreen({
  messages,
  state,
  filters,
  choices,
  wardUnavailable,
}: CommitmentRegisterScreenProps): ReactNode {
  const copy = messages.commitments;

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

  if (state.kind === 'invalid') {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-2xl px-lg py-2xl">
        <h1 className="font-display text-display text-text-primary">{copy.heading}</h1>
        <Notice
          tone="warning"
          role="alert"
          title={copy.states.invalidHeading}
          action={
            <a
              href={state.clearHref}
              className={`inline-flex min-h-button items-center underline underline-offset-2 ${focusRingClasses}`}
            >
              {copy.filters.clear}
            </a>
          }
        >
          {state.reason}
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
        note={view.totalsNote}
        totals={view.totals}
        asAt={view.totalsAsAt}
      />

      {state.kind === 'partial' ? null : (
        <FilterForm
          copy={copy}
          messages={messages}
          filters={filters}
          choices={choices}
          wardUnavailable={wardUnavailable}
        />
      )}

      <div className="flex flex-wrap items-baseline justify-between gap-sm">
        <p className="text-body text-text-primary">{view.resultLine}</p>
        <a
          href={view.ledgerHref}
          className={`inline-flex min-h-button items-center text-small text-primary-500 underline underline-offset-2 ${focusRingClasses}`}
        >
          {view.ledgerLabel}
        </a>
      </div>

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

      {state.kind === 'never' ? (
        <Notice tone="neutral" role="status" title={copy.states.neverHeading}>
          {interpolate(copy.states.neverBody, { date: view.readAt ?? '' })}
        </Notice>
      ) : null}

      {state.kind === 'empty' ? (
        <section
          aria-labelledby="register-empty"
          className="flex flex-col gap-md rounded-md border border-primary-300 bg-primary-100 p-lg"
        >
          <h2 id="register-empty" className="font-display text-h3 text-primary-900">
            {copy.states.emptyHeading}
          </h2>
          <p className="max-w-prose text-body text-primary-900">{copy.states.emptyBody}</p>
          <ActiveFilters copy={copy} view={view} />
          <a
            href={view.clearHref}
            className={`inline-flex min-h-button w-fit items-center text-primary-900 underline underline-offset-2 ${focusRingClasses}`}
          >
            {view.clearLabel}
          </a>
        </section>
      ) : null}

      {state.kind === 'loaded' ? (
        <>
          <Rows copy={copy} view={view} />
          <Pager copy={copy} view={view} />
        </>
      ) : null}
    </div>
  );
}
