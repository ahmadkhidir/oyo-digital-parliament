/**
 * The video processor over ffmpeg (`FEAT-015`, `NFR-017`, `C-094`).
 *
 * A video must be an MP4 whose video stream is H.264; an audio stream, when present, must be AAC. It
 * is refused above the configured byte and duration ceilings and transcoded to 1280 pixels wide with
 * a poster frame. Container and stream metadata are dropped, so no capture device or location tag
 * survives the transcode. The original is never retained.
 *
 * The binaries are pinned by `ffmpeg-static` and `ffprobe-static`, so a deployment does not depend on
 * a host-installed ffmpeg. The bytes travel through stdin and stdout; no temporary file, file name or
 * media content is written to disk or a log.
 *
 * @module media/video/ffmpeg
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

import {
  VIDEO_CONTENT_TYPE,
  VIDEO_OUTPUT_WIDTH,
  type DerivedImage,
  type MediaRefusal,
  type ProcessedVideo,
} from '../../ports/media-processor.ts';
import { mediaChecksum } from '../checksum.ts';
import { mediaRefusal } from '../limits.ts';

const require = createRequire(import.meta.url);

/** The ffmpeg path exported by `ffmpeg-static`; it is `null` when the install script did not run. */
const ffmpegStatic: string | null = require('ffmpeg-static') as string | null;

/** The ffprobe path exported by `ffprobe-static`; the package ships no type declaration. */
function defaultFfprobePath(): string {
  const resolved = require('ffprobe-static') as { readonly path?: unknown };
  if (typeof resolved.path !== 'string') {
    throw new Error('the pinned ffprobe binary is missing');
  }
  return resolved.path;
}

/** The video half of the media processor. */
export interface VideoProcessor {
  /**
   * Transcode one video and extract its poster.
   *
   * @param body - The received bytes.
   * @param videoMaxBytes - The configured video byte ceiling.
   * @param videoMaxSeconds - The configured duration ceiling in whole seconds.
   */
  processVideo(
    body: Uint8Array,
    videoMaxBytes: number,
    videoMaxSeconds: number,
  ): Promise<VideoProcessResult>;
}

/** One video's answer. */
export type VideoProcessResult =
  | { readonly ok: true; readonly media: ProcessedVideo }
  | { readonly ok: false; readonly refusal: MediaRefusal };

/** The probe output this adapter reads; everything else in it is ignored. */
interface ProbeOutput {
  readonly format?: {
    readonly format_name?: string;
    readonly duration?: string;
  };
  readonly streams?: readonly {
    readonly codec_type?: string;
    readonly codec_name?: string;
    readonly width?: number;
    readonly height?: number;
    readonly duration?: string;
  }[];
}

/** A child process that did not complete. The raw stderr is never surfaced. */
class ToolFailedError extends Error {
  constructor() {
    super('the media tool did not complete');
    this.name = 'ToolFailedError';
  }
}

/** Start a child process and feed it the bytes, capturing stdout. */
function runTool(input: {
  readonly binary: string;
  readonly args: readonly string[];
  readonly body: Uint8Array;
  readonly signal: AbortSignal;
  readonly maxOutputBytes: number;
}): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const child = spawn(input.binary, [...input.args], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const chunks: Buffer[] = [];
    let outputBytes = 0;
    let settled = false;

    const fail = (): void => {
      if (settled) return;
      settled = true;
      reject(new ToolFailedError());
    };

    const abort = (): void => {
      child.kill('SIGKILL');
      fail();
    };
    input.signal.addEventListener('abort', abort, { once: true });

    child.stdout.on('data', (chunk: Buffer) => {
      outputBytes += chunk.byteLength;
      if (outputBytes > input.maxOutputBytes) {
        child.kill('SIGKILL');
        fail();
        return;
      }
      chunks.push(chunk);
    });
    // The tool's diagnostics can quote the media, so they are drained and discarded.
    child.stderr.resume();
    child.on('error', fail);
    child.on('close', (code) => {
      input.signal.removeEventListener('abort', abort);
      if (settled) return;
      if (code !== 0) {
        fail();
        return;
      }
      settled = true;
      resolve(new Uint8Array(Buffer.concat(chunks)));
    });

    child.stdin.on('error', () => {
      // A tool that exits before reading the whole input closes the pipe; the exit code decides.
    });
    child.stdin.end(Buffer.from(input.body));
  });
}

/** Parse one numeric field without trusting the tool's shape. */
function numberOf(value: string | number | undefined): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value !== '') return Number(value);
  return Number.NaN;
}

/** The even output height ffmpeg produces for a 1280-wide scale, or 0 when the ratio is unusable. */
function outputHeight(sourceWidth: number, sourceHeight: number): number {
  if (sourceWidth <= 0 || sourceHeight <= 0) return 0;
  const scaled = Math.round((VIDEO_OUTPUT_WIDTH * sourceHeight) / sourceWidth);
  return scaled < 2 ? 0 : scaled - (scaled % 2);
}

/** A refusal with the video ceilings stated. */
function videoRefusal(input: {
  readonly reason: Parameters<typeof mediaRefusal>[0]['reason'];
  readonly videoMaxBytes: number;
  readonly videoMaxSeconds: number;
  readonly limit?: { readonly unit: 'bytes' | 'seconds'; readonly value: number };
}): MediaRefusal {
  return mediaRefusal({
    reason: input.reason,
    kind: 'video',
    imageMaxBytes: input.videoMaxBytes,
    videoMaxBytes: input.videoMaxBytes,
    videoMaxSeconds: input.videoMaxSeconds,
    ...(input.limit === undefined ? {} : { limit: input.limit }),
  });
}

/**
 * Create the video processor.
 *
 * @param options - Optional binary paths, so a test can substitute a scripted tool; the defaults are
 *   the pinned binaries shipped with the package.
 */
export function createFfmpegVideoProcessor(
  options: {
    readonly ffmpegPath?: string;
    readonly ffprobePath?: string;
  } = {},
): VideoProcessor {
  const ffmpegPath = options.ffmpegPath ?? ffmpegStatic;
  const ffprobePath = options.ffprobePath ?? defaultFfprobePath();
  if (ffmpegPath === null) throw new Error('the pinned ffmpeg binary is missing');

  return {
    async processVideo(body, videoMaxBytes, videoMaxSeconds): Promise<VideoProcessResult> {
      if (body.byteLength > videoMaxBytes) {
        return {
          ok: false,
          refusal: videoRefusal({
            reason: 'VIDEO_TOO_LARGE_BYTES',
            videoMaxBytes,
            videoMaxSeconds,
            limit: { unit: 'bytes', value: videoMaxBytes },
          }),
        };
      }

      let probe: ProbeOutput;
      try {
        const raw = await withDeadline((signal) =>
          runTool({
            binary: ffprobePath,
            args: [
              '-v',
              'error',
              '-print_format',
              'json',
              '-show_format',
              '-show_streams',
              'pipe:0',
            ],
            body,
            signal,
            maxOutputBytes: 1_048_576,
          }),
        );
        probe = JSON.parse(new TextDecoder().decode(raw)) as ProbeOutput;
      } catch (error) {
        return {
          ok: false,
          refusal: videoRefusal({
            reason: error instanceof DeadlineError ? 'PROCESSING_TIMEOUT' : 'DECODE_FAILED',
            videoMaxBytes,
            videoMaxSeconds,
          }),
        };
      }

      const formatName = probe.format?.format_name ?? '';
      if (!formatName.split(',').includes('mp4')) {
        return {
          ok: false,
          refusal: videoRefusal({ reason: 'FORMAT_UNSUPPORTED', videoMaxBytes, videoMaxSeconds }),
        };
      }

      const videoStream = probe.streams?.find((stream) => stream.codec_type === 'video');
      if (videoStream === undefined || videoStream.codec_name !== 'h264') {
        return {
          ok: false,
          refusal: videoRefusal({
            reason: 'VIDEO_CODEC_UNSUPPORTED',
            videoMaxBytes,
            videoMaxSeconds,
          }),
        };
      }

      const audioStreams = (probe.streams ?? []).filter((stream) => stream.codec_type === 'audio');
      if (audioStreams.some((stream) => stream.codec_name !== 'aac')) {
        return {
          ok: false,
          refusal: videoRefusal({
            reason: 'AUDIO_CODEC_UNSUPPORTED',
            videoMaxBytes,
            videoMaxSeconds,
          }),
        };
      }

      const duration = numberOf(probe.format?.duration ?? videoStream.duration);
      if (!Number.isFinite(duration) || duration <= 0) {
        return {
          ok: false,
          refusal: videoRefusal({ reason: 'DECODE_FAILED', videoMaxBytes, videoMaxSeconds }),
        };
      }
      if (duration > videoMaxSeconds) {
        return {
          ok: false,
          refusal: videoRefusal({
            reason: 'VIDEO_TOO_LONG',
            videoMaxBytes,
            videoMaxSeconds,
            limit: { unit: 'seconds', value: videoMaxSeconds },
          }),
        };
      }

      const sourceWidth = videoStream.width ?? 0;
      const sourceHeight = videoStream.height ?? 0;
      const height = outputHeight(sourceWidth, sourceHeight);
      if (height === 0) {
        return {
          ok: false,
          refusal: videoRefusal({ reason: 'DECODE_FAILED', videoMaxBytes, videoMaxSeconds }),
        };
      }

      const posterAt = Math.min(1, duration / 2);

      try {
        const transcoded = await withDeadline((signal) =>
          runTool({
            binary: ffmpegPath,
            args: [
              '-hide_banner',
              '-loglevel',
              'error',
              '-nostdin',
              '-i',
              'pipe:0',
              '-map',
              '0:v:0',
              '-map',
              '0:a:0?',
              '-vf',
              `scale=${VIDEO_OUTPUT_WIDTH}:-2`,
              '-c:v',
              'libx264',
              '-preset',
              'medium',
              '-crf',
              '23',
              '-pix_fmt',
              'yuv420p',
              '-profile:v',
              'high',
              '-c:a',
              'aac',
              '-b:a',
              '128k',
              '-ac',
              '2',
              '-map_metadata',
              '-1',
              '-movflags',
              'frag_keyframe+empty_moov+default_base_moof',
              '-f',
              'mp4',
              'pipe:1',
            ],
            body,
            signal,
            maxOutputBytes: videoMaxBytes * 2,
          }),
        );

        const poster = await withDeadline((signal) =>
          runTool({
            binary: ffmpegPath,
            args: [
              '-hide_banner',
              '-loglevel',
              'error',
              '-nostdin',
              '-i',
              'pipe:0',
              '-ss',
              posterAt.toFixed(3),
              '-frames:v',
              '1',
              '-vf',
              `scale=${VIDEO_OUTPUT_WIDTH}:-2`,
              '-q:v',
              '3',
              '-f',
              'image2pipe',
              '-vcodec',
              'mjpeg',
              'pipe:1',
            ],
            body,
            signal,
            maxOutputBytes: 5 * 1024 * 1024,
          }),
        );

        const posterImage: DerivedImage = {
          body: poster,
          contentType: 'image/jpeg',
          width: VIDEO_OUTPUT_WIDTH,
          height,
          byteSize: poster.byteLength,
        };

        return {
          ok: true,
          media: {
            kind: 'video',
            contentType: VIDEO_CONTENT_TYPE,
            body: transcoded,
            width: VIDEO_OUTPUT_WIDTH,
            height,
            durationSeconds: Math.max(1, Math.min(videoMaxSeconds, Math.ceil(duration))),
            byteSize: transcoded.byteLength,
            poster: posterImage,
            captionTrackAvailable: true,
            checksum: mediaChecksum(body),
            originalRetained: false,
          },
        };
      } catch (error) {
        return {
          ok: false,
          refusal: videoRefusal({
            reason: error instanceof DeadlineError ? 'PROCESSING_TIMEOUT' : 'PROCESSING_FAILED',
            videoMaxBytes,
            videoMaxSeconds,
          }),
        };
      }
    },
  };
}

/** A local deadline so a directly-called adapter is still bounded. */
class DeadlineError extends Error {
  constructor() {
    super('the media tool deadline passed');
    this.name = 'DeadlineError';
  }
}

/**
 * Bound one tool call. The composite processor applies the configured deadline; this guard keeps a
 * direct call from hanging forever and maps the timeout to a stable refusal.
 */
async function withDeadline<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => {
        controller.abort();
        reject(new DeadlineError());
      },
      // A transcode allowance generous enough for a 30-second video on the smallest deployable, while
      // still bounded; the configured processing timeout is enforced by the composite above.
      600_000,
    );
  });
  try {
    return await Promise.race([work(controller.signal), deadline]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
