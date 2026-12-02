/**
 * The composite media processor (`FEAT-015`, `NFR-016`, `NFR-017`, `C-094`).
 *
 * It routes by sniffed bytes, holds both halves behind one deadline, and refuses an unsupported
 * format before a decoder runs. The shared contract suite runs against the real sharp/ffmpeg
 * composite; the fake runs the same suite in `fake-media-processor.test.ts`.
 */
import { describe, expect, it } from 'vitest';

import { createMediaProcessor } from './processor.ts';
import { createSharpImageProcessor } from './image/sharp.ts';
import { createFfmpegVideoProcessor } from './video/ffmpeg.ts';
import { createTestImage, createTestVideo } from './test-fixtures.ts';
import { describeMediaProcessorContract } from '../testing/contracts.ts';
import type { MediaProcessorPort } from '../ports/media-processor.ts';

const FIVE_MEGABYTES = 5 * 1024 * 1024;
const TWENTY_FIVE_MEGABYTES = 25 * 1024 * 1024;

function realProcessor(): MediaProcessorPort {
  return createMediaProcessor({
    imageMaxBytes: FIVE_MEGABYTES,
    videoMaxBytes: TWENTY_FIVE_MEGABYTES,
    videoMaxSeconds: 30,
    processingTimeoutMs: 180_000,
  });
}

describe('composite media processor', () => {
  it('refuses an unsupported format before either half runs', async () => {
    const result = await realProcessor().process({
      body: new TextEncoder().encode('plain text'),
      declaredContentType: 'image/jpeg',
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal.reason).toBe('FORMAT_UNSUPPORTED');
  });

  it('hands an image to the image half and a video to the video half', async () => {
    const image = await createTestImage({ format: 'jpeg', width: 640, height: 480 });
    const video = await createTestVideo();
    const processor = realProcessor();

    const imageResult = await processor.process({ body: image });
    const videoResult = await processor.process({ body: video });

    expect(imageResult.ok && imageResult.media.kind).toBe('image');
    expect(videoResult.ok && videoResult.media.kind).toBe('video');
  }, 60_000);

  it('refuses a processing run that passes the configured deadline', async () => {
    const processor = createMediaProcessor({
      imageMaxBytes: FIVE_MEGABYTES,
      videoMaxBytes: TWENTY_FIVE_MEGABYTES,
      videoMaxSeconds: 30,
      processingTimeoutMs: 1,
      image: { processImage: async () => new Promise(() => undefined) },
      video: {
        processVideo: async () => new Promise(() => undefined),
      },
    });

    const input = await createTestImage({ format: 'jpeg', width: 100, height: 100 });
    const result = await processor.process({ body: input });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal.reason).toBe('PROCESSING_TIMEOUT');
  });

  it('uses the real adapters behind the port', () => {
    expect(typeof createSharpImageProcessor().processImage).toBe('function');
    expect(typeof createFfmpegVideoProcessor().processVideo).toBe('function');
  });
});

describeMediaProcessorContract('real media processor', async () => ({
  processor: realProcessor(),
  image: await createTestImage({ format: 'jpeg', width: 800, height: 600 }),
}));
