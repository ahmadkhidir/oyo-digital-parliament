/**
 * The Submission Form's fetch-level loading state (`screens/06-submission-form.md`).
 *
 * The page resolves the session, the draft and any echo before it renders, so this boundary is the
 * one loading state the framework can distinguish. It carries the localized sentence in a live
 * region and hides the skeleton blocks from assistive technology, which hears the label alone.
 */
import { getMessages } from '../../../messages';
import { resolveLocale } from '../../../lib/i18n/locale';

export default async function SubmitLoading() {
  const copy = getMessages(await resolveLocale()).submit;
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-xl px-lg py-xl">
      <div role="status" className="flex flex-col gap-sm border-b border-border pb-md">
        <span className="text-body text-text-secondary">{copy.loadingLabel}</span>
      </div>
      <div aria-hidden="true" className="flex flex-col gap-md">
        <div className="h-xl w-2xl rounded-sm bg-surface-secondary" />
        <div className="h-button w-full rounded-sm bg-surface-secondary" />
        <div className="h-xl w-full rounded-sm bg-surface-secondary" />
        <div className="h-button w-full rounded-sm bg-surface-secondary" />
        <div className="h-button w-full rounded-sm bg-surface-secondary" />
      </div>
    </div>
  );
}
