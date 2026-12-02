'use client';

/**
 * Evidence upload on the Submission Form (`screens/06-submission-form.md`, `C-094`, `FEAT-015`).
 *
 * The resident picks up to five images and one short video. Each capture gets its own row: the
 * transfer's progress, the processing and safety-check wait, the ready state, a failure with a
 * retry that keeps the description, and removal. The add control states the limit once it is
 * reached, and the client refuses a sixth image, a second video, an unsupported format, an image
 * above 5 MB and a video above 25 MB or 30 seconds *before* a transfer starts. The server repeats
 * every one of those checks because the browser is not trusted.
 *
 * Publishing waits for the captures: while any row is transferring, queued, being scanned, held or
 * failed, the publish control is disabled and the reason is stated. The server's publication gate
 * refuses the same conditions again (`C-014`).
 *
 * A filename is shown only to the resident who chose it, so a refusal can name the file it refused.
 * It is never part of the upload request's stored value, a cache key or an event.
 *
 * @module submit/_shared/upload-field
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  IMAGE_MAX_BYTES,
  MAX_IMAGES,
  MAX_VIDEOS,
  VIDEO_MAX_BYTES,
  VIDEO_MAX_DURATION_SECONDS,
} from '@odp/domain';
import { Button, FieldError, FieldLabel, Notice, focusRingClasses } from '@odp/ui';
import { interpolate } from '../../../../lib/i18n/format';
import type { Messages } from '../../../../messages';
import type { DraftAttachmentView } from '../_lib/attachments';

type SubmitCopy = Messages['submit'];

/** `FEAT-015`: an accepted image is reduced to this longest edge on receipt. */
const IMAGE_LONGEST_EDGE = 2048;

/** The accepted image formats, as the browser reports them. */
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const VIDEO_TYPE = 'video/mp4';

/** One capture as the form holds it. */
interface UploadRow {
  readonly key: string;
  attachmentId: string | null;
  kind: 'image' | 'video';
  position: number;
  altText: string;
  caption: string;
  phase: 'uploading' | 'processing' | 'ready' | 'failed' | 'held';
  progress: number;
  failureCode: string | null;
  thumbnailPath: string | null;
  mediaPath: string | null;
  posterPath: string | null;
  /** Kept only in this browser between a failure and its retry; never sent as a value. */
  file: File | null;
  requestKey: string;
}

/** The upload component's inputs. */
export interface UploadFieldProps {
  readonly copy: SubmitCopy;
  readonly initial: readonly DraftAttachmentView[];
  /** The draft the restored rows hang from; the first upload creates one when this is null. */
  readonly draftId: string | null;
  readonly fieldErrors: Readonly<Record<string, string>>;
  /** Creates or resumes the private draft the first upload hangs from (`C-012`). */
  readonly ensureDraft: () => Promise<{ readonly draftId: string | null; readonly error: string | null }>;
  readonly onDraftId: (draftId: string) => void;
  readonly onBlockedChange: (blocked: boolean) => void;
}

/** A fresh request key in the `C-001` UUID form. */
function newKey(): string {
  return crypto.randomUUID();
}

/** The row a draft attachment becomes when the page renders it. */
function rowFromAttachment(attachment: DraftAttachmentView): UploadRow {
  const phase =
    attachment.processingState === 'failed'
      ? 'failed'
      : attachment.processingState !== 'processed'
        ? 'processing'
        : attachment.scanState === 'held'
          ? 'held'
          : attachment.scanState === 'clean'
            ? 'ready'
            : 'processing';
  return {
    key: attachment.id,
    attachmentId: attachment.id,
    kind: attachment.kind,
    position: attachment.position,
    altText: attachment.altText,
    caption: attachment.caption,
    phase,
    progress: phase === 'ready' ? 100 : 0,
    failureCode: attachment.failureCode,
    thumbnailPath: attachment.thumbnailPath,
    mediaPath: attachment.mediaPath,
    posterPath: attachment.posterPath,
    file: null,
    requestKey: newKey(),
  };
}

/** Reads a video's length from its own metadata, or `null` when the browser cannot. */
function probeVideoDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.onloadedmetadata = () => {
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(video.duration) ? video.duration : null);
    };
    video.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    video.src = url;
  });
}

/** One capture's row: its preview, its state, its description and its controls. */
function CaptureRow({
  copy,
  row,
  onChange,
  onRemove,
  onRetry,
  onChooseAgain,
  onSaveDescription,
  descriptionError,
}: {
  readonly copy: SubmitCopy;
  readonly row: UploadRow;
  readonly onChange: (fields: { altText?: string; caption?: string }) => void;
  readonly onRemove: () => void;
  readonly onRetry: () => void;
  readonly onChooseAgain: (file: File) => void;
  readonly onSaveDescription: () => void;
  readonly descriptionError: string | null;
}): ReactNode {
  const inputId = `description-${row.attachmentId ?? row.key}`;
  const hintId = `${inputId}-hint`;
  const errorId = `${inputId}-error`;
  const description = row.kind === 'image' ? row.altText : row.caption;
  const phaseWord =
    row.phase === 'uploading'
      ? interpolate(copy.upload.uploading, { percent: row.progress })
      : row.phase === 'processing'
        ? copy.upload.processing
        : row.phase === 'held'
          ? copy.upload.held
          : row.phase === 'failed'
            ? copy.upload.failed
            : copy.upload.ready;

  return (
    <li className="flex flex-col gap-sm rounded-md border border-border bg-surface p-sm">
      <div className="flex items-start gap-sm">
        <div className="size-16 shrink-0 overflow-hidden rounded-sm bg-neutral-100">
          {row.thumbnailPath === null ? null : row.kind === 'image' ? (
            <img
              src={row.thumbnailPath}
              alt=""
              aria-hidden="true"
              className="size-full object-cover"
              loading="lazy"
            />
          ) : row.posterPath === null ? null : (
            <img
              src={row.posterPath}
              alt=""
              aria-hidden="true"
              className="size-full object-cover"
              loading="lazy"
            />
          )}
        </div>
        <div className="flex flex-1 flex-col gap-xs">
          <p className="text-body-strong text-text-primary">
            {row.kind === 'image' ? copy.upload.imageLabel : copy.upload.videoLabel}
          </p>
          <p className="text-small text-text-secondary">{phaseWord}</p>
          {row.phase === 'uploading' ? (
            <progress
              value={row.progress}
              max={100}
              aria-label={interpolate(copy.upload.uploading, { percent: row.progress })}
              className="h-xs w-full"
            />
          ) : null}
          {row.failureCode === null ? null : (
            <p className="text-small text-text-secondary">
              {(copy.upload.failureCodes as Readonly<Record<string, string>>)[row.failureCode] ??
                copy.upload.failed}
            </p>
          )}
        </div>
        <Button type="button" variant="ghost" onClick={onRemove}>
          {copy.upload.remove}
        </Button>
      </div>

      {row.phase === 'failed' ? (
        <div className="flex flex-wrap items-center gap-sm">
          <Button type="button" variant="outline" onClick={onRetry}>
            {copy.upload.retry}
          </Button>
          <label className="inline-flex min-h-button cursor-pointer items-center text-small underline underline-offset-2">
            {copy.upload.retryChoose}
            <input
              type="file"
              accept={row.kind === 'image' ? IMAGE_TYPES.join(',') : VIDEO_TYPE}
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file !== undefined) onChooseAgain(file);
              }}
            />
          </label>
        </div>
      ) : null}

      {row.attachmentId === null ? null : (
        <div className="flex flex-col gap-xs">
          <FieldLabel htmlFor={inputId}>
            {row.kind === 'image' ? copy.upload.descriptionImage : copy.upload.descriptionVideo}
          </FieldLabel>
          <p id={hintId} className="text-small text-text-secondary">
            {row.kind === 'image'
              ? copy.upload.descriptionImageHint
              : copy.upload.descriptionVideoHint}
          </p>
          <textarea
            id={inputId}
            name={
              row.kind === 'image'
                ? `altText_${row.attachmentId}`
                : `caption_${row.attachmentId}`
            }
            value={description}
            rows={2}
            maxLength={300}
            required
            aria-invalid={descriptionError === null ? undefined : true}
            aria-describedby={
              descriptionError === null ? hintId : `${hintId} ${errorId}`
            }
            onChange={(event) =>
              onChange(
                row.kind === 'image'
                  ? { altText: event.target.value }
                  : { caption: event.target.value },
              )
            }
            onBlur={onSaveDescription}
            className={`w-full rounded-md border border-border bg-surface px-sm py-sm text-body text-text-primary placeholder:text-text-secondary ${focusRingClasses}`}
          />
          {descriptionError === null ? null : <FieldError id={errorId}>{descriptionError}</FieldError>}
          {row.phase === 'ready' && description.trim() === '' ? (
            <p className="text-small text-text-secondary">{copy.upload.descriptionRequired}</p>
          ) : null}
        </div>
      )}
    </li>
  );
}

/** The upload control, the rows and the limit statement. */
export function UploadField({
  copy,
  initial,
  draftId,
  fieldErrors,
  ensureDraft,
  onDraftId,
  onBlockedChange,
}: UploadFieldProps): ReactNode {
  const [rows, setRows] = useState<UploadRow[]>(() =>
    [...initial].sort((left, right) => left.position - right.position).map(rowFromAttachment),
  );
  const [refused, setRefused] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const draftRef = useRef(draftId ?? '');
  useEffect(() => {
    draftRef.current = draftId ?? draftRef.current;
  }, [draftId]);

  const images = rows.filter((row) => row.kind === 'image').length;
  const videos = rows.filter((row) => row.kind === 'video').length;
  const imageLimitReached = images >= MAX_IMAGES;
  const videoLimitReached = videos >= MAX_VIDEOS;
  const limitReached = imageLimitReached && videoLimitReached;

  const blocked =
    rows.some(
      (row) =>
        row.phase === 'uploading' ||
        row.phase === 'processing' ||
        row.phase === 'held' ||
        row.phase === 'failed',
    ) ||
    rows.some((row) => row.kind === 'image' ? row.altText.trim() === '' : row.caption.trim() === '');
  useEffect(() => onBlockedChange(blocked), [blocked, onBlockedChange]);

  const update = (key: string, patch: Partial<UploadRow>): void => {
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  };

  const stateOf = (answer: {
    processingState: 'queued' | 'processing' | 'processed' | 'failed';
    scanState: 'pending' | 'clean' | 'held';
    failureCode: string | null;
    thumbnailPath: string | null;
    mediaPath: string | null;
    posterPath: string | null;
  }): Pick<UploadRow, 'phase' | 'failureCode' | 'thumbnailPath' | 'mediaPath' | 'posterPath'> => {
    if (answer.processingState === 'failed') {
      return {
        phase: 'failed',
        failureCode: answer.failureCode,
        thumbnailPath: null,
        mediaPath: null,
        posterPath: null,
      };
    }
    if (answer.processingState !== 'processed') {
      return {
        phase: 'processing',
        failureCode: null,
        thumbnailPath: answer.thumbnailPath,
        mediaPath: answer.mediaPath,
        posterPath: answer.posterPath,
      };
    }
    if (answer.scanState === 'held') {
      return {
        phase: 'held',
        failureCode: null,
        thumbnailPath: answer.thumbnailPath,
        mediaPath: answer.mediaPath,
        posterPath: answer.posterPath,
      };
    }
    return {
      phase: answer.scanState === 'clean' ? 'ready' : 'processing',
      failureCode: null,
      thumbnailPath: answer.thumbnailPath,
      mediaPath: answer.mediaPath,
      posterPath: answer.posterPath,
    };
  };

  /** Sends one file, after the draft exists and the client's own checks passed. */
  const upload = async (rowKey: string, file: File, draftId: string): Promise<void> => {
    const requestKey = newKey();
    update(rowKey, { phase: 'uploading', progress: 0, requestKey });

    const result = await new Promise<
      | {
          readonly ok: true;
          readonly attachment: {
            id: string;
            processingState: 'queued' | 'processing' | 'processed' | 'failed';
            scanState: 'pending' | 'clean' | 'held';
          };
        }
      | { readonly ok: false; readonly message: string }
    >((resolve) => {
      const request = new XMLHttpRequest();
      request.open('POST', `/api/submission-drafts/${draftId}/attachments`);
      request.setRequestHeader('Idempotency-Key', requestKey);
      request.upload.onprogress = (event) => {
        if (!event.lengthComputable) return;
        update(rowKey, { progress: Math.round((event.loaded / event.total) * 100) });
      };
      request.onload = () => {
        let parsed: unknown = null;
        try {
          parsed = JSON.parse(request.responseText) as unknown;
        } catch {
          parsed = null;
        }
        if (request.status === 201 && parsed !== null) {
          const body = parsed as {
            readonly data?: { readonly attachment?: { readonly id?: unknown; readonly processingState?: unknown; readonly scanState?: unknown } };
          };
          const attachment = body.data?.attachment;
          if (
            attachment !== undefined &&
            typeof attachment.id === 'string' &&
            typeof attachment.processingState === 'string' &&
            typeof attachment.scanState === 'string'
          ) {
            resolve({
              ok: true,
              attachment: {
                id: attachment.id,
                processingState: attachment.processingState as 'queued' | 'processing' | 'processed' | 'failed',
                scanState: attachment.scanState as 'pending' | 'clean' | 'held',
              },
            });
            return;
          }
        }
        resolve({ ok: false, message: copy.upload.server });
      };
      request.onerror = () => resolve({ ok: false, message: copy.upload.network });
      request.ontimeout = () => resolve({ ok: false, message: copy.upload.network });
      const form = new FormData();
      // The browser's filename is not a value the server reads; the part still carries it, and the
      // route ignores it (`C-094`).
      form.append('file', file);
      request.send(form);
    });

    if (!result.ok) {
      update(rowKey, { phase: 'failed', file, failureCode: null });
      setRefused(result.message);
      return;
    }

    const state = stateOf({
      processingState: result.attachment.processingState,
      scanState: result.attachment.scanState,
      failureCode: null,
      thumbnailPath: null,
      mediaPath: null,
      posterPath: null,
    });
    update(rowKey, {
      attachmentId: result.attachment.id,
      file,
      phase: state.phase,
      progress: 100,
      failureCode: state.failureCode,
    });
  };

  /** Checks one file against the product's limits before any transfer starts. */
  const refusalFor = async (
    file: File,
    imagesNow: number,
    videosNow: number,
  ): Promise<string | null> => {
    if (!IMAGE_TYPES.includes(file.type) && file.type !== VIDEO_TYPE) {
      return copy.upload.refusedFormat;
    }
    const image = IMAGE_TYPES.includes(file.type);
    if (image) {
      if (imagesNow >= MAX_IMAGES) return copy.upload.limitImages;
      if (file.size > IMAGE_MAX_BYTES) return copy.upload.refusedImageSize;
      return null;
    }
    if (videosNow >= MAX_VIDEOS) return copy.upload.limitVideo;
    if (file.size > VIDEO_MAX_BYTES) return copy.upload.refusedVideoSize;
    const duration = await probeVideoDuration(file);
    if (duration !== null && duration > VIDEO_MAX_DURATION_SECONDS) {
      return copy.upload.refusedVideoLength;
    }
    return null;
  };

  /** Adds files the resident chose, one at a time, and starts each transfer. */
  const addFiles = async (files: readonly File[]): Promise<void> => {
    setRefused(null);
    let draft = await ensureDraft();
    if (draft.draftId === null) {
      setRefused(draft.error === 'draft_failed' ? copy.upload.draftFailed : copy.upload.server);
      return;
    }
    onDraftId(draft.draftId);

    let currentRows = rowsRef.current;
    for (const file of files) {
      const imagesNow = currentRows.filter((row) => row.kind === 'image').length;
      const videosNow = currentRows.filter((row) => row.kind === 'video').length;
      const image = IMAGE_TYPES.includes(file.type);
      const refusal = await refusalFor(file, imagesNow, videosNow);
      if (refusal !== null) {
        setRefused(interpolate(copy.upload.refusedFile, { name: file.name, reason: refusal }));
        continue;
      }
      if (image ? imagesNow >= MAX_IMAGES : videosNow >= MAX_VIDEOS) {
        setRefused(image ? copy.upload.limitImages : copy.upload.limitVideo);
        continue;
      }
      const row: UploadRow = {
        key: newKey(),
        attachmentId: null,
        kind: image ? 'image' : 'video',
        position: 0,
        altText: '',
        caption: '',
        phase: 'uploading',
        progress: 0,
        failureCode: null,
        thumbnailPath: null,
        mediaPath: null,
        posterPath: null,
        file,
        requestKey: newKey(),
      };
      setRows((current) => [...current, row]);
      currentRows = [...currentRows, row];
      draft = await ensureDraft();
      if (draft.draftId === null) {
        update(row.key, { phase: 'failed', file });
        setRefused(copy.upload.draftFailed);
        continue;
      }
      onDraftId(draft.draftId);
      await upload(row.key, file, draft.draftId);
    }
  };

  // Poll the state read while anything is queued, processing or awaiting its scan. The interval is
  // cleared when every row settles or the component unmounts (`apps/web/AGENTS.md` lifecycle).
  useEffect(() => {
    const pending = rows.filter(
      (row) => row.attachmentId !== null && row.phase === 'processing',
    );
    if (pending.length === 0) return;
    let live = true;
    const timer = window.setInterval(() => {
      for (const row of pending) {
        if (row.attachmentId === null) continue;
        void fetch(
          `/api/submission-drafts/${draftRef.current}/attachments/${row.attachmentId}`,
          { headers: { accept: 'application/json' } },
        )
          .then(async (response) => (response.ok ? ((await response.json()) as unknown) : null))
          .then((body) => {
            if (!live || body === null) return;
            const parsed = body as {
              readonly data?: { readonly attachment?: Parameters<typeof stateOf>[0] };
            };
            const attachment = parsed.data?.attachment;
            if (attachment === undefined) return;
            update(row.key, stateOf(attachment));
          })
          .catch(() => undefined);
      }
    }, 2500);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [rows]);

  /** Sets or clears one description through the `C-094` route. */
  const saveDescription = async (row: UploadRow): Promise<void> => {
    if (row.attachmentId === null) return;
    setSavingId(row.attachmentId);
    const body = row.kind === 'image' ? { altText: row.altText } : { caption: row.caption };
    try {
      const response = await fetch(
        `/api/submission-drafts/${draftRef.current}/attachments/${row.attachmentId}`,
        {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            'Idempotency-Key': newKey(),
          },
          body: JSON.stringify(body),
        },
      );
      if (!response.ok) setRefused(copy.upload.descriptionFailed);
    } catch {
      setRefused(copy.upload.descriptionFailed);
    } finally {
      setSavingId(null);
    }
  };

  const remove = async (row: UploadRow): Promise<void> => {
    if (row.attachmentId !== null) {
      try {
        const response = await fetch(
          `/api/submission-drafts/${draftRef.current}/attachments/${row.attachmentId}`,
          { method: 'DELETE', headers: { 'Idempotency-Key': newKey() } },
        );
        if (!response.ok) {
          setRefused(copy.upload.server);
          return;
        }
      } catch {
        setRefused(copy.upload.network);
        return;
      }
    }
    setRows((current) => current.filter((candidate) => candidate.key !== row.key));
  };

  const retry = async (row: UploadRow): Promise<void> => {
    if (row.file === null) return;
    const draft = await ensureDraft();
    if (draft.draftId === null) {
      setRefused(copy.upload.draftFailed);
      return;
    }
    onDraftId(draft.draftId);
    if (row.attachmentId !== null) {
      await fetch(
        `/api/submission-drafts/${draft.draftId}/attachments/${row.attachmentId}`,
        { method: 'DELETE', headers: { 'Idempotency-Key': newKey() } },
      ).catch(() => undefined);
      update(row.key, { attachmentId: null });
    }
    await upload(row.key, row.file, draft.draftId);
  };

  /** Replaces a failed restored row with a file chosen now, keeping its description. */
  const chooseAgain = async (row: UploadRow, file: File): Promise<void> => {
    const imagesNow = rowsRef.current.filter((candidate) => candidate.kind === 'image').length;
    const videosNow = rowsRef.current.filter((candidate) => candidate.kind === 'video').length;
    const refusal = await refusalFor(file, imagesNow, videosNow);
    if (refusal !== null) {
      setRefused(interpolate(copy.upload.refusedFile, { name: file.name, reason: refusal }));
      return;
    }
    const draft = await ensureDraft();
    if (draft.draftId === null) {
      setRefused(copy.upload.draftFailed);
      return;
    }
    onDraftId(draft.draftId);
    if (row.attachmentId !== null) {
      await fetch(
        `/api/submission-drafts/${draft.draftId}/attachments/${row.attachmentId}`,
        { method: 'DELETE', headers: { 'Idempotency-Key': newKey() } },
      ).catch(() => undefined);
    }
    update(row.key, {
      attachmentId: null,
      file,
      phase: 'uploading',
      progress: 0,
      failureCode: null,
    });
    await upload(row.key, file, draft.draftId);
  };

  return (
    <section aria-labelledby="evidence-heading" className="flex flex-col gap-md">
      <div className="flex flex-col gap-xs">
        <h2 id="evidence-heading" className="text-h3 text-text-primary">
          {copy.upload.heading}
        </h2>
        <p className="max-w-prose text-small text-text-secondary">{copy.upload.intro}</p>
        <p className="max-w-prose text-small text-text-secondary">
          {interpolate(copy.upload.limits, {
            images: MAX_IMAGES,
            edge: IMAGE_LONGEST_EDGE,
            videoSeconds: VIDEO_MAX_DURATION_SECONDS,
            videoMb: Math.round(VIDEO_MAX_BYTES / (1024 * 1024)),
            imageMb: Math.round(IMAGE_MAX_BYTES / (1024 * 1024)),
          })}
        </p>
      </div>

      {refused === null ? null : (
        <Notice tone="warning" role="alert">
          {refused}
        </Notice>
      )}

      {rows.length === 0 ? (
        <p className="text-small text-text-secondary">{copy.upload.empty}</p>
      ) : (
        <ul className="flex flex-col gap-md">
          {rows.map((row, index) => (
            <CaptureRow
              key={row.key}
              copy={copy}
              row={row}
              descriptionError={
                fieldErrors[
                  `attachments[${String(index)}].${row.kind === 'image' ? 'altText' : 'caption'}`
                ] ?? null
              }
              onChange={(fields) => update(row.key, fields)}
              onRemove={() => void remove(row)}
              onRetry={() => void retry(row)}
              onChooseAgain={(file) => void chooseAgain(row, file)}
              onSaveDescription={() => void saveDescription(row)}
            />
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-sm">
        <label
          className={`inline-flex min-h-button items-center rounded-md border border-border bg-surface px-md text-body text-text-primary ${limitReached ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'} ${focusRingClasses}`}
        >
          {rows.length === 0 ? copy.upload.add : copy.upload.addAnother}
          <input
            type="file"
            accept={[...IMAGE_TYPES, VIDEO_TYPE].join(',')}
            multiple
            disabled={limitReached}
            className="sr-only"
            onChange={(event) => {
              const files = [...(event.target.files ?? [])];
              event.target.value = '';
              void addFiles(files);
            }}
          />
        </label>
        <span className="text-small text-text-secondary">
          {imageLimitReached
            ? copy.upload.limitImages
            : videoLimitReached
              ? copy.upload.limitVideo
              : interpolate(copy.upload.counts, { images, videos })}
        </span>
      </div>

      {blocked ? <p className="text-small text-text-secondary">{copy.upload.blocked}</p> : null}
      {savingId === null ? null : <p className="text-small text-text-secondary">{copy.upload.savingDescription}</p>}
    </section>
  );
}
