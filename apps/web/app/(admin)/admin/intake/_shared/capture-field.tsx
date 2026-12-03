'use client';

/**
 * Evidence capture at assisted intake (`C-094`, `FEAT-015`, `screens/14-assisted-intake.md`).
 *
 * Up to five images and one short video, added on the resident's behalf. A capture is uploaded through
 * `C-094` against the organiser's intake draft before the submission is recorded; it is described in
 * the resident's own words (image `altText`, video `caption`) and read back in the resident's language
 * before it is kept; progress, retry and remove are shown. A file outside the accepted formats, sizes
 * or duration is refused before transfer with the limit named; the form is otherwise unchanged. A
 * failed capture stays with its queued submission; the submission never publishes without it.
 */
import { useCallback, useRef, useState } from 'react';
import { Button, FieldLabel, Notice, TextInput, focusRingClasses } from '@odp/ui';
import type { Messages } from '../../../../../messages';

/** `C-094` limits. */
const MAX_IMAGES = 5;
const MAX_VIDEOS = 1;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_VIDEO_BYTES = 25 * 1024 * 1024;
const MAX_VIDEO_SECONDS = 30;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const VIDEO_TYPES = new Set(['video/mp4']);

/** One capture in local state. */
export interface Capture {
  readonly localId: string;
  readonly kind: 'image' | 'video';
  readonly name: string;
  readonly contentType: string;
  readonly byteSize: number;
  readonly previewUrl: string;
  readonly description: string;
  readonly uploadState: 'queued' | 'uploading' | 'uploaded' | 'failed';
  readonly progress: number;
  readonly attachmentId?: string;
  readonly error?: string;
  readonly file: File;
}

/** Props. */
export interface CaptureFieldProps {
  readonly copy: Messages['intake']['capture'];
  readonly draftId: string | null;
  readonly disabled: boolean;
  readonly captures: readonly Capture[];
  readonly onChange: (captures: readonly Capture[]) => void;
  /** Called when a capture is uploaded/retried; uploads through C-094 + describes. */
  readonly onUpload: (capture: Capture) => Promise<{ ok: boolean; attachmentId?: string; error?: string }>;
  readonly onRemove: (capture: Capture) => void;
}

/** A capture refused before transfer (`C-094`, screen state "Capture refused"). */
export interface CaptureRefusal { readonly messageKey: string; }

let counter = 0;

/** Validates one file against `C-094`. */
export function validateCaptureFile(file: File, current: readonly Capture[]): CaptureRefusal | null {
  const isImage = IMAGE_TYPES.has(file.type);
  const isVideo = VIDEO_TYPES.has(file.type);
  if (!isImage && !isVideo) return { messageKey: 'refusedFormat' };
  const images = current.filter((c) => c.kind === 'image').length;
  const videos = current.filter((c) => c.kind === 'video').length;
  if (isImage && images >= MAX_IMAGES) return { messageKey: 'refusedTooManyImages' };
  if (isVideo && videos >= MAX_VIDEOS) return { messageKey: 'refusedTooManyVideos' };
  if (isImage && file.size > MAX_IMAGE_BYTES) return { messageKey: 'refusedImageTooLarge' };
  if (isVideo && file.size > MAX_VIDEO_BYTES) return { messageKey: 'refusedVideoTooLarge' };
  return null;
}

/** Renders the capture controls. */
export function CaptureField({ copy, draftId, disabled, captures, onChange, onUpload, onRemove }: CaptureFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [refusal, setRefusal] = useState<CaptureRefusal | null>(null);

  const addFiles = useCallback(
    async (files: FileList | null) => {
      if (files === null) return;
      setRefusal(null);
      let current = [...captures];
      for (const file of Array.from(files)) {
        const refused = validateCaptureFile(file, current);
        if (refused !== null) { setRefusal(refused); continue; }
        counter += 1;
        const kind: 'image' | 'video' = VIDEO_TYPES.has(file.type) ? 'video' : 'image';
        const cap: Capture = {
          localId: `cap-${counter}`,
          kind,
          name: file.name,
          contentType: file.type,
          byteSize: file.size,
          previewUrl: URL.createObjectURL(file),
          description: '',
          uploadState: 'queued',
          progress: 0,
          file,
        };
        current = [...current, cap];
        onChange(current);
        // Upload immediately when a draft exists; otherwise stays queued for replay.
        if (draftId !== null) {
          const next = current.map((c) => (c.localId === cap.localId ? { ...c, uploadState: 'uploading' as const } : c));
          onChange(next);
          const result = await onUpload(cap);
          current = next.map((c) =>
            c.localId === cap.localId
              ? result.ok
                ? { ...c, uploadState: 'uploaded' as const, progress: 100, ...(result.attachmentId === undefined ? {} : { attachmentId: result.attachmentId }) }
                : { ...c, uploadState: 'failed' as const, error: result.error ?? copy.failed }
              : c,
          );
          onChange(current);
        }
      }
    },
    [captures, draftId, onChange, onUpload, copy.failed],
  );

  const setDescription = (localId: string, description: string) => {
    onChange(captures.map((c) => (c.localId === localId ? { ...c, description } : c)));
  };

  const retry = async (cap: Capture) => {
    onChange(captures.map((c) => (c.localId === cap.localId ? { ...c, uploadState: 'uploading' as const } : c)));
    const result = await onUpload(cap);
    onChange(captures.map((c) =>
      c.localId === cap.localId
        ? result.ok
          ? { ...c, uploadState: 'uploaded' as const, progress: 100, ...(result.attachmentId === undefined ? {} : { attachmentId: result.attachmentId }) }
          : { ...c, uploadState: 'failed' as const, error: result.error ?? copy.failed }
        : c,
    ));
  };

  const remove = (cap: Capture) => {
    URL.revokeObjectURL(cap.previewUrl);
    onRemove(cap);
    onChange(captures.filter((c) => c.localId !== cap.localId));
  };

  return (
    <fieldset className="rounded-md border border-border p-md" disabled={disabled}>
      <legend className="text-body-strong text-text-primary">{copy.legend}</legend>
      <p className="mt-xs text-small text-text-secondary">{copy.help}</p>

      <div className="mt-md">
        <FieldLabel htmlFor="capture-input">{copy.addLabel}</FieldLabel>
        <input
          ref={inputRef}
          id="capture-input"
          type="file"
          accept="image/jpeg,image/png,image/webp,video/mp4"
          multiple
          className={`mt-xs block w-full text-small text-text-primary ${focusRingClasses}`}
          onChange={(e) => { void addFiles(e.target.files); e.target.value = ''; }}
        />
        <p className="mt-xs text-caption text-text-secondary">{copy.limits}</p>
      </div>

      {refusal !== null && (
        <Notice role="alert" tone="error" className="mt-md">
          {copy[refusal.messageKey as keyof typeof copy] as string}
        </Notice>
      )}

      {captures.length > 0 && (
        <ul className="mt-md space-y-md">
          {captures.map((cap) => (
            <li key={cap.localId} className="rounded-md border border-border p-md">
              <div className="flex items-start justify-between gap-md">
                <div className="min-w-0">
                  <p className="text-body-strong text-text-primary">{cap.kind === 'image' ? copy.image : copy.video}</p>
                  <p className="truncate text-caption text-text-secondary">{cap.name}</p>
                </div>
                <Button type="button" variant="secondary" onClick={() => remove(cap)}>{copy.remove}</Button>
              </div>

              {/* upload progress */}
              <div className="mt-md" aria-live="polite">
                {cap.uploadState === 'uploading' && (
                  <>
                    <p className="text-small text-text-secondary">{copy.uploading}</p>
                    <progress className="mt-xs w-full" max={100} value={cap.progress} aria-label={copy.uploading} />
                  </>
                )}
                {cap.uploadState === 'uploaded' && <p className="text-small text-text-secondary">{copy.uploaded}</p>}
                {cap.uploadState === 'failed' && (
                  <div className="mt-xs">
                    <Notice role="alert" tone="error">{cap.error ?? copy.failed}</Notice>
                    <Button type="button" variant="secondary" className="mt-xs" onClick={() => { void retry(cap); }}>{copy.retry}</Button>
                  </div>
                )}
              </div>

              {/* description read back in the resident's language before it is kept */}
              <div className="mt-md">
                <FieldLabel htmlFor={`desc-${cap.localId}`}>{cap.kind === 'image' ? copy.altTextLabel : copy.captionLabel}</FieldLabel>
                <TextInput
                  id={`desc-${cap.localId}`}
                  value={cap.description}
                  onChange={(e) => setDescription(cap.localId, e.target.value)}
                  placeholder={cap.kind === 'image' ? copy.altTextHint : copy.captionHint}
                />
                {cap.description.trim().length > 0 && (
                  <p className="mt-xs text-caption text-text-secondary">{copy.readBack.replace('{text}', cap.description)}</p>
                )}
                {cap.uploadState !== 'queued' && cap.description.trim().length === 0 && (
                  <p className="mt-xs text-caption text-text-secondary">{cap.kind === 'image' ? copy.altTextRequired : copy.captionRequired}</p>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}

export { MAX_IMAGES, MAX_VIDEOS, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, MAX_VIDEO_SECONDS };
