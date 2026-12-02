/**
 * The image processor over sharp (`FEAT-015`, `NFR-047`, `C-094`).
 *
 * An accepted image is decoded, auto-oriented, reduced so its longest edge is at most
 * {@link IMAGE_MAX_EDGE}, re-encoded in its own accepted format and given a thumbnail. No metadata is
 * carried into the output: sharp strips EXIF, GPS, XMP, IPTC and the device and capture tags unless
 * `withMetadata()` is asked for, and this adapter never asks. The original is not retained anywhere.
 *
 * A format outside JPEG, PNG and WebP is refused before decoding. An image larger than the ceiling is
 * refused; an image merely larger in pixels than the edge is reduced, never refused.
 *
 * @module media/image/sharp
 */
import sharp, { type Sharp } from 'sharp';

import {
  IMAGE_CONTENT_TYPES,
  IMAGE_MAX_EDGE,
  IMAGE_THUMBNAIL_EDGE,
  type DerivedImage,
  type ImageContentType,
  type MediaRefusalReason,
  type ProcessedImage,
} from '../../ports/media-processor.ts';
import { mediaChecksum } from '../checksum.ts';
import { mediaRefusal } from '../limits.ts';

/** The image half of the media processor. */
export interface ImageProcessor {
  /**
   * Reduce one image.
   *
   * @param body - The received bytes.
   * @param imageMaxBytes - The configured image ceiling.
   */
  processImage(body: Uint8Array, imageMaxBytes: number): Promise<ImageProcessResult>;
}

/** One image's answer. */
export type ImageProcessResult =
  | { readonly ok: true; readonly media: ProcessedImage }
  | { readonly ok: false; readonly refusal: ReturnType<typeof mediaRefusal> };

/** The sharp format names mapped to the content types the product stores. */
const FORMAT_CONTENT_TYPE: Readonly<Record<string, ImageContentType>> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

/** The refusal mapped from a sharp failure, without quoting the decoder's message. */
function decodeRefusal(
  reason: MediaRefusalReason,
  imageMaxBytes: number,
): ReturnType<typeof mediaRefusal> {
  return mediaRefusal({
    reason,
    kind: 'image',
    imageMaxBytes,
    videoMaxBytes: imageMaxBytes,
  });
}

/** Encode one reduced image in its source format, with no metadata carried over. */
function encode(pipeline: Sharp, contentType: ImageContentType): Sharp {
  switch (contentType) {
    case 'image/jpeg':
      return pipeline.jpeg({ quality: 82, mozjpeg: true });
    case 'image/png':
      return pipeline.png({ compressionLevel: 9 });
    case 'image/webp':
      return pipeline.webp({ quality: 82, effort: 4 });
  }
}

/** Read one encoded output back as a derived image. */
async function derivedImage(
  body: Uint8Array,
  contentType: ImageContentType,
): Promise<DerivedImage> {
  const info = await sharp(body).metadata();
  if (info.width === undefined || info.height === undefined) {
    throw new Error('the encoded image reported no dimensions');
  }
  return {
    body,
    contentType,
    width: info.width,
    height: info.height,
    byteSize: body.byteLength,
  };
}

/**
 * Create the image processor.
 *
 * @param options - The accepted formats are fixed; the edge and thumbnail edge are defaults from the
 *   port so a caller cannot drift from the product's rule.
 */
export function createSharpImageProcessor(
  options: { readonly imageMaxEdge?: number; readonly thumbnailEdge?: number } = {},
): ImageProcessor {
  const imageMaxEdge = options.imageMaxEdge ?? IMAGE_MAX_EDGE;
  const thumbnailEdge = options.thumbnailEdge ?? IMAGE_THUMBNAIL_EDGE;

  return {
    async processImage(body, imageMaxBytes): Promise<ImageProcessResult> {
      if (body.byteLength > imageMaxBytes) {
        return {
          ok: false,
          refusal: mediaRefusal({
            reason: 'IMAGE_TOO_LARGE_BYTES',
            kind: 'image',
            imageMaxBytes,
            videoMaxBytes: imageMaxBytes,
            limit: { unit: 'bytes', value: imageMaxBytes },
          }),
        };
      }

      let format: string | undefined;
      try {
        const metadata = await sharp(Buffer.from(body), {
          failOn: 'error',
          limitInputPixels: 50_000_000,
        }).metadata();
        format = metadata.format;
      } catch {
        return { ok: false, refusal: decodeRefusal('DECODE_FAILED', imageMaxBytes) };
      }

      const contentType = format === undefined ? undefined : FORMAT_CONTENT_TYPE[format];
      if (contentType === undefined) {
        return {
          ok: false,
          refusal: {
            ...decodeRefusal('FORMAT_UNSUPPORTED', imageMaxBytes),
            acceptedFormats: IMAGE_CONTENT_TYPES,
          },
        };
      }

      try {
        const primary = await encode(
          sharp(Buffer.from(body), { failOn: 'error', limitInputPixels: 50_000_000 })
            .rotate()
            .resize({
              width: imageMaxEdge,
              height: imageMaxEdge,
              fit: 'inside',
              withoutEnlargement: true,
            }),
          contentType,
        ).toBuffer({ resolveWithObject: true });

        const thumbnail = await encode(
          sharp(Buffer.from(body), { failOn: 'error', limitInputPixels: 50_000_000 })
            .rotate()
            .resize({
              width: thumbnailEdge,
              height: thumbnailEdge,
              fit: 'inside',
              withoutEnlargement: true,
            }),
          contentType,
        ).toBuffer({ resolveWithObject: true });

        if (primary.info.width === 0 || primary.info.height === 0) {
          return { ok: false, refusal: decodeRefusal('DECODE_FAILED', imageMaxBytes) };
        }

        return {
          ok: true,
          media: {
            kind: 'image',
            contentType,
            body: new Uint8Array(primary.data),
            width: primary.info.width,
            height: primary.info.height,
            byteSize: primary.data.byteLength,
            thumbnail: await derivedImage(new Uint8Array(thumbnail.data), contentType),
            checksum: mediaChecksum(body),
            originalRetained: false,
          },
        };
      } catch {
        return { ok: false, refusal: decodeRefusal('PROCESSING_FAILED', imageMaxBytes) };
      }
    },
  };
}
