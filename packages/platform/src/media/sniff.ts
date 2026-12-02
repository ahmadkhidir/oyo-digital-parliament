/**
 * Recognise the bytes the product accepts (`FEAT-015`, `C-094`).
 *
 * The browser's declared type is a hint and the file name is never read, so the format is decided by
 * the bytes alone. A file whose name says `.jpg` but whose bytes are not one of the accepted formats
 * is refused before a decoder or a transcoder sees it.
 *
 * @module media/sniff
 */
import {
  IMAGE_CONTENT_TYPES,
  VIDEO_CONTENT_TYPE,
  type ImageContentType,
} from '../ports/media-processor.ts';

/** The kind and stored type of an accepted upload. */
export type SniffedMedia =
  | { readonly kind: 'image'; readonly contentType: ImageContentType }
  | { readonly kind: 'video'; readonly contentType: typeof VIDEO_CONTENT_TYPE };

/** Whether the first bytes are a JPEG's start-of-image marker. */
function isJpeg(body: Uint8Array): boolean {
  return body.length >= 3 && body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff;
}

/** Whether the bytes begin with the PNG signature. */
function isPng(body: Uint8Array): boolean {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  return body.length >= signature.length && signature.every((byte, index) => body[index] === byte);
}

/** Whether the bytes are a RIFF container whose form type is `WEBP`. */
function isWebp(body: Uint8Array): boolean {
  if (body.length < 12) return false;
  const riff = String.fromCharCode(...body.subarray(0, 4));
  const webp = String.fromCharCode(...body.subarray(8, 12));
  return riff === 'RIFF' && webp === 'WEBP';
}

/** Whether the bytes carry an ISO base media file type box, which is how MP4 starts. */
function isMp4(body: Uint8Array): boolean {
  if (body.length < 8) return false;
  return String.fromCharCode(...body.subarray(4, 8)) === 'ftyp';
}

/**
 * Sniff one upload.
 *
 * @param body - The received bytes.
 * @returns The kind and type, or `null` when the bytes are outside JPEG, PNG, WebP and MP4.
 */
export function sniffMedia(body: Uint8Array): SniffedMedia | null {
  if (isJpeg(body)) return { kind: 'image', contentType: IMAGE_CONTENT_TYPES[0] };
  if (isPng(body)) return { kind: 'image', contentType: IMAGE_CONTENT_TYPES[1] };
  if (isWebp(body)) return { kind: 'image', contentType: IMAGE_CONTENT_TYPES[2] };
  if (isMp4(body)) return { kind: 'video', contentType: VIDEO_CONTENT_TYPE };
  return null;
}
