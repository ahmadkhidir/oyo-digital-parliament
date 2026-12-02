/**
 * Video acceptance and transcoding (`FEAT-015`, `NFR-017`, `C-094`).
 *
 * The fixtures are generated with the pinned ffmpeg at test time, so the codec and duration checks
 * run against real MP4 bytes rather than a hand-written header. A transcode is allowed more than
 * Vitest's default because it starts two child processes per assertion.
 */
import { describe, expect, it } from 'vitest';

import { createFfmpegVideoProcessor } from './ffmpeg.ts';
import { createTestVideo } from '../test-fixtures.ts';
import { VIDEO_OUTPUT_WIDTH } from '../../ports/media-processor.ts';

const TWENTY_FIVE_MEGABYTES = 25 * 1024 * 1024;
const THIRTY_SECONDS = 30;
const TIMEOUT_MS = 60_000;

describe('video processor', () => {
  it(
    'transcodes H.264/AAC to 1280 wide with a poster frame and the caption slot',
    async () => {
      const input = await createTestVideo();
      const result = await createFfmpegVideoProcessor().processVideo(
        input,
        TWENTY_FIVE_MEGABYTES,
        THIRTY_SECONDS,
      );

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.media.kind).toBe('video');
      expect(result.media.contentType).toBe('video/mp4');
      expect(result.media.width).toBe(VIDEO_OUTPUT_WIDTH);
      expect(result.media.height).toBe(720);
      expect(result.media.durationSeconds).toBe(2);
      expect(result.media.poster.contentType).toBe('image/jpeg');
      expect(result.media.poster.body[0]).toBe(0xff);
      expect(result.media.poster.body[1]).toBe(0xd8);
      expect(result.media.captionTrackAvailable).toBe(true);
      expect(result.media.originalRetained).toBe(false);
      expect(result.media.byteSize).toBe(result.media.body.byteLength);
    },
    TIMEOUT_MS,
  );

  it(
    'refuses a video past the duration ceiling with the limit stated',
    async () => {
      const input = await createTestVideo({ seconds: 2 });
      const result = await createFfmpegVideoProcessor().processVideo(
        input,
        TWENTY_FIVE_MEGABYTES,
        1,
      );

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.refusal.reason).toBe('VIDEO_TOO_LONG');
      expect(result.refusal.limit).toEqual({ unit: 'seconds', value: 1 });
      expect(result.refusal.maxDurationSeconds).toBe(1);
    },
    TIMEOUT_MS,
  );

  it(
    'refuses a video above the byte ceiling before transcoding',
    async () => {
      const input = await createTestVideo();
      const result = await createFfmpegVideoProcessor().processVideo(input, 1024, THIRTY_SECONDS);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.refusal.reason).toBe('VIDEO_TOO_LARGE_BYTES');
      expect(result.refusal.limit).toEqual({ unit: 'bytes', value: 1024 });
    },
    TIMEOUT_MS,
  );

  it(
    'refuses a video stream that is not H.264',
    async () => {
      const input = await createTestVideo({ videoCodec: 'mpeg4' });
      const result = await createFfmpegVideoProcessor().processVideo(
        input,
        TWENTY_FIVE_MEGABYTES,
        THIRTY_SECONDS,
      );

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.refusal.reason).toBe('VIDEO_CODEC_UNSUPPORTED');
    },
    TIMEOUT_MS,
  );

  it(
    'refuses an audio stream that is not AAC',
    async () => {
      const input = await createTestVideo({ audioCodec: 'libmp3lame' });
      const result = await createFfmpegVideoProcessor().processVideo(
        input,
        TWENTY_FIVE_MEGABYTES,
        THIRTY_SECONDS,
      );

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.refusal.reason).toBe('AUDIO_CODEC_UNSUPPORTED');
    },
    TIMEOUT_MS,
  );

  it(
    'refuses bytes that are not a decodable MP4, never as accepted media',
    async () => {
      const result = await createFfmpegVideoProcessor().processVideo(
        new TextEncoder().encode('not a video'),
        TWENTY_FIVE_MEGABYTES,
        THIRTY_SECONDS,
      );

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(['DECODE_FAILED', 'FORMAT_UNSUPPORTED']).toContain(result.refusal.reason);
    },
    TIMEOUT_MS,
  );
});
