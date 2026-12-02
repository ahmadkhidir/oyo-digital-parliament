'use client';

/**
 * The submission's media gallery and player (`screens/07-submission-detail.md`, `C-023`,
 * `FEAT-015`).
 *
 * Every image is its author's description in words, and every video carries its caption beneath a
 * native, keyboard-operable player that never opens a new tab. Media loads only as the reader
 * reaches it (`loading="lazy"`, `preload="none"`), and the width and height attributes reserve the
 * space so the page does not shift around a capture that is still arriving.
 *
 * A capture that cannot be shown keeps its description, says it could not be shown and offers a
 * retry; that is the one state a server render cannot know. Each item also opens the `C-022` report
 * control, which names the submission and the attachment by identifier and never carries the media.
 *
 * A withheld, taken-down or out-of-area submission supplies no items, so nothing renders: the public
 * note is the only thing left on the page.
 */
import { useState, type ReactNode } from 'react';
import { LEGAL_REASON_MAX_LENGTH } from '@odp/domain';
import { Button, Disclosure, FieldLabel, Notice, focusRingClasses } from '@odp/ui';
import type { Messages } from '../../../../../messages';
import type { MediaView } from '../_lib/view';

/** The gallery's inputs. */
export interface MediaGalleryProps {
  readonly copy: Messages['submissionDetail'];
  readonly items: readonly MediaView[];
  readonly reference: string;
  readonly submissionId: string;
  readonly signedIn: boolean;
  readonly reportAction: (formData: FormData) => void | Promise<void>;
  readonly reportKeys: Readonly<Record<string, string>>;
}

/** One report form, opened from one media item. */
function MediaReport({
  copy,
  item,
  reference,
  submissionId,
  action,
  idempotencyKey,
}: {
  readonly copy: Messages['submissionDetail'];
  readonly item: MediaView;
  readonly reference: string;
  readonly submissionId: string;
  readonly action: MediaGalleryProps['reportAction'];
  readonly idempotencyKey: string;
}): ReactNode {
  const id = `report-media-${item.id}`;
  return (
    <Disclosure title={copy.media.reportControl} className="border-0 p-0">
      <p className="mb-sm text-small text-text-secondary">{copy.media.reportHint}</p>
      <form action={action} className="flex flex-col gap-sm">
        <input type="hidden" name="reference" value={reference} readOnly />
        <input type="hidden" name="submissionId" value={submissionId} readOnly />
        <input type="hidden" name="attachmentIds" value={item.id} readOnly />
        <input type="hidden" name="idempotencyKey" value={idempotencyKey} readOnly />
        <div className="flex flex-col gap-xs">
          <FieldLabel htmlFor={id}>{copy.discussion.report.reasonLabel}</FieldLabel>
          <p id={`${id}-hint`} className="text-small text-text-secondary">
            {copy.discussion.report.reasonHint}
          </p>
          <textarea
            id={id}
            name="reason"
            maxLength={LEGAL_REASON_MAX_LENGTH}
            rows={3}
            required
            aria-describedby={`${id}-hint`}
            className={`w-full rounded-md border border-border bg-surface px-sm py-sm text-body text-text-primary placeholder:text-text-secondary ${focusRingClasses}`}
          />
        </div>
        <Button type="submit" variant="outline" className="w-fit">
          {copy.discussion.report.submit}
        </Button>
      </form>
    </Disclosure>
  );
}

/** One capture, with its description, its failure state and its report control. */
function MediaItem({
  copy,
  item,
  reference,
  submissionId,
  signedIn,
  reportAction,
  reportKey,
}: {
  readonly copy: Messages['submissionDetail'];
  readonly item: MediaView;
  readonly reference: string;
  readonly submissionId: string;
  readonly signedIn: boolean;
  readonly reportAction: MediaGalleryProps['reportAction'];
  readonly reportKey: string | undefined;
}): ReactNode {
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const retry = (): void => {
    setFailed(false);
    setAttempt((current) => current + 1);
  };
  const attemptSuffix = (path: string): string => {
    if (attempt === 0) return path;
    return `${path}${path.includes('?') ? '&' : '?'}retry=${String(attempt)}`;
  };
  const description = item.description === '' ? copy.media.undescribed : item.description;
  const width = Math.max(1, item.width);
  const height = Math.max(1, item.height);

  return (
    <li className="flex flex-col gap-sm rounded-md border border-border bg-surface p-sm">
      <figure className="flex flex-col gap-sm">
        {failed ? (
          <Notice
            tone="warning"
            role="status"
            title={copy.media.failedHeading}
            action={
              <Button type="button" variant="outline" className="w-fit" onClick={retry}>
                {copy.media.retry}
              </Button>
            }
          >
            {description}
          </Notice>
        ) : item.kind === 'image' ? (
          <img
            key={`image-${String(attempt)}`}
            src={attemptSuffix(item.thumbnailPath)}
            alt={description}
            width={width}
            height={height}
            loading="lazy"
            decoding="async"
            onError={() => setFailed(true)}
            className="h-auto w-full rounded-sm bg-neutral-100"
          />
        ) : (
          <video
            key={`video-${String(attempt)}`}
            controls
            playsInline
            preload="none"
            width={width}
            height={height}
            poster={item.posterPath === null ? undefined : attemptSuffix(item.posterPath)}
            aria-label={description}
            onError={() => setFailed(true)}
            className="h-auto w-full rounded-sm bg-neutral-100"
          >
            <source src={attemptSuffix(item.mediaPath)} type={item.contentType} />
            <track
              kind="captions"
              src={`data:text/vtt;charset=utf-8,${encodeURIComponent(
                `WEBVTT\n\n00:00:00.000 --> 99:59:59.000\n${description.replace(/\r?\n/g, ' ')}`,
              )}`}
              srcLang="en"
              label={copy.media.captionsLabel}
              default
            />
          </video>
        )}
        <figcaption className="text-small text-text-secondary">{description}</figcaption>
      </figure>
      {signedIn && reportKey !== undefined ? (
        <MediaReport
          copy={copy}
          item={item}
          reference={reference}
          submissionId={submissionId}
          action={reportAction}
          idempotencyKey={reportKey}
        />
      ) : null}
    </li>
  );
}

/** The gallery, its indicator and its report controls. */
export function MediaGallery({
  copy,
  items,
  reference,
  submissionId,
  signedIn,
  reportAction,
  reportKeys,
}: MediaGalleryProps): ReactNode {
  if (items.length === 0) return null;
  const images = items.filter((item) => item.kind === 'image').length;
  const videos = items.length - images;
  const indicator =
    images > 0 && videos > 0
      ? copy.media.indicatorBoth
      : videos > 0
        ? copy.media.indicatorVideo
        : copy.media.indicatorImages;

  return (
    <section aria-labelledby="media-heading" className="flex flex-col gap-md">
      <div className="flex flex-wrap items-center gap-sm">
        <h2 id="media-heading" className="font-display text-h2 text-text-primary">
          {copy.media.heading}
        </h2>
        <span className="inline-flex items-center rounded-sm bg-neutral-100 px-sm py-xs text-caption text-neutral-900">
          {indicator}
        </span>
      </div>
      <ul className="grid gap-md tablet:grid-cols-2">
        {items.map((item) => (
          <MediaItem
            key={item.id}
            copy={copy}
            item={item}
            reference={reference}
            submissionId={submissionId}
            signedIn={signedIn}
            reportAction={reportAction}
            reportKey={reportKeys[item.id]}
          />
        ))}
      </ul>
    </section>
  );
}
