/**
 * The refusal shapes the processor answers with (`FEAT-015`, `C-094`).
 *
 * The ceilings come from the validated configuration and the accepted formats from the port. A
 * refusal always states what the product accepts, so the caller can name the limit a file broke
 * rather than saying only that it was refused.
 *
 * @module media/limits
 */
import {
  IMAGE_CONTENT_TYPES,
  VIDEO_CONTENT_TYPE,
  type MediaRefusal,
  type MediaRefusalReason,
} from '../ports/media-processor.ts';

/** The accepted formats, one list per unsniffed upload. */
export const ACCEPTED_MEDIA_FORMATS: readonly string[] = [
  ...IMAGE_CONTENT_TYPES,
  VIDEO_CONTENT_TYPE,
];

/** The accepted image formats. */
export const ACCEPTED_IMAGE_FORMATS: readonly string[] = IMAGE_CONTENT_TYPES;

/**
 * Build the refusal a caller returns.
 *
 * @param input - The reason, the image or video ceiling, and the ceiling crossed when there is one.
 */
export function mediaRefusal(input: {
  readonly reason: MediaRefusalReason;
  readonly kind: 'image' | 'video';
  readonly imageMaxBytes: number;
  readonly videoMaxBytes: number;
  readonly videoMaxSeconds?: number;
  readonly limit?: { readonly unit: 'bytes' | 'seconds'; readonly value: number };
}): MediaRefusal {
  const maxBytes = input.kind === 'image' ? input.imageMaxBytes : input.videoMaxBytes;
  const refusal: MediaRefusal = {
    reason: input.reason,
    acceptedFormats: input.kind === 'image' ? ACCEPTED_IMAGE_FORMATS : ACCEPTED_MEDIA_FORMATS,
    maxBytes,
    ...(input.kind === 'video' && input.videoMaxSeconds !== undefined
      ? { maxDurationSeconds: input.videoMaxSeconds }
      : {}),
    ...(input.limit === undefined ? {} : { limit: input.limit }),
  };
  return refusal;
}
