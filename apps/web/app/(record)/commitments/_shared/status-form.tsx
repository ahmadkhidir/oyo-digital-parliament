'use client';

/**
 * One commitment's status control, in Staff mode (`screens/08-commitment-register.md`, `C-045`).
 *
 * The screen declares four states around this control: Staff mode (the form on every commitment),
 * Confirming (a second, server-confirmed step that restates the commitment, the destination and the
 * reason), Validation error (the reason or the status named, nothing written) and Success, plus the
 * Refused, Error and Offline states the action and the browser can produce. The form never decides
 * the role or the rule: it posts to the server action, which re-resolves the session and the role,
 * and renders the answer that comes back.
 *
 * The select deliberately starts on no status. A same-status move is a conflict the screen declares
 * (`STATUS_UNCHANGED`), reachable by choosing the status the commitment already holds, so the control
 * offers the four statuses and no silent no-op.
 */
import { useActionState, useEffect, useState, type ReactNode } from 'react';
import { FieldError, Notice, focusRingClasses } from '@odp/ui';
import { interpolate } from '../../../../lib/i18n/format';
import type { Messages } from '../../../../messages';
import { OfflineNote, GuardedSubmit } from '../../../../components/offline-note';
import type {
  StatusChangeAction,
  StatusChangeActionState,
  StatusChangeValues,
} from '../_lib/status-change';

/** The catalogue slice this form words. */
type StatusCopy = Messages['commitments']['staff'];

/** One status the select offers, already translated. */
export interface StatusOption {
  readonly value: string;
  readonly label: string;
}

export interface CommitmentStatusFormProps {
  readonly copy: StatusCopy;
  /** The submission record the commitment answers, for the Success state's next action. */
  readonly recordHref: string;
  readonly statusOptions: readonly StatusOption[];
  /**
   * The state the form starts from. The page hands it the idle state for its commitment, with the
   * idempotency key it minted for this render; the action's answers carry the values from then on.
   */
  readonly initialState: StatusChangeActionState;
  readonly action: StatusChangeAction;
}

/** The value an option names, or the raw token when the catalogue has no word for it. */
function statusWord(options: readonly StatusOption[], value: string): string {
  return options.find((option) => option.value === value)?.label ?? value;
}

/** The sentence for a field refusal, by the field and the `C-001` reason token. */
function fieldSentence(copy: StatusCopy, field: 'reason' | 'toStatus', reason: string): string {
  const table = field === 'reason' ? copy.fields.reason : copy.fields.toStatus;
  return (table as Readonly<Record<string, string>>)[reason] ?? copy.fields.generic;
}

/** The sentence for a refusal that is not a field error. */
function causeSentence(copy: StatusCopy, cause: string | undefined): string {
  switch (cause) {
    case 'STATUS_UNCHANGED':
      return copy.error.unchanged;
    case 'STATUS_CHANGED':
      return copy.error.moved;
    case 'COMMITMENT_NOT_FOUND':
      return copy.error.notFound;
    default:
      return copy.error.degraded;
  }
}

/** Every value the confirmed step posts back unchanged. */
function HiddenValues({ values }: { readonly values: StatusChangeValues }): ReactNode {
  return (
    <>
      {Object.entries(values).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={String(value)} />
      ))}
    </>
  );
}

export function CommitmentStatusForm({
  copy,
  recordHref,
  statusOptions,
  initialState,
  action,
}: CommitmentStatusFormProps): ReactNode {
  const [state, formAction] = useActionState(action, initialState);
  const [values, setValues] = useState<StatusChangeValues>(initialState.values);
  const [dismissed, setDismissed] = useState(false);

  // The action's answer records what was submitted. Copying it back keeps the non-JS path behaving
  // like the hydrated one: a refused change re-renders with the reason and the chosen status intact.
  useEffect(() => {
    setValues(state.values);
    if (state.status !== 'confirm') setDismissed(false);
  }, [state]);

  const reasonError =
    state.fields?.reason === undefined ? null : fieldSentence(copy, 'reason', state.fields.reason);
  const statusError =
    state.fields?.toStatus === undefined
      ? null
      : fieldSentence(copy, 'toStatus', state.fields.toStatus);
  const prefix = `commitment-${values.commitmentId}`;

  return (
    <li className="flex flex-col gap-md pb-md">
      <section
        aria-label={interpolate(copy.control.formLabel, { reference: values.reference })}
        className="flex flex-col gap-md"
      >
        {state.status === 'success' && state.result !== undefined ? (
          <Notice role="status" tone="success" title={copy.success.heading}>
            <p>
              {interpolate(copy.success.body, {
                status: statusWord(statusOptions, state.result.status),
              })}
            </p>
            <a
              href={recordHref}
              className={`mt-xs inline-flex min-h-button items-center text-primary-500 underline underline-offset-2 ${focusRingClasses}`}
            >
              {copy.success.open}
            </a>
          </Notice>
        ) : null}

        {state.status === 'validation' ? (
          <Notice role="alert" tone="error" title={copy.validation.heading}>
            {copy.validation.body}
          </Notice>
        ) : null}

        {state.status === 'refused' ? (
          <Notice role="alert" tone="error" title={copy.refused.heading}>
            {copy.refused.body}
          </Notice>
        ) : null}

        {state.status === 'error' ? (
          <Notice role="alert" tone="error" title={copy.error.heading}>
            <p>{causeSentence(copy, state.error?.cause)}</p>
            <p className="mt-xs">{copy.error.body}</p>
          </Notice>
        ) : null}

        <form action={formAction} className="flex flex-col gap-sm" noValidate>
          <input type="hidden" name="commitmentId" value={values.commitmentId} />
          <input type="hidden" name="reference" value={values.reference} />
          <input type="hidden" name="idempotencyKey" value={values.idempotencyKey} />
          <input type="hidden" name="intent" value="preview" />

          <div className="grid gap-sm tablet:grid-cols-2">
            <div className="flex flex-col gap-xs">
              <label htmlFor={`${prefix}-status`} className="text-small text-text-primary">
                {copy.control.label}
              </label>
              <select
                id={`${prefix}-status`}
                name="toStatus"
                value={values.toStatus}
                onChange={(event) =>
                  setValues((current) => ({ ...current, toStatus: event.target.value }))
                }
                aria-invalid={statusError === null ? undefined : true}
                aria-describedby={statusError === null ? undefined : `${prefix}-status-error`}
                className={`h-input w-full rounded-md border border-border bg-surface px-sm text-body text-text-primary ${focusRingClasses}`}
              >
                <option value="">{copy.control.choose}</option>
                {statusOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              {statusError === null ? null : (
                <FieldError id={`${prefix}-status-error`}>{statusError}</FieldError>
              )}
            </div>

            <div className="flex flex-col gap-xs">
              <label htmlFor={`${prefix}-reason`} className="text-small text-text-primary">
                {copy.reason.label}
              </label>
              <p id={`${prefix}-reason-hint`} className="text-small text-text-secondary">
                {copy.reason.hint}
              </p>
              <textarea
                id={`${prefix}-reason`}
                name="reason"
                value={values.reason}
                onChange={(event) =>
                  setValues((current) => ({ ...current, reason: event.target.value }))
                }
                rows={3}
                maxLength={1000}
                required
                aria-invalid={reasonError === null ? undefined : true}
                aria-describedby={
                  reasonError === null
                    ? `${prefix}-reason-hint`
                    : `${prefix}-reason-hint ${prefix}-reason-error`
                }
                className={`rounded-md border border-border bg-surface px-sm py-xs text-body text-text-primary ${focusRingClasses}`}
              />
              {reasonError === null ? null : (
                <FieldError id={`${prefix}-reason-error`}>{reasonError}</FieldError>
              )}
            </div>
          </div>

          <div className="flex flex-col gap-sm tablet:flex-row tablet:items-center">
            <OfflineNote message={copy.offline} />
            <GuardedSubmit
              variant="secondary"
              label={copy.record}
              sendingLabel={copy.recording}
              offlineLabel={copy.offlineControl}
            />
          </div>
        </form>

        {state.status === 'confirm' && !dismissed ? (
          <section
            role="dialog"
            aria-labelledby={`${prefix}-confirm-heading`}
            className="flex flex-col gap-md rounded-md border border-primary-300 bg-surface p-md"
          >
            <h3 id={`${prefix}-confirm-heading`} className="font-display text-h3 text-text-primary">
              {copy.confirm.heading}
            </h3>
            <p className="max-w-prose text-body text-text-primary">{copy.confirm.body}</p>
            <dl className="grid gap-sm text-small tablet:grid-cols-3">
              <div>
                <dt className="text-text-secondary">{copy.confirm.commitment}</dt>
                <dd className="text-text-primary">{state.values.reference}</dd>
              </div>
              <div>
                <dt className="text-text-secondary">{copy.confirm.toStatus}</dt>
                <dd className="text-text-primary">
                  {statusWord(statusOptions, state.values.toStatus)}
                </dd>
              </div>
              <div>
                <dt className="text-text-secondary">{copy.confirm.reason}</dt>
                <dd className="text-text-primary">{state.values.reason}</dd>
              </div>
            </dl>
            <form action={formAction} className="flex flex-wrap items-center gap-md">
              <input type="hidden" name="intent" value="record" />
              <HiddenValues values={state.values} />
              <GuardedSubmit
                variant="primary"
                label={copy.confirm.confirm}
                sendingLabel={copy.confirm.confirming}
                offlineLabel={copy.offlineControl}
              />
              <button
                type="button"
                onClick={() => setDismissed(true)}
                className={`inline-flex min-h-button items-center text-primary-500 underline underline-offset-2 ${focusRingClasses}`}
              >
                {copy.confirm.cancel}
              </button>
            </form>
          </section>
        ) : null}
      </section>
    </li>
  );
}
