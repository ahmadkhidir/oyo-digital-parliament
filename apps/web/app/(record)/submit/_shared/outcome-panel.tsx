/**
 * The Submission Form's success panels (`screens/06-submission-form.md`: Published, Held for legal
 * review, Out of area; Similar Submission: Backing).
 *
 * A recorded submission ends the form rather than clearing it: the resident gets the reference, the
 * state the record started in, and the two doors out — the submission itself and My Record. A backing
 * ends the attempt the same way, naming the record the support now belongs to. Nothing here decides a
 * state; the page maps the returned contract fields and this renders them.
 */
import type { ReactNode } from 'react';
import { Notice, focusRingClasses } from '@odp/ui';
import { interpolate } from '../../../../lib/i18n/format';
import type { Messages } from '../../../../messages';
import type { OutcomePanel as Panel } from '../_lib/outcome';

/** One link beside the panel. */
function PanelLink({
  href,
  label,
  primary = false,
}: {
  readonly href: string;
  readonly label: string;
  readonly primary?: boolean;
}): ReactNode {
  return (
    <a
      href={href}
      className={
        primary
          ? `inline-flex min-h-button items-center rounded-md bg-primary-700 px-lg py-md text-body text-primary-100 ${focusRingClasses}`
          : `inline-flex min-h-button items-center underline underline-offset-2 ${focusRingClasses}`
      }
    >
      {label}
    </a>
  );
}

export interface SubmissionOutcomeProps {
  readonly copy: Messages['submit'];
  readonly panel: Panel;
}

/** The state sentence a published submission starts with (`C-014`). */
function stateSentence(copy: Messages['submit'], panel: Extract<Panel, { kind: 'published' }>): string {
  switch (panel.state) {
    case 'withheld':
      return copy.success.withheld;
    case 'out_of_area':
      return copy.success.outOfArea;
    case 'queued':
      return copy.success.queued;
    case 'awaiting':
      return copy.success.awaiting;
  }
}

/** The panel itself. */
export function SubmissionOutcome({ copy, panel }: SubmissionOutcomeProps): ReactNode {
  if (panel.kind === 'backed') {
    return (
      <Notice tone="success" role="status" title={copy.backed.heading}>
        <div className="flex flex-col gap-sm">
          <p>{interpolate(copy.backed.body, { reference: panel.reference })}</p>
          <div className="flex flex-wrap items-center gap-md">
            <PanelLink href={`/s/${panel.reference}`} label={copy.backed.open} primary />
            <PanelLink href="/submit?fresh=1" label={copy.backed.another} />
            <PanelLink href="/me" label={copy.success.myRecord} />
          </div>
        </div>
      </Notice>
    );
  }

  return (
    <Notice
      tone={panel.state === 'awaiting' ? 'success' : 'warning'}
      role="status"
      title={copy.success.heading}
    >
      <div className="flex flex-col gap-sm">
        {panel.reference === null ? null : (
          <p>
            <span className="text-body-strong">{copy.success.referenceLabel}: </span>
            <span className="font-mono">{panel.reference}</span>
          </p>
        )}
        <p>{stateSentence(copy, panel)}</p>
        <div className="flex flex-wrap items-center gap-md">
          {panel.reference === null ? null : (
            <PanelLink href={`/s/${panel.reference}`} label={copy.success.open} primary />
          )}
          <PanelLink href="/me" label={copy.success.myRecord} />
          <PanelLink href="/submit?fresh=1" label={copy.success.another} />
        </div>
      </div>
    </Notice>
  );
}
