/**
 * The deterministic media processor double (`FEAT-015`, `C-094`).
 *
 * It implements the same {@link MediaProcessorPort} as the sharp/ffmpeg composite, so a use case, a
 * route or a worker test can drive every state without a decoder, a transcode or a temporary file. It
 * sniffs the bytes with the same rule as the adapter, refuses an unsupported format and a ceiling the
 * real processor would refuse, and answers deterministic processed bytes. It does not decode pixels
 * or inspect codecs: a test that needs those runs the real adapter.
 *
 * @module testing/fake-media-processor
 */
import {
  IMAGE_CONTENT_TYPES,
  VIDEO_CONTENT_TYPE,
  type MediaProcessInput,
  type MediaProcessResult,
  type MediaProcessorPort,
} from '../ports/media-processor.ts';
import { mediaChecksum } from '../media/checksum.ts';
import { ACCEPTED_MEDIA_FORMATS } from '../media/limits.ts';
import { sniffMedia } from '../media/sniff.ts';

/** The fake's knobs. */
export interface FakeMediaProcessorOptions {
  readonly imageMaxBytes?: number;
  readonly videoMaxBytes?: number;
  readonly videoMaxSeconds?: number;
  /** A duration to report for a video by its checksum; defaults to one second. */
  readonly videoDurations?: Readonly<Record<string, number>>;
}

/** The fake, with the calls it received for an assertion. */
export interface FakeMediaProcessor extends MediaProcessorPort {
  /** Every input passed to {@link MediaProcessorPort.process}, in order. */
  readonly calls: readonly MediaProcessInput[];
}

/** Deterministic processed bytes for one kind. */
function processedBytes(label: string, checksum: string): Uint8Array {
  return new TextEncoder().encode(`${label}:${checksum}`);
}

/**
 * Create the fake.
 *
 * @param options - The ceilings the real processor would enforce and any scripted video durations.
 */
export function createFakeMediaProcessor(
  options: FakeMediaProcessorOptions = {},
): FakeMediaProcessor {
  const imageMaxBytes = options.imageMaxBytes ?? 5_242_880;
  const videoMaxBytes = options.videoMaxBytes ?? 26_214_400;
  const videoMaxSeconds = options.videoMaxSeconds ?? 30;
  const calls: MediaProcessInput[] = [];

  return {
    calls,
    async process(input): Promise<MediaProcessResult> {
      calls.push(input);
      const checksum = mediaChecksum(input.body);
      const sniffed = sniffMedia(input.body);

      if (sniffed === null) {
        return {
          ok: false,
          refusal: {
            reason: 'FORMAT_UNSUPPORTED',
            acceptedFormats: ACCEPTED_MEDIA_FORMATS,
            maxBytes: videoMaxBytes,
          },
        };
      }

      if (sniffed.kind === 'image') {
        if (input.body.byteLength > imageMaxBytes) {
          return {
            ok: false,
            refusal: {
              reason: 'IMAGE_TOO_LARGE_BYTES',
              acceptedFormats: [...IMAGE_CONTENT_TYPES],
              maxBytes: imageMaxBytes,
              limit: { unit: 'bytes', value: imageMaxBytes },
            },
          };
        }
        const body = processedBytes('image', checksum);
        return {
          ok: true,
          media: {
            kind: 'image',
            contentType: sniffed.contentType,
            body,
            width: 100,
            height: 100,
            byteSize: body.byteLength,
            thumbnail: {
              body: processedBytes('thumbnail', checksum),
              contentType: sniffed.contentType,
              width: 48,
              height: 48,
              byteSize: processedBytes('thumbnail', checksum).byteLength,
            },
            checksum,
            originalRetained: false,
          },
        };
      }

      if (input.body.byteLength > videoMaxBytes) {
        return {
          ok: false,
          refusal: {
            reason: 'VIDEO_TOO_LARGE_BYTES',
            acceptedFormats: ACCEPTED_MEDIA_FORMATS,
            maxBytes: videoMaxBytes,
            maxDurationSeconds: videoMaxSeconds,
            limit: { unit: 'bytes', value: videoMaxBytes },
          },
        };
      }

      const duration = options.videoDurations?.[checksum] ?? 1;
      if (duration > videoMaxSeconds) {
        return {
          ok: false,
          refusal: {
            reason: 'VIDEO_TOO_LONG',
            acceptedFormats: ACCEPTED_MEDIA_FORMATS,
            maxBytes: videoMaxBytes,
            maxDurationSeconds: videoMaxSeconds,
            limit: { unit: 'seconds', value: videoMaxSeconds },
          },
        };
      }

      const body = processedBytes('video', checksum);
      return {
        ok: true,
        media: {
          kind: 'video',
          contentType: VIDEO_CONTENT_TYPE,
          body,
          width: 1280,
          height: 720,
          durationSeconds: Math.max(1, Math.min(videoMaxSeconds, Math.ceil(duration))),
          byteSize: body.byteLength,
          poster: {
            body: processedBytes('poster', checksum),
            contentType: 'image/jpeg',
            width: 1280,
            height: 720,
            byteSize: processedBytes('poster', checksum).byteLength,
          },
          captionTrackAvailable: true,
          checksum,
          originalRetained: false,
        },
      };
    },
  };
}
