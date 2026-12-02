/**
 * Image and video processing (`FEAT-015`, `NFR-016`, `NFR-017`, `NFR-030`, `NFR-046`, `NFR-047`,
 * `C-094`).
 *
 * The processor accepts the bytes a caller received and answers either the publishable variants or a
 * typed refusal. It never keeps the original: an image is decoded, reduced and re-encoded without its
 * location, device or capture metadata, and a video is transcoded with a poster frame. The caller
 * decides whether the upload is allowed; the adapter states what the bytes are and where they stopped
 * being acceptable.
 *
 * The input carries no file name and no author. The checksum is of the received bytes, so the caller
 * can recognise a retried upload as the same attachment without trusting a browser-supplied name
 * (`C-094`). Nothing here logs, caches or derives a URL from a person.
 *
 * @module ports/media-processor
 */

/** The image types the product accepts (`FEAT-015`). */
export const IMAGE_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

/** One accepted image type. */
export type ImageContentType = (typeof IMAGE_CONTENT_TYPES)[number];

/** The one video container the product accepts (`FEAT-015`). */
export const VIDEO_CONTENT_TYPE = 'video/mp4';

/** The longest edge an accepted image is reduced to (`FEAT-015`, `NFR-047`). */
export const IMAGE_MAX_EDGE = 2048;

/** The longest edge of the thumbnail kept beside an accepted image. */
export const IMAGE_THUMBNAIL_EDGE = 480;

/** The width an accepted video is transcoded to (`FEAT-015`). */
export const VIDEO_OUTPUT_WIDTH = 1280;

/** The bytes and declared type a caller received. A declared type is a hint, never trusted. */
export interface MediaProcessInput {
  readonly body: Uint8Array;
  /** The browser's declared type, used only for diagnostics. The bytes decide the format. */
  readonly declaredContentType?: string;
}

/**
 * The stable reasons an upload is refused before anything is stored (`C-094`).
 *
 * These are finer than `C-096`'s terminal `failureCode` set, so the job can name the limit a form
 * should state while still recording one of the contract's four failure codes (`CORRUPT_MEDIA`,
 * `TRANSCODE_FAILED`, `SCAN_UNAVAILABLE`, `STORAGE_UNAVAILABLE`).
 */
export type MediaRefusalReason =
  | 'FORMAT_UNSUPPORTED'
  | 'IMAGE_TOO_LARGE_BYTES'
  | 'VIDEO_TOO_LARGE_BYTES'
  | 'VIDEO_TOO_LONG'
  | 'VIDEO_CODEC_UNSUPPORTED'
  | 'AUDIO_CODEC_UNSUPPORTED'
  | 'DECODE_FAILED'
  | 'PROCESSING_TIMEOUT'
  | 'PROCESSING_FAILED';

/** The ceiling a refusal names, so a screen can state the limit the file broke. */
export interface MediaLimit {
  readonly unit: 'bytes' | 'seconds';
  readonly value: number;
}

/** A refused upload. The accepted formats and ceilings are always stated. */
export interface MediaRefusal {
  readonly reason: MediaRefusalReason;
  /** The ceiling the bytes crossed, when the refusal is a limit. */
  readonly limit?: MediaLimit;
  /** Every format the product accepts, so the refusal can name them. */
  readonly acceptedFormats: readonly string[];
  /** The maximum accepted byte size for this kind, when one is known. */
  readonly maxBytes: number;
  /** The maximum accepted video duration in seconds, when the input was a video. */
  readonly maxDurationSeconds?: number;
}

/** A derived image variant held beside the primary media: a thumbnail or a poster frame. */
export interface DerivedImage {
  readonly body: Uint8Array;
  readonly contentType: ImageContentType;
  readonly width: number;
  readonly height: number;
  readonly byteSize: number;
}

/** The publishable image: the reduced, re-encoded media and its thumbnail. */
export interface ProcessedImage {
  readonly kind: 'image';
  readonly contentType: ImageContentType;
  readonly body: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly byteSize: number;
  readonly thumbnail: DerivedImage;
  /** SHA-256 of the received bytes, for idempotent retries (`C-094`). */
  readonly checksum: string;
  /** The original is never retained (`NFR-047`); the field makes the guarantee explicit. */
  readonly originalRetained: false;
}

/** The publishable video: the transcoded media, its poster and the caption track slot. */
export interface ProcessedVideo {
  readonly kind: 'video';
  readonly contentType: typeof VIDEO_CONTENT_TYPE;
  readonly body: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly durationSeconds: number;
  readonly byteSize: number;
  readonly poster: DerivedImage;
  /**
   * The video carries a reserved caption track slot. The author's caption is required before
   * publication (`FEAT-015`); a WebVTT track can be stored beside the media without a schema change.
   */
  readonly captionTrackAvailable: true;
  /** SHA-256 of the received bytes, for idempotent retries (`C-094`). */
  readonly checksum: string;
  /** The original is never retained; the video is transcoded (`NFR-047`). */
  readonly originalRetained: false;
}

/** The processor's answer for one upload. */
export type MediaProcessResult =
  | { readonly ok: true; readonly media: ProcessedImage | ProcessedVideo }
  | { readonly ok: false; readonly refusal: MediaRefusal };

/** The image and video processor behind the media service (`C-094`, `C-096`). */
export interface MediaProcessorPort {
  /**
   * Reduce an image or transcode a video.
   *
   * @param input - The received bytes and the browser's declared type.
   * @returns The publishable variants, or a typed refusal naming the limit that was broken. A
   *   processing failure is never reported as an accepted media.
   */
  process(input: MediaProcessInput): Promise<MediaProcessResult>;
}
