/**
 * The media processor the Media Service calls (`FEAT-015`, `NFR-016`, `NFR-017`, `C-094`, `C-096`).
 *
 * One entry point sniffs the bytes, routes an image to the image processor and a video to the video
 * processor, and holds both behind the configured processing deadline. A format outside the accepted
 * four is refused before either processor runs; a timeout or an unexpected failure is a typed refusal,
 * never an accepted media.
 *
 * @module media/processor
 */
import {
  type MediaProcessResult,
  type MediaProcessorPort,
  type MediaRefusal,
} from '../ports/media-processor.ts';
import { ACCEPTED_IMAGE_FORMATS, ACCEPTED_MEDIA_FORMATS } from './limits.ts';
import { createSharpImageProcessor, type ImageProcessor } from './image/sharp.ts';
import { createFfmpegVideoProcessor, type VideoProcessor } from './video/ffmpeg.ts';
import { sniffMedia } from './sniff.ts';
import { ProcessingTimeoutError, withProcessingTimeout } from './timeout.ts';

/** The limits and binaries the processor is built from. */
export interface MediaProcessorOptions {
  /** The accepted image byte ceiling (`FEAT-015`). */
  readonly imageMaxBytes: number;
  /** The accepted video byte ceiling (`FEAT-015`). */
  readonly videoMaxBytes: number;
  /** The accepted video duration ceiling in whole seconds (`FEAT-015`). */
  readonly videoMaxSeconds: number;
  /** The processing deadline (`C-094`). */
  readonly processingTimeoutMs: number;
  /** Test seam for the image half. */
  readonly image?: ImageProcessor;
  /** Test seam for the video half. */
  readonly video?: VideoProcessor;
}

/** A refusal for bytes that match none of the accepted formats. */
function unsupportedFormat(videoMaxBytes: number): MediaRefusal {
  return {
    reason: 'FORMAT_UNSUPPORTED',
    acceptedFormats: ACCEPTED_MEDIA_FORMATS,
    maxBytes: videoMaxBytes,
  };
}

/**
 * Build the processor.
 *
 * @param options - The ceilings, deadline and optional test processors.
 */
export function createMediaProcessor(options: MediaProcessorOptions): MediaProcessorPort {
  const image = options.image ?? createSharpImageProcessor();
  const video = options.video ?? createFfmpegVideoProcessor();

  return {
    async process(input): Promise<MediaProcessResult> {
      const sniffed = sniffMedia(input.body);
      if (sniffed === null) {
        return { ok: false, refusal: unsupportedFormat(options.videoMaxBytes) };
      }

      const work =
        sniffed.kind === 'image'
          ? () => image.processImage(input.body, options.imageMaxBytes)
          : () => video.processVideo(input.body, options.videoMaxBytes, options.videoMaxSeconds);

      try {
        return await withProcessingTimeout(async () => work(), options.processingTimeoutMs);
      } catch (error) {
        if (error instanceof ProcessingTimeoutError) {
          return {
            ok: false,
            refusal: {
              reason: 'PROCESSING_TIMEOUT',
              acceptedFormats:
                sniffed.kind === 'image' ? ACCEPTED_IMAGE_FORMATS : ACCEPTED_MEDIA_FORMATS,
              maxBytes: sniffed.kind === 'image' ? options.imageMaxBytes : options.videoMaxBytes,
              ...(sniffed.kind === 'video' ? { maxDurationSeconds: options.videoMaxSeconds } : {}),
            },
          };
        }
        return {
          ok: false,
          refusal: {
            reason: 'PROCESSING_FAILED',
            acceptedFormats:
              sniffed.kind === 'image' ? ACCEPTED_IMAGE_FORMATS : ACCEPTED_MEDIA_FORMATS,
            maxBytes: sniffed.kind === 'image' ? options.imageMaxBytes : options.videoMaxBytes,
            ...(sniffed.kind === 'video' ? { maxDurationSeconds: options.videoMaxSeconds } : {}),
          },
        };
      }
    },
  };
}
