'use client';

/**
 * One flag's switch and its confirmation (`C-069`, `screens/26-admin-home.md` Flag switch).
 *
 * This is the panel's one client boundary, and it exists for the confirmation the screen declares: a
 * change opens a dialog that names the flag, the state it moves to and the fallback that takes effect
 * when it goes off, and nothing posts until the operator confirms.
 *
 * With scripting disabled the interaction degrades to the plain form: the switch is a submit button
 * carrying the state it moves to, so a browser without scripting posts the change directly and the
 * dialog never appears. That is deliberate — the capability must be switchable in any browser.
 *
 * Turning a flag off is never withheld: the button is present and enabled in every state, and only the
 * offline banner disables it. Turning a model flag on is held off when no passing evaluation exists,
 * and the reason is stated beside the control rather than left to a tooltip.
 */
import { useEffect, useRef, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { Button, focusRingClasses } from '@odp/ui';
import { useOffline } from '../../../(entry)/join/_shared/use-offline';

/** Everything the switch renders; every sentence arrives translated. */
export interface FlagSwitchCopy {
  readonly switchOn: string;
  readonly switchOff: string;
  readonly switching: string;
  readonly confirmHeadingOn: string;
  readonly confirmBodyOn: string;
  readonly confirmHeadingOff: string;
  readonly confirmBodyOff: string;
  readonly confirm: string;
  readonly cancel: string;
  readonly offline: string;
}

export interface FlagSwitchProps {
  readonly action: (formData: FormData) => Promise<void>;
  /** The flag's stable name, posted back to `C-069`. */
  readonly flag: string;
  /** The flag's translated label, used in the confirmation sentence. */
  readonly label: string;
  /** The state the flag holds now. */
  readonly enabled: boolean;
  /** The fallback in force while it is off, as the confirmation states it. */
  readonly fallback: string;
  /**
   * The run that would authorise an enabling. Absent on a flag that gates no model, and on a model
   * flag with no passing run — which is the state where the switch is held off.
   */
  readonly modelEvaluationId?: string;
  /** Why an enabling is withheld, when it is. */
  readonly blockedReason?: string;
  readonly copy: FlagSwitchCopy;
}

/** The button inside the dialog, so `useFormStatus` sees the write it starts. */
function ConfirmButton({
  label,
  sendingLabel,
}: {
  readonly label: string;
  readonly sendingLabel: string;
}) {
  const { pending } = useFormStatus();
  return (
    <Button variant="primary" type="submit" isLoading={pending}>
      {pending ? sendingLabel : label}
    </Button>
  );
}

export function FlagSwitch({
  action,
  flag,
  label,
  enabled,
  fallback,
  modelEvaluationId,
  blockedReason,
  copy,
}: FlagSwitchProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [enhanced, setEnhanced] = useState(false);
  const offline = useOffline();
  useEffect(() => {
    setEnhanced(true);
  }, []);

  // The server render leaves the control enabled so a browser without scripting can still post; once
  // hydrated, a lost connection or a withheld enabling disables it with the reason stated.
  const withheld = !enabled && blockedReason !== undefined;
  const blocked = enhanced && (offline || withheld);
  const reasonId = `flag-${flag}-reason`;

  return (
    <form action={action} className="flex flex-col gap-xs">
      <input type="hidden" name="flag" value={flag} />
      <input type="hidden" name="enabled" value={enabled ? 'off' : 'on'} />
      {!enabled && modelEvaluationId !== undefined ? (
        <input type="hidden" name="modelEvaluationId" value={modelEvaluationId} />
      ) : null}

      <button
        type="submit"
        disabled={blocked}
        aria-disabled={blocked || undefined}
        aria-describedby={withheld ? reasonId : undefined}
        onClick={(event) => {
          if (offline || withheld) {
            event.preventDefault();
            return;
          }
          // Hold the post back until the operator confirms what the change does.
          event.preventDefault();
          dialog.current?.showModal();
        }}
        className={`inline-flex min-h-button items-center justify-center rounded-md border border-border bg-surface px-lg text-body text-text-primary hover:bg-primary-100 disabled:cursor-not-allowed disabled:border-border disabled:bg-surface-secondary disabled:text-text-secondary ${focusRingClasses}`}
      >
        {offline ? copy.offline : enabled ? copy.switchOff : copy.switchOn}
      </button>

      {withheld ? (
        <p id={reasonId} className="max-w-prose text-caption text-text-secondary">
          {blockedReason}
        </p>
      ) : null}

      <dialog
        ref={dialog}
        aria-labelledby={`flag-${flag}-confirm-heading`}
        className="max-w-prose rounded-md border border-border bg-surface p-lg text-text-primary backdrop:bg-text-primary/40"
      >
        <h3 id={`flag-${flag}-confirm-heading`} className="font-display text-h3">
          {(enabled ? copy.confirmHeadingOff : copy.confirmHeadingOn).replace('{flag}', label)}
        </h3>
        <p className="mt-sm text-body text-text-secondary">
          {enabled ? copy.confirmBodyOff.replace('{fallback}', fallback) : copy.confirmBodyOn}
        </p>
        <div className="mt-lg flex flex-wrap justify-end gap-sm">
          <Button
            variant="outline"
            type="button"
            onClick={() => {
              dialog.current?.close();
            }}
          >
            {copy.cancel}
          </Button>
          <ConfirmButton label={copy.confirm} sendingLabel={copy.switching} />
        </div>
      </dialog>
    </form>
  );
}
