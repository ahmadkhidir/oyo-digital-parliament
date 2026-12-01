/**
 * Disclosure — the record's one disclosure pattern (`packages/ui/AGENTS.md`, primitives).
 *
 * A row that opens to show detail: the account's "what is held", the correction form, a consent
 * purpose, an export or deletion control, "how the record works". The native `<details>` element
 * carries the behaviour and the keyboard contract with no scripting; the visible plus/minus is
 * the only ornament and states whether the row is open.
 *
 * The title and the body arrive as already-translated nodes from the caller. The component owns
 * neither the copy nor the rule behind the detail.
 */
import type { ReactNode } from 'react';
import { focusRingClasses } from '../focus-ring';

export interface DisclosureProps {
  /** The row's title, already translated. */
  title: ReactNode;
  /** The detail the row opens to. */
  children: ReactNode;
  /** Opens the row on first render; the reader can still close it. */
  defaultOpen?: boolean;
  /** Extra classes for the row, e.g. the last row's border. */
  className?: string;
  /** An addressable id for the row, when the page links to it. */
  id?: string;
}

export function Disclosure({
  title,
  children,
  defaultOpen = false,
  className,
  id,
}: DisclosureProps) {
  return (
    <details
      id={id}
      className={['group border-b border-border py-md', className].filter(Boolean).join(' ')}
      {...(defaultOpen ? { open: true } : {})}
    >
      <summary
        className={`flex min-h-button cursor-pointer list-none items-center justify-between gap-md text-body-strong text-text-primary ${focusRingClasses}`}
      >
        <span>{title}</span>
        <span aria-hidden="true" className="text-h3 text-text-secondary group-open:hidden">
          +
        </span>
        <span aria-hidden="true" className="hidden text-h3 text-text-secondary group-open:inline">
          −
        </span>
      </summary>
      <div className="mt-sm">{children}</div>
    </details>
  );
}
