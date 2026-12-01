/**
 * The Submission Form's field compositions (`screens/06-submission-form.md`, `NFR-044`).
 *
 * Every control keeps its label bound to it, its hint and its failure in `aria-describedby`, and its
 * required state in the markup. The primitives carry no copy; the page hands every sentence in.
 * Select and textarea are native controls because the design system ships no primitive for them yet,
 * and a native control is the accessible one under that gap.
 */
import type { ReactNode } from 'react';
import { FieldError, FieldLabel, TextInput, focusRingClasses } from '@odp/ui';

/** The shared control classes, matching the text-input primitive's default state. */
const controlClasses =
  'w-full rounded-md border border-border bg-surface px-sm py-sm text-body text-text-primary placeholder:text-text-secondary';
const invalidClasses = 'border-error-500';

/** One labelled control and its hint and error. */
function Labelled({
  id,
  label,
  hint,
  error,
  children,
}: {
  readonly id: string;
  readonly label: ReactNode;
  readonly hint: string;
  readonly error?: string | undefined;
  readonly children: (describedBy: string) => ReactNode;
}): ReactNode {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className="flex flex-col gap-xs">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <p id={hintId} className="text-small text-text-secondary">
        {hint}
      </p>
      {children(error === undefined ? hintId : errorId)}
      {error === undefined ? null : <FieldError id={errorId}>{error}</FieldError>}
    </div>
  );
}

export interface TextFieldProps {
  readonly id: string;
  readonly name: string;
  readonly label: ReactNode;
  readonly hint: string;
  readonly error?: string | undefined;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly maxLength?: number;
  readonly autoComplete?: string;
  readonly disabled?: boolean;
}

/** A one-line text field. */
export function TextField(props: TextFieldProps): ReactNode {
  const { id, name, label, hint, error, value, onChange, maxLength, autoComplete, disabled } =
    props;
  return (
    <Labelled id={id} label={label} hint={hint} error={error}>
      {(describedBy) => (
        <TextInput
          id={id}
          name={name}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          maxLength={maxLength}
          autoComplete={autoComplete}
          disabled={disabled}
          invalid={error !== undefined}
          aria-describedby={describedBy}
        />
      )}
    </Labelled>
  );
}

export interface TextAreaFieldProps {
  readonly id: string;
  readonly name: string;
  readonly label: ReactNode;
  readonly hint: string;
  readonly error?: string | undefined;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly maxLength: number;
  readonly disabled?: boolean;
}

/** The free-text field: the resident's own words (`screens/06` Visual Focus). */
export function TextAreaField(props: TextAreaFieldProps): ReactNode {
  const { id, name, label, hint, error, value, onChange, maxLength, disabled } = props;
  return (
    <Labelled id={id} label={label} hint={hint} error={error}>
      {(describedBy) => (
        <textarea
          id={id}
          name={name}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          maxLength={maxLength}
          rows={8}
          disabled={disabled}
          aria-invalid={error === undefined ? undefined : true}
          aria-describedby={describedBy}
          className={`${controlClasses} ${error === undefined ? '' : invalidClasses} ${focusRingClasses}`}
        />
      )}
    </Labelled>
  );
}

export interface SelectOption {
  readonly value: string;
  readonly label: string;
}

export interface SelectFieldProps {
  readonly id: string;
  readonly name: string;
  readonly label: ReactNode;
  readonly hint: string;
  readonly error?: string | undefined;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly placeholder: string;
  readonly options: readonly SelectOption[];
  readonly disabled?: boolean;
}

/** A select with an explicit empty option, so "not chosen" is a state the resident can return to. */
export function SelectField(props: SelectFieldProps): ReactNode {
  const { id, name, label, hint, error, value, onChange, placeholder, options, disabled } = props;
  return (
    <Labelled id={id} label={label} hint={hint} error={error}>
      {(describedBy) => (
        <select
          id={id}
          name={name}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          disabled={disabled}
          aria-invalid={error === undefined ? undefined : true}
          aria-describedby={describedBy}
          className={`${controlClasses} ${error === undefined ? '' : invalidClasses} ${focusRingClasses}`}
        >
          <option value="">{placeholder}</option>
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      )}
    </Labelled>
  );
}

export interface CheckboxFieldProps {
  readonly id: string;
  readonly name: string;
  readonly label: string;
  readonly hint: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly error?: string | undefined;
  readonly disabled?: boolean;
}

/** A checkbox whose label and hint are bound to the control. */
export function CheckboxField(props: CheckboxFieldProps): ReactNode {
  const { id, name, label, hint, checked, onChange, error, disabled } = props;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className="flex flex-col gap-xs">
      <div className="flex items-start gap-sm">
        <input
          id={id}
          name={name}
          type="checkbox"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          disabled={disabled}
          aria-invalid={error === undefined ? undefined : true}
          aria-describedby={error === undefined ? hintId : errorId}
          className={`mt-xs size-icon rounded-sm border-border ${focusRingClasses}`}
        />
        <label htmlFor={id} className="text-body text-text-primary">
          {label}
        </label>
      </div>
      <p id={hintId} className="text-small text-text-secondary">
        {hint}
      </p>
      {error === undefined ? null : <FieldError id={errorId}>{error}</FieldError>}
    </div>
  );
}

export interface RadioChoice {
  readonly value: string;
  readonly label: string;
  readonly hint: string;
}

export interface RadioGroupProps {
  readonly legend: string;
  readonly name: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly choices: readonly RadioChoice[];
  readonly error?: string | undefined;
  readonly disabled?: boolean;
}

/** The issue/proposal choice, as a fieldset whose legend names the question. */
export function RadioGroup(props: RadioGroupProps): ReactNode {
  const { legend, name, value, onChange, choices, error, disabled } = props;
  const errorId = `${name}-error`;
  return (
    <fieldset id={name} className="flex flex-col gap-sm border-0 p-0">
      <legend className="mb-xs text-body-strong text-text-primary">{legend}</legend>
      {choices.map((choice) => {
        const hintId = `${name}-${choice.value}-hint`;
        return (
          <div key={choice.value} className="flex items-start gap-sm">
            <input
              id={`${name}-${choice.value}`}
              name={name}
              type="radio"
              value={choice.value}
              checked={value === choice.value}
              onChange={() => onChange(choice.value)}
              disabled={disabled}
              aria-describedby={error === undefined ? hintId : `${hintId} ${errorId}`}
              className={`mt-xs size-icon border-border ${focusRingClasses}`}
            />
            <div className="flex flex-col">
              <label htmlFor={`${name}-${choice.value}`} className="text-body text-text-primary">
                {choice.label}
              </label>
              <p id={hintId} className="text-small text-text-secondary">
                {choice.hint}
              </p>
            </div>
          </div>
        );
      })}
      {error === undefined ? null : <FieldError id={errorId}>{error}</FieldError>}
    </fieldset>
  );
}
