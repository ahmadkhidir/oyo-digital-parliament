'use client';

/**
 * Copying the enrolment secret (`screens/25-staff-totp.md` Copy secret; `NFR-044`).
 *
 * The screen's one client boundary: the clipboard is a browser effect no form post reaches, so this
 * is the smallest component that can carry it. The control copies the secret already visible above
 * it and never reveals anything new.
 *
 * The live region is rendered before the first press, so the announcement is a change to an
 * existing region rather than a region that appears with its text. When the clipboard API is absent
 * or refuses — an insecure origin, a denied permission — the region says the copy did not happen and
 * the visible secret stays selectable, which is the manual route the screen already offers.
 */
import { useId, useState } from 'react';
import { Button } from '@odp/ui';

/** The three outcomes the region can state. */
type CopyOutcome = 'idle' | 'copied' | 'failed';

export interface CopySecretProps {
  /** The text secret the authenticator is set up with. */
  readonly secret: string;
  /** The control's label, from the message catalogue. */
  readonly label: string;
  /** The announcement after a successful copy, from the message catalogue. */
  readonly copiedMessage: string;
  /** The announcement when the browser cannot copy, from the message catalogue. */
  readonly failedMessage: string;
}

export function CopySecret({ secret, label, copiedMessage, failedMessage }: CopySecretProps) {
  const [outcome, setOutcome] = useState<CopyOutcome>('idle');
  const statusId = useId();

  const copy = async (): Promise<void> => {
    // `navigator.clipboard` is undefined outside a secure context, which is the case the screen
    // must survive: say so instead of throwing.
    const clipboard: Clipboard | undefined = navigator.clipboard;
    if (clipboard === undefined) {
      setOutcome('failed');
      return;
    }
    try {
      await clipboard.writeText(secret);
      setOutcome('copied');
    } catch {
      setOutcome('failed');
    }
  };

  const message =
    outcome === 'copied' ? copiedMessage : outcome === 'failed' ? failedMessage : '';

  return (
    <div className="flex flex-col items-start gap-xs">
      <Button
        variant="outline"
        onClick={() => {
          void copy();
        }}
      >
        {label}
      </Button>
      <p id={statusId} role="status" className="text-small text-text-secondary">
        {message}
      </p>
    </div>
  );
}
