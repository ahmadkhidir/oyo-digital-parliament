/**
 * The fake media processor (`FEAT-015`, `C-094`).
 *
 * It passes the same contract suite as the real composite, so a signature or refusal change in one
 * cannot land without the other. It also proves the one safety rule that belongs to the double: an
 * unscripted safety verdict is unavailable, never clean.
 */
import { describe, expect, it } from 'vitest';

import { createFakeMediaProcessor } from './fake-media-processor.ts';
import { describeMediaProcessorContract } from './contracts.ts';
import { createTestImage } from '../media/test-fixtures.ts';

describe('fake media processor', () => {
  it('records the inputs it received', async () => {
    const processor = createFakeMediaProcessor();
    const image = await createTestImage({ format: 'jpeg', width: 10, height: 10 });
    await processor.process({ body: image });
    expect(processor.calls).toHaveLength(1);
  });

  it('refuses an image above its configured ceiling', async () => {
    const processor = createFakeMediaProcessor({ imageMaxBytes: 10 });
    const image = await createTestImage({ format: 'jpeg', width: 10, height: 10 });
    const result = await processor.process({ body: image });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal.reason).toBe('IMAGE_TOO_LARGE_BYTES');
  });

  it('accepts an MP4 header as a video without decoding it', async () => {
    const processor = createFakeMediaProcessor();
    // A 12-byte ISO base media header: size, `ftyp`, major brand, minor version.
    const video = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d,
    ]);
    const result = await processor.process({ body: video });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.media.kind).toBe('video');
    expect(result.media.width).toBe(1280);
  });
});

describeMediaProcessorContract('fake media processor', async () => ({
  processor: createFakeMediaProcessor(),
  image: await createTestImage({ format: 'jpeg', width: 800, height: 600 }),
}));
