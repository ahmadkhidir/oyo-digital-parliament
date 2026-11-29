/**
 * Submission Detail's not-found state (`C-023` `NOT_FOUND`).
 *
 * `C-023` answers `NOT_FOUND` for a reference the record does not hold, and the screen file has no
 * state for a wrong address. The boundary keeps the record's own voice and offers the record home,
 * rather than letting an unknown reference fall through to the framework's default page.
 */
import type { ReactNode } from 'react';
import { Notice, focusRingClasses } from '@odp/ui';
import { getMessages } from '../../../../messages';
import { resolveLocale } from '../../../../lib/i18n/locale';

export default async function SubmissionDetailNotFound(): Promise<ReactNode> {
  const copy = getMessages(await resolveLocale()).submissionDetail;
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-xl px-lg py-xl">
      <Notice
        tone="warning"
        role="status"
        title={copy.notFoundHeading}
        action={
          <a
            href="/"
            className={`inline-flex min-h-button items-center underline underline-offset-2 ${focusRingClasses}`}
          >
            {copy.notFoundAction}
          </a>
        }
      >
        {copy.notFoundBody}
      </Notice>
    </div>
  );
}
