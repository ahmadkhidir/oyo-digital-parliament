'use client';

/**
 * The Decision Composer's form (`screens/16-decision-composer.md`, `C-041`, `C-043`, `C-044`).
 *
 * The form is the screen's one set of fields for all three outcomes. The decision type is the visual
 * focus, and the fields that outcome needs appear beneath it; every field keeps what was typed when a
 * validation or write refusal comes back. The commit's confirmation is a second, server-confirmed
 * step that restates the owner, cost band and date before anything becomes public.
 *
 * The client boundary carries only this interaction. The submission, the live decision, the
 * reservation and the starting values arrive already resolved from the server, and the server action
 * re-checks the session, the role and every field at its own boundary.
 */
import { useActionState, useEffect, useState, type ChangeEvent } from 'react';
import { Button, FieldError, Notice, focusRingClasses } from '@odp/ui';
import type { LaunchLocale, Messages } from '../../../../../../../messages';
import type { DecisionAction, DecisionActionState } from '../actions';
import {
  COMPOSER_COST_BANDS,
  COMPOSER_PILLARS,
  COMPOSER_TYPES,
  costBandLabel,
  formatComposerCalendarDate,
  type ComposerView,
  type DecisionFormValues,
} from '../../../_lib/composer-view';

/** What the form receives from the page. */
export interface ComposerFormProps {
  readonly copy: Messages['staff']['composer'];
  readonly locale: LaunchLocale;
  readonly reference: string;
  readonly view: ComposerView;
  readonly action: DecisionAction;
  readonly initialState: DecisionActionState;
  /** The live decision a revision replaces, or `null` for the first answer. */
  readonly supersedesDecisionId: string | null;
  readonly cancelHref: string;
}

/** Fills a one-placeholder sentence from the catalogue. */
function fill(template: string, values: Readonly<Record<string, string | number>>): string {
  return Object.entries(values).reduce(
    (sentence, [key, value]) => sentence.replaceAll(`{${key}}`, String(value)),
    template,
  );
}

/** Formats a reservation instant in the reader's locale. */
function formatReservation(locale: LaunchLocale, instant: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(instant),
  );
}

/** The field-error sentence for one control, or `null`. */
function fieldError(
  copy: Messages['staff']['composer'],
  state: DecisionActionState,
  field: keyof DecisionFormValues,
): string | null {
  const reason = state.fields?.[field];
  if (reason === undefined) return null;
  const messages = copy.errors;
  switch (field) {
    case 'type':
      return messages.type[reason as keyof typeof messages.type] ?? messages.generic;
    case 'reason':
      return messages.reason[reason as keyof typeof messages.reason] ?? messages.generic;
    case 'owner':
      return messages.owner[reason as keyof typeof messages.owner] ?? messages.generic;
    case 'costBand':
      return messages.costBand[reason as keyof typeof messages.costBand] ?? messages.generic;
    case 'targetDate':
      return messages.targetDate[reason as keyof typeof messages.targetDate] ?? messages.generic;
    case 'pillar':
      return messages.pillar[reason as keyof typeof messages.pillar] ?? messages.generic;
    case 'authority':
      return messages.authority[reason as keyof typeof messages.authority] ?? messages.generic;
    case 'idempotencyKey':
      return null;
    default:
      return messages.generic;
  }
}

/** The sentence for a refusal that is not a field error. */
function causeSentence(copy: Messages['staff']['composer'], cause: string | undefined): string {
  switch (cause) {
    case 'TARGET_DATE_IN_PAST':
      return copy.targetDatePast;
    case 'DIRECTOR_APPROVAL_REQUIRED':
      return copy.directorApproval;
    case 'WARD_UNRESOLVED':
      return copy.wardUnresolved;
    case 'CASE_RESERVED':
      return copy.reserved;
    case 'LIVE_DECISION_EXISTS':
      return copy.liveDecision;
    case 'STALE_SUPERSESSION':
      return copy.staleRevision;
    case 'ROLE_NOT_PERMITTED':
      return copy.noPermission;
    case 'SUBMISSION_WITHHELD':
      return copy.withheldBody;
    case 'SUBMISSION_WITHDRAWN':
      return copy.withdrawnBody;
    case 'SUBMISSION_OUT_OF_AREA':
      return copy.outOfAreaBody;
    case 'SUBMISSION_NOT_FOUND':
      return copy.notFoundBody;
    default:
      return copy.degraded;
  }
}

/** The explanatory sentence under one decision type. */
function typeHint(
  copy: Messages['staff']['composer'],
  type: 'commit' | 'decline' | 'refer',
): string {
  switch (type) {
    case 'commit':
      return copy.type.commitHint;
    case 'decline':
      return copy.type.declineHint;
    case 'refer':
      return copy.type.referHint;
  }
}

/** Every value the confirm step posts back, unchanged. */
function HiddenValues({ values }: { readonly values: DecisionFormValues }) {
  return (
    <>
      {Object.entries(values).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={String(value)} />
      ))}
    </>
  );
}

export function ComposerForm({
  copy,
  locale,
  reference,
  view,
  action,
  initialState,
  supersedesDecisionId,
  cancelHref,
}: ComposerFormProps) {
  const [state, formAction, pending] = useActionState(action, initialState);
  const [values, setValues] = useState<DecisionFormValues>(initialState.values);
  const [dismissed, setDismissed] = useState(false);

  // The action's answer is the record of what was submitted. Copying it back makes the non-JS path
  // behave like the hydrated one: a refused publication re-renders with every field still filled.
  useEffect(() => {
    setValues(state.values);
  }, [state]);

  const set = (field: keyof DecisionFormValues) => (
    event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>,
  ) => {
    const next = event.target.value;
    setValues((current) => ({ ...current, [field]: next }));
  };

  const typeError = fieldError(copy, state, 'type');
  const reasonError = fieldError(copy, state, 'reason');
  const ownerError = fieldError(copy, state, 'owner');
  const costBandError = fieldError(copy, state, 'costBand');
  const targetDateError = fieldError(copy, state, 'targetDate');
  const pillarError = fieldError(copy, state, 'pillar');
  const authorityError = fieldError(copy, state, 'authority');
  const isCommit = values.type === 'commit';
  const isRefer = values.type === 'refer';

  return (
    <div className="flex flex-col gap-xl">
      <section aria-labelledby="submission-heading" className="flex flex-col gap-sm">
        <h2 id="submission-heading" className="font-display text-h2 text-text-primary">
          {copy.submissionHeading}
        </h2>
        <p className="whitespace-pre-line text-body text-text-primary">{view.submission.body}</p>
        <dl className="grid gap-sm text-small tablet:grid-cols-2">
          <div>
            <dt className="text-text-secondary">{copy.wardLabel}</dt>
            <dd className="text-text-primary">{view.submission.wardName ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-text-secondary">{copy.statusLabel}</dt>
            <dd className="text-text-primary">{view.submission.statusLabel}</dd>
          </div>
          <div>
            <dt className="text-text-secondary">{copy.submittedLabel}</dt>
            <dd className="text-text-primary">{view.submission.submittedText}</dd>
          </div>
          <div>
            <dt className="text-text-secondary">{copy.dueLabel}</dt>
            <dd className="text-text-primary">{view.submission.dueText}</dd>
          </div>
          <div>
            <dt className="text-text-secondary">{copy.backingLabel}</dt>
            <dd className="text-text-primary">{view.submission.backingText}</dd>
          </div>
        </dl>
      </section>

      {view.existing === null ? null : (
        <Notice role="status" tone="info" title={copy.conflictHeading}>
          {fill(copy.revisionNotice, {
            version: view.existing.version,
            date: view.existing.publishedText,
          })}{' '}
          {copy.conflictBody}
        </Notice>
      )}

      {state.status === 'saved' && state.saved !== undefined ? (
        <Notice role="status" tone="success">
          {copy.savedNotice}{' '}
          {fill(copy.savedUntil, {
            time: formatReservation(locale, state.saved.reservedUntil),
          })}
        </Notice>
      ) : null}

      {state.status === 'validation' ? (
        <Notice role="alert" tone="error" title={copy.validationHeading}>
          {copy.validationBody}
        </Notice>
      ) : null}

      {state.status === 'error' ? (
        <Notice role="alert" tone="error" title={copy.errorHeading}>
          <p>{causeSentence(copy, state.cause)}</p>
          {state.holder === undefined ? null : (
            <p className="mt-xs">
              {fill(copy.draftHeld, {
                name: state.holder.name,
                time: formatReservation(locale, state.holder.reservedUntil),
              })}
            </p>
          )}
        </Notice>
      ) : null}

      <form
        action={formAction}
        onSubmit={() => setDismissed(false)}
        className="flex flex-col gap-lg"
        noValidate
      >
        <input type="hidden" name="reference" value={reference} />
        <input type="hidden" name="idempotencyKey" value={values.idempotencyKey} />
        {supersedesDecisionId === null ? null : (
          <input type="hidden" name="supersedesDecisionId" value={supersedesDecisionId} />
        )}

        <fieldset className="flex flex-col gap-sm">
          <legend className="text-body-strong text-text-primary">{copy.typeLegend}</legend>
          {typeError === null ? null : <FieldError id="type-error">{typeError}</FieldError>}
          <div className="flex flex-col gap-sm tablet:flex-row">
            {COMPOSER_TYPES.map((type) => (
              <div
                key={type}
                className={`flex min-h-button items-start gap-sm rounded-sm border p-sm ${
                  values.type === type
                    ? 'border-primary-500 bg-primary-100'
                    : 'border-border bg-surface'
                } ${focusRingClasses}`}
              >
                <input
                  id={`decision-type-${type}`}
                  type="radio"
                  name="type"
                  value={type}
                  checked={values.type === type}
                  onChange={set('type')}
                  required
                  className="mt-xs"
                  aria-describedby={typeError === null ? undefined : 'type-error'}
                />
                <span>
                  <label
                    htmlFor={`decision-type-${type}`}
                    className="block cursor-pointer text-body-strong text-text-primary"
                  >
                    {copy.type[type]}
                  </label>
                  <span className="block text-small text-text-secondary">
                    {typeHint(copy, type)}
                  </span>
                </span>
              </div>
            ))}
          </div>
        </fieldset>

        {isCommit ? (
          <div className="grid gap-lg tablet:grid-cols-2">
            <div className="flex flex-col gap-xs">
              <label htmlFor="owner" className="text-small text-text-primary">
                {copy.owner.label}
              </label>
              <p id="owner-hint" className="text-small text-text-secondary">
                {copy.owner.hint}
              </p>
              <input
                id="owner"
                name="owner"
                value={values.owner}
                onChange={set('owner')}
                maxLength={160}
                required
                aria-invalid={ownerError === null ? undefined : true}
                aria-describedby={ownerError === null ? 'owner-hint' : 'owner-hint owner-error'}
                className="min-h-button rounded-sm border border-border bg-surface px-sm text-body text-text-primary"
              />
              {ownerError === null ? null : <FieldError id="owner-error">{ownerError}</FieldError>}
            </div>

            <div className="flex flex-col gap-xs">
              <label htmlFor="costBand" className="text-small text-text-primary">
                {copy.costBand.label}
              </label>
              <p id="costBand-hint" className="text-small text-text-secondary">
                {copy.costBand.hint}
              </p>
              <select
                id="costBand"
                name="costBand"
                value={values.costBand}
                onChange={set('costBand')}
                required
                aria-invalid={costBandError === null ? undefined : true}
                aria-describedby={
                  costBandError === null ? 'costBand-hint' : 'costBand-hint costBand-error'
                }
                className="min-h-button rounded-sm border border-border bg-surface px-sm text-body text-text-primary"
              >
                <option value="">{copy.costBand.choose}</option>
                {COMPOSER_COST_BANDS.map((band) => (
                  <option key={band} value={band}>
                    {copy.costBand.options[band]}
                  </option>
                ))}
              </select>
              {costBandError === null ? null : (
                <FieldError id="costBand-error">{costBandError}</FieldError>
              )}
            </div>

            <div className="flex flex-col gap-xs">
              <label htmlFor="targetDate" className="text-small text-text-primary">
                {copy.targetDate.label}
              </label>
              <p id="targetDate-hint" className="text-small text-text-secondary">
                {copy.targetDate.hint}
              </p>
              <input
                id="targetDate"
                name="targetDate"
                type="date"
                value={values.targetDate}
                onChange={set('targetDate')}
                required
                aria-invalid={targetDateError === null ? undefined : true}
                aria-describedby={
                  targetDateError === null ? 'targetDate-hint' : 'targetDate-hint targetDate-error'
                }
                className="min-h-button rounded-sm border border-border bg-surface px-sm text-body text-text-primary"
              />
              {targetDateError === null ? null : (
                <FieldError id="targetDate-error">{targetDateError}</FieldError>
              )}
            </div>

            <div className="flex flex-col gap-xs">
              <label htmlFor="pillar" className="text-small text-text-primary">
                {copy.pillar.label}
              </label>
              <p id="pillar-hint" className="text-small text-text-secondary">
                {copy.pillar.hint}
              </p>
              <select
                id="pillar"
                name="pillar"
                value={values.pillar}
                onChange={set('pillar')}
                required
                aria-invalid={pillarError === null ? undefined : true}
                aria-describedby={pillarError === null ? 'pillar-hint' : 'pillar-hint pillar-error'}
                className="min-h-button rounded-sm border border-border bg-surface px-sm text-body text-text-primary"
              >
                <option value="">{copy.pillar.choose}</option>
                {COMPOSER_PILLARS.map((pillar) => (
                  <option key={pillar} value={pillar}>
                    {copy.pillar.options[pillar]}
                  </option>
                ))}
              </select>
              {pillarError === null ? null : (
                <FieldError id="pillar-error">{pillarError}</FieldError>
              )}
            </div>
          </div>
        ) : null}

        {isRefer ? (
          <div className="flex flex-col gap-xs">
            <label htmlFor="authority" className="text-small text-text-primary">
              {copy.authority.label}
            </label>
            <p id="authority-hint" className="text-small text-text-secondary">
              {copy.authority.hint}
            </p>
            <input
              id="authority"
              name="authority"
              value={values.authority}
              onChange={set('authority')}
              maxLength={200}
              required
              aria-invalid={authorityError === null ? undefined : true}
              aria-describedby={
                authorityError === null ? 'authority-hint' : 'authority-hint authority-error'
              }
              className="min-h-button rounded-sm border border-border bg-surface px-sm text-body text-text-primary"
            />
            {authorityError === null ? null : (
              <FieldError id="authority-error">{authorityError}</FieldError>
            )}
          </div>
        ) : null}

        <div className="flex flex-col gap-xs">
          <label htmlFor="reason" className="text-small text-text-primary">
            {copy.reason.label}
          </label>
          <p id="reason-hint" className="text-small text-text-secondary">
            {copy.reason.hint}
          </p>
          <textarea
            id="reason"
            name="reason"
            value={values.reason}
            onChange={set('reason')}
            rows={5}
            maxLength={2000}
            required
            aria-invalid={reasonError === null ? undefined : true}
            aria-describedby={reasonError === null ? 'reason-hint' : 'reason-hint reason-error'}
            className="rounded-sm border border-border bg-surface px-sm py-xs text-body text-text-primary"
          />
          {reasonError === null ? null : <FieldError id="reason-error">{reasonError}</FieldError>}
        </div>

        <div className="flex flex-wrap items-center gap-md">
          {supersedesDecisionId === null ? (
            <Button
              type="submit"
              name="intent"
              value="save-draft"
              variant="outline"
              isLoading={pending}
            >
              {pending ? copy.savingDraft : copy.saveDraft}
            </Button>
          ) : null}
          <Button
            type="submit"
            name="intent"
            value={isCommit ? 'preview' : 'publish'}
            variant="primary"
            isLoading={pending}
            disabled={pending}
          >
            {pending ? copy.publishing : isCommit ? copy.preview : copy.publish}
          </Button>
        </div>
      </form>

      {state.status === 'confirm' && !dismissed ? (
        <section
          role="dialog"
          aria-labelledby="confirm-heading"
          className="flex flex-col gap-md rounded-md border border-primary-300 bg-surface p-md"
        >
          <h2 id="confirm-heading" className="font-display text-h3 text-text-primary">
            {copy.previewHeading}
          </h2>
          <p className="text-body text-text-primary">{copy.previewBody}</p>
          <dl className="grid gap-sm text-small tablet:grid-cols-2">
            <div>
              <dt className="text-text-secondary">{copy.previewOwner}</dt>
              <dd className="text-text-primary">{state.values.owner}</dd>
            </div>
            <div>
              <dt className="text-text-secondary">{copy.previewCostBand}</dt>
              <dd className="text-text-primary">
                {costBandLabel(copy, state.values.costBand)}
              </dd>
            </div>
            <div>
              <dt className="text-text-secondary">{copy.previewTargetDate}</dt>
              <dd className="text-text-primary">
                {formatComposerCalendarDate(locale, state.values.targetDate)}
              </dd>
            </div>
            <div>
              <dt className="text-text-secondary">{copy.previewPillar}</dt>
              <dd className="text-text-primary">{copy.pillar.options[
                state.values.pillar as keyof typeof copy.pillar.options
              ] ?? state.values.pillar}</dd>
            </div>
          </dl>
          <form action={formAction} className="flex flex-wrap items-center gap-md">
            <input type="hidden" name="reference" value={reference} />
            <input type="hidden" name="intent" value="publish" />
            {supersedesDecisionId === null ? null : (
              <input type="hidden" name="supersedesDecisionId" value={supersedesDecisionId} />
            )}
            <HiddenValues values={state.values} />
            <Button type="submit" variant="primary" isLoading={pending} disabled={pending}>
              {pending ? copy.publishing : copy.confirmPublish}
            </Button>
            <a
              href={cancelHref}
              onClick={() => setDismissed(true)}
              className={`inline-flex min-h-button items-center text-primary-500 underline underline-offset-2 ${focusRingClasses}`}
            >
              {copy.cancel}
            </a>
          </form>
        </section>
      ) : null}
    </div>
  );
}
