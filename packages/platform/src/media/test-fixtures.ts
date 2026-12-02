/**
 * Media fixtures for the platform's own tests (`FEAT-015`, `NFR-047`).
 *
 * They are generated at test time with the same pinned libraries the adapters use, so no binary
 * image or video is committed. A test that needs a GPS tag, a reduced edge or a non-H.264 codec asks
 * for it here rather than describing it in a comment.
 *
 * This module is not exported from the package root or the testing subpath; only the tests beside
 * the media adapters import it.
 *
 * @module media/test-fixtures
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

import sharp from 'sharp';

const require = createRequire(import.meta.url);

/** Generate a solid JPEG, PNG or WebP with the given dimensions. */
export async function createTestImage(input: {
  readonly format: 'jpeg' | 'png' | 'webp';
  readonly width?: number;
  readonly height?: number;
  readonly withGps?: boolean;
}): Promise<Uint8Array> {
  const base = sharp({
    create: {
      width: input.width ?? 3000,
      height: input.height ?? 1500,
      channels: 3,
      background: { r: 51, g: 102, b: 153 },
    },
  });

  const encoded =
    input.format === 'jpeg'
      ? await base.jpeg().toBuffer()
      : input.format === 'png'
        ? await base.png().toBuffer()
        : await base.webp().toBuffer();

  if (input.withGps !== true) return new Uint8Array(encoded);

  const tagged =
    input.format === 'jpeg'
      ? await sharp(encoded)
          .withExif({
            IFD0: { Make: 'TestCamera', Model: 'ODP-Test' },
            IFD3: {
              GPSLatitudeRef: 'N',
              GPSLatitude: '8/1 30/1 0/1',
              GPSLongitudeRef: 'E',
              GPSLongitude: '3/1 22/1 0/1',
            },
          })
          .jpeg()
          .toBuffer()
      : await sharp(encoded).webp().toBuffer();
  return new Uint8Array(tagged);
}

/** Run ffmpeg and return the bytes it wrote to stdout. */
function ffmpegToBuffer(args: readonly string[]): Promise<Uint8Array> {
  const ffmpegPath = require('ffmpeg-static') as string | null;
  if (ffmpegPath === null) return Promise.reject(new Error('ffmpeg-static is not installed'));

  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, [...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const chunks: Buffer[] = [];
    const errors: Buffer[] = [];
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('the fixture video generation timed out'));
    }, 120_000);

    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => errors.push(chunk));
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`the fixture video generator exited with ${String(code)}`));
        return;
      }
      resolve(new Uint8Array(Buffer.concat(chunks)));
    });
  });
}

/** Generate a one-second MP4 with a test pattern and, by default, an AAC tone. */
export function createTestVideo(
  input: {
    readonly seconds?: number;
    readonly videoCodec?: 'libx264' | 'mpeg4';
    readonly audioCodec?: 'aac' | 'libmp3lame' | 'none';
  } = {},
): Promise<Uint8Array> {
  const seconds = input.seconds ?? 1;
  const videoCodec = input.videoCodec ?? 'libx264';
  const audioCodec = input.audioCodec ?? 'aac';
  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'testsrc=size=640x360:rate=25',
  ];

  if (audioCodec !== 'none') {
    args.push('-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100');
  }

  args.push('-t', String(seconds), '-c:v', videoCodec);
  if (videoCodec === 'libx264') args.push('-pix_fmt', 'yuv420p');
  if (audioCodec !== 'none') args.push('-c:a', audioCodec, '-b:a', '96k', '-shortest');

  args.push('-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1');

  return ffmpegToBuffer(args);
}
