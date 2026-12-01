/**
 * Record Header — `docs/OyoDigitalParliament/screens.md`, Component Library: Record Header.
 *
 * The cover of the register, not a navigation bar. One row holds the lockup, the member's ward
 * and the record menu; the menu is a native `<details>` disclosure so every destination opens
 * with scripting disabled (`packages/ui/AGENTS.md`, server render). The header sits in the same
 * frame as the page and the footer, so the record reads as one document rather than three
 * separate strips.
 *
 * Order and behaviour come from the screen table:
 * - Lockup (mark + product name) leads and never shortens the name; the mark yields first on a
 *   narrow screen.
 * - Menu opens the record destinations, and on a phone it also carries the ward and sign-in.
 * - Ward opens the member's ward report and is a quiet context line from tablet.
 * - Sign-in opens the member door; it is an outline action from tablet.
 *
 * The mark, the name and every word arrive as props; the component binds no asset and authors no
 * copy. Positioning, surface and the focus treatment use the generated token layer only.
 */
import { focusRingClasses } from '../../primitives/focus-ring';

/** One resolved destination: the caller owns the copy and the address. */
export interface HeaderDestination {
  href: string;
  label: string;
}

/**
 * The ward is context first and a destination only when a report route exists. A resolved ward
 * renders as a quiet label until `/wards/:ward` ships; an unresolved ward keeps its confirmation
 * link, which is a real destination.
 */
export interface HeaderWard {
  label: string;
  href?: string;
}

export interface RecordHeaderProps {
  /** The product name, translated; the lockup's link back to the record home. */
  productName: string;
  homeHref: string;
  /** The brand mark (slot A-001), bound by the caller; the mark yields on the narrowest screens. */
  markSrc?: string;
  markAlt?: string;
  /** The Menu control's word. */
  menuLabel: string;
  /** The record destinations the Menu opens. */
  destinations: readonly HeaderDestination[];
  /** The member's ward (slot.ward), present only when a member is signed in. */
  ward?: HeaderWard | null;
  /** The sign-in action (slot.sign-in), present only when the visitor is signed out. */
  signIn?: HeaderDestination | null;
}

const menuItemClasses = `flex min-h-button items-center rounded-md px-md text-body text-text-primary hover:bg-primary-100 ${focusRingClasses}`;

export function RecordHeader({
  productName,
  homeHref,
  markSrc,
  markAlt,
  menuLabel,
  destinations,
  ward,
  signIn,
}: RecordHeaderProps) {
  return (
    <header className="sticky top-0 z-40 border-b border-border bg-surface">
      <div className="mx-auto flex w-full max-w-6xl items-center gap-md px-lg py-sm">
        {/* Lockup: the mark beside the name, one unit. The name never shortens. */}
        <div className="flex min-h-button shrink-0 items-center gap-sm">
          {markSrc ? (
            // Plain <img>, not next/image: this package never imports the framework
            // (packages/ui/AGENTS.md, Boundary audit); the caller owns the asset binding.
            <img src={markSrc} alt={markAlt ?? ''} className="size-icon shrink-0" />
          ) : null}
          <a
            href={homeHref}
            className={`whitespace-nowrap text-body-strong text-text-primary ${focusRingClasses}`}
          >
            {productName}
          </a>
        </div>

        <div className="ms-auto flex min-w-0 items-center gap-sm">
          {/* The ward is context, not an action competing with the menu; it yields on a phone. */}
          {ward ? (
            ward.href === undefined ? (
              <span className="hidden max-w-xs items-center text-end text-small text-text-secondary tablet:inline-flex">
                {ward.label}
              </span>
            ) : (
              <a
                href={ward.href}
                className={`hidden min-h-button max-w-xs items-center text-end text-small text-text-secondary underline decoration-border underline-offset-4 hover:text-text-primary tablet:inline-flex ${focusRingClasses}`}
              >
                {ward.label}
              </a>
            )
          ) : null}

          {signIn ? (
            <a
              href={signIn.href}
              className={`hidden min-h-button items-center rounded-md border border-primary-500 px-md text-small text-primary-500 hover:bg-primary-100 tablet:inline-flex ${focusRingClasses}`}
            >
              {signIn.label}
            </a>
          ) : null}

          {/* Menu: a <details> disclosure, so the destinations are reachable with scripting disabled. */}
          <details className="group relative">
            <summary
              className={`flex min-h-button cursor-pointer list-none items-center gap-xs rounded-md border border-border px-md text-small text-text-primary hover:bg-primary-100 ${focusRingClasses}`}
            >
              {menuLabel}
              <span aria-hidden="true">▾</span>
            </summary>
            <nav
              aria-label={menuLabel}
              className="absolute top-full right-0 z-40 mt-xs w-max max-w-xs rounded-md border border-border bg-surface p-sm shadow-md"
            >
              <ul className="flex flex-col">
                {destinations.map((destination) => (
                  <li key={destination.href}>
                    <a href={destination.href} className={menuItemClasses}>
                      {destination.label}
                    </a>
                  </li>
                ))}
                {ward ? (
                  <li className="tablet:hidden">
                    {ward.href === undefined ? (
                      <span className="flex min-h-button items-center px-md text-body text-text-secondary">
                        {ward.label}
                      </span>
                    ) : (
                      <a href={ward.href} className={menuItemClasses}>
                        {ward.label}
                      </a>
                    )}
                  </li>
                ) : null}
                {signIn ? (
                  <li className="tablet:hidden">
                    <a href={signIn.href} className={`${menuItemClasses} text-primary-500`}>
                      {signIn.label}
                    </a>
                  </li>
                ) : null}
              </ul>
            </nav>
          </details>
        </div>
      </div>
    </header>
  );
}
