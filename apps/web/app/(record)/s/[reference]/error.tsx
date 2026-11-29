'use client';

/**
 * Submission Detail's unexpected-error boundary (`screens/07-submission-detail.md`: Error with
 * retry, and a decision is never shown without its submission).
 *
 * The in-page error state covers a read the domain refused; this boundary covers a render that
 * threw, which Next can only answer with a Client Component. The catalogue is read on the client
 * because the boundary has no server props; the document's `lang` names the locale the root layout
 * already rendered, and the first paint uses the same default English the root layout falls back
 * to. The retry control is the framework's own `retry()`, so a transient failure re-renders the
 * segment instead of reloading the address.
 */
import { useEffect, useState } from 'react';
import { Button, Notice } from '@odp/ui';
import { getMessages, type LaunchLocale } from '../../../../messages';

/** The locale the document shell already rendered. */
function documentLocale(): LaunchLocale {
  if (typeof document === 'undefined') return 'en-NG';
  return document.documentElement.lang === 'yo-NG' ? 'yo-NG' : 'en-NG';
}

export default function SubmissionDetailError({
  retry,
}: {
  readonly error: unknown;
  readonly retry: () => void;
}) {
  const [locale, setLocale] = useState<LaunchLocale>('en-NG');
  useEffect(() => {
    setLocale(documentLocale());
  }, []);
  const copy = getMessages(locale).submissionDetail;

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-xl px-lg py-xl">
      <Notice
        tone="error"
        role="alert"
        title={copy.errorHeading}
        action={
          <Button variant="secondary" onClick={() => retry()}>
            {copy.retry}
          </Button>
        }
      >
        {copy.errorBody}
      </Notice>
    </div>
  );
}
