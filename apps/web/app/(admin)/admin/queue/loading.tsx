/**
 * The Decision Queue's first-fetch state (`screens/15-decision-queue.md` Loading: "Skeleton rows and
 * placeholder counts"). The route boundary can tell this apart from every other state because it is a
 * fetch that has not answered yet; the states that depend on a datum stay in the page.
 */
import { getMessages } from '../../../../messages';
import { resolveLocale } from '../../../../lib/i18n/locale';

export default async function DecisionQueueLoading() {
  const copy = getMessages(await resolveLocale()).staff.queue;
  return (
    <div aria-busy="true" className="flex flex-col gap-xl">
      <div className="flex flex-col gap-xs">
        <h1 className="font-display text-display text-text-primary">{copy.heading}</h1>
        <p className="max-w-prose text-body text-text-secondary">{copy.intro}</p>
      </div>
      <div className="grid gap-sm tablet:grid-cols-3">
        {[0, 1, 2].map((index) => (
          <div
            key={index}
            className="h-2xl animate-pulse rounded-md bg-surface-secondary motion-reduce:animate-none"
            aria-hidden="true"
          />
        ))}
      </div>
      <div className="flex flex-col gap-sm">
        {[0, 1, 2, 3, 4].map((index) => (
          <div
            key={index}
            className="h-2xl animate-pulse rounded-sm bg-surface-secondary motion-reduce:animate-none"
            aria-hidden="true"
          />
        ))}
      </div>
      <p className="sr-only">{copy.heading}</p>
    </div>
  );
}
