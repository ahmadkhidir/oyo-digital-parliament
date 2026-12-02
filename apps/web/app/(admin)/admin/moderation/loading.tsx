/**
 * The moderation log's first-fetch state (`screens/17-moderation-log.md` Loading: "Skeleton list and
 * case panel"). The route boundary can tell this apart from every other state because it is a fetch
 * that has not answered yet; the states a datum decides stay in the page.
 */
import { getMessages } from '../../../../messages';
import { resolveLocale } from '../../../../lib/i18n/locale';

export default async function ModerationLogLoading() {
  const copy = getMessages(await resolveLocale()).staff.moderation;
  return (
    <div aria-busy="true" className="flex flex-col gap-xl">
      <div className="flex flex-col gap-xs">
        <h1 className="font-display text-display text-text-primary">{copy.heading}</h1>
        <p className="max-w-prose text-body text-text-secondary">{copy.intro}</p>
      </div>

      {/* The case panel leads the screen, so its two-panel placeholder is the tall block rather than
          an equal third of a generic grid (`screens/17-moderation-log.md`, Visual Focus). */}
      <div className="grid gap-xl desktop:grid-cols-5">
        <div className="flex flex-col gap-sm desktop:col-span-2">
          {[0, 1, 2, 3].map((index) => (
            <div
              key={index}
              className="h-2xl animate-pulse rounded-sm bg-surface-secondary motion-reduce:animate-none"
              aria-hidden="true"
            />
          ))}
        </div>
        <div className="flex flex-col gap-md desktop:col-span-3">
          <div
            className="h-xl w-1/3 animate-pulse rounded-sm bg-surface-secondary motion-reduce:animate-none"
            aria-hidden="true"
          />
          <div className="grid gap-lg tablet:grid-cols-2">
            {[0, 1].map((index) => (
              <div
                key={index}
                className="h-2xl animate-pulse rounded-md bg-surface-secondary motion-reduce:animate-none"
                aria-hidden="true"
              />
            ))}
          </div>
        </div>
      </div>
      <p className="sr-only">{copy.heading}</p>
    </div>
  );
}
