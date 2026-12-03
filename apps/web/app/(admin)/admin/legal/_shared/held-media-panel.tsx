/**
 * The legal reviewer's media panel (`screens/18-legal-review.md`, `C-053`, `C-054`, `FEAT-015`).
 *
 * The submission's attached images and video, with the author's descriptions, so the decision can be
 * made on what is actually there. Beside each item its safety-scan state; a scan-held case states it
 * reached the queue from the safety scan rather than from a report; items a report named are marked;
 * a legal-duty deletion is recorded and the row stays. No storage reference, filename, checksum,
 * byte count or member name is rendered. No media content is logged or carried in a URL beyond the
 * `att_` identifier.
 */
import type { ReactNode } from 'react';
import type { Messages } from '../../../../../messages';
import type { LegalMediaView } from '../_lib/media';

/** The catalogue slice this panel words. */
type LegalCopy = Messages['staff']['legal'];

/** The held-media panel. */
export function HeldMediaPanel({
  copy,
  media,
}: {
  readonly copy: LegalCopy;
  readonly media: LegalMediaView;
}): ReactNode {
  const labels = copy.media;
  return (
    <section aria-labelledby="held-media-heading" className="flex flex-col gap-sm rounded-md border border-border bg-surface p-md">
      <h3 id="held-media-heading" className="text-body-strong text-text-primary">
        {labels.panelHeading}
      </h3>

      {media.scanHeld ? (
        <p className="max-w-prose text-small text-text-secondary">{labels.scanHeldNotice}</p>
      ) : null}

      {media.reportedAttachmentIds.length > 0 ? (
        <p className="max-w-prose text-small text-text-secondary">
          {labels.reportedItems.replace('{count}', String(media.reportedAttachmentIds.length))}
        </p>
      ) : null}

      {media.items.length === 0 ? (
        <p className="max-w-prose text-small text-text-secondary">{labels.none}</p>
      ) : (
        <ul className="flex flex-col gap-md">
          {media.items.map((item) => (
            <li key={item.id} className="flex flex-col gap-sm rounded-sm border border-border p-sm">
              <div className="flex flex-wrap items-center gap-sm">
                <span className="text-small text-text-primary">
                  {item.kind === 'image' ? labels.imageKind : labels.videoKind}
                </span>
                <span className="text-caption text-text-secondary">
                  {labels.scanStateLabel}: {labels.scanStates[item.scanState]}
                </span>
                {item.reported ? (
                  <span className="inline-flex w-fit items-center rounded-sm bg-warning-100 px-sm py-xs text-caption text-warning-900">
                    {labels.reportedItem}
                  </span>
                ) : null}
                {item.mediaDeleted ? (
                  <span className="inline-flex w-fit items-center rounded-sm bg-neutral-100 px-sm py-xs text-caption text-neutral-900">
                    {labels.mediaDeleted}
                  </span>
                ) : null}
              </div>

              {item.kind === 'image' && item.mediaPath !== null ? (
                <img
                  src={item.mediaPath.replace('variant=media', 'variant=thumbnail')}
                  alt={item.description ?? labels.undescribed}
                  loading="lazy"
                  decoding="async"
                  className="h-auto max-w-full rounded-sm bg-neutral-100"
                />
              ) : null}
              {item.kind === 'video' && item.mediaPath !== null ? (
                <video
                  controls
                  playsInline
                  preload="none"
                  {...(item.posterPath === null ? {} : { poster: item.posterPath })}
                  aria-label={item.description ?? labels.undescribed}
                  className="h-auto max-w-full rounded-sm bg-neutral-100"
                >
                  <source src={item.mediaPath} />
                  <track kind="captions" src="data:text/vtt;charset=utf-8,WEBVTT" srcLang="en" />
                </video>
              ) : null}

              <p className="max-w-prose text-small text-text-secondary">
                {item.description === null || item.description.trim() === ''
                  ? labels.undescribed
                  : item.description}
              </p>
            </li>
          ))}
        </ul>
      )}

      <p className="max-w-prose text-caption text-text-secondary">{labels.notServed}</p>
    </section>
  );
}
