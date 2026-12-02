/**
 * Image reduction and metadata removal (`FEAT-015`, `NFR-047`, `C-094`).
 *
 * The camera and location tags are asserted on the bytes a stored variant would carry, not only on
 * the metadata object, so a re-encoding that quietly re-attached an EXIF block fails here.
 */
import { describe, expect, it } from 'vitest';
import sharp from 'sharp';

import { createSharpImageProcessor } from './sharp.ts';
import { createTestImage } from '../test-fixtures.ts';
import { IMAGE_MAX_EDGE, IMAGE_THUMBNAIL_EDGE } from '../../ports/media-processor.ts';

const FIVE_MEGABYTES = 5 * 1024 * 1024;

describe('image processor', () => {
  it('reduces a 4000-pixel image to the 2048-pixel longest edge rather than refusing it', async () => {
    const input = await createTestImage({ format: 'jpeg', width: 4000, height: 2000 });
    const result = await createSharpImageProcessor().processImage(input, FIVE_MEGABYTES);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.media.kind).toBe('image');
    expect(result.media.width).toBe(IMAGE_MAX_EDGE);
    expect(result.media.height).toBe(IMAGE_MAX_EDGE / 2);
    expect(result.media.thumbnail.width).toBe(IMAGE_THUMBNAIL_EDGE);
    expect(result.media.thumbnail.height).toBe(IMAGE_THUMBNAIL_EDGE / 2);
    expect(result.media.originalRetained).toBe(false);
  });

  it('strips GPS, device and capture metadata from an accepted JPEG', async () => {
    const input = await createTestImage({
      format: 'jpeg',
      width: 3000,
      height: 1500,
      withGps: true,
    });
    const before = await sharp(input).metadata();
    expect(before.exif).toBeDefined();

    const result = await createSharpImageProcessor().processImage(input, FIVE_MEGABYTES);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.media.kind).toBe('image');

    const after = await sharp(result.media.body).metadata();
    expect(after.exif).toBeUndefined();
    const text = Buffer.from(result.media.body).toString('latin1');
    expect(text).not.toContain('TestCamera');
    expect(text).not.toContain('GPS');
    expect(text).not.toContain('ODP-Test');
  });

  it('accepts PNG and WebP and keeps their content type', async () => {
    const png = await createTestImage({ format: 'png', width: 1000, height: 600 });
    const webp = await createTestImage({ format: 'webp', width: 1000, height: 600 });

    const pngResult = await createSharpImageProcessor().processImage(png, FIVE_MEGABYTES);
    const webpResult = await createSharpImageProcessor().processImage(webp, FIVE_MEGABYTES);

    expect(pngResult.ok && pngResult.media.contentType).toBe('image/png');
    expect(webpResult.ok && webpResult.media.contentType).toBe('image/webp');
  });

  it('refuses a format outside JPEG, PNG and WebP and names the accepted formats', async () => {
    const gif = await sharp({
      create: { width: 10, height: 10, channels: 3, background: '#336699' },
    })
      .gif()
      .toBuffer();

    const result = await createSharpImageProcessor().processImage(
      new Uint8Array(gif),
      FIVE_MEGABYTES,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal.reason).toBe('FORMAT_UNSUPPORTED');
    expect(result.refusal.acceptedFormats).toEqual(['image/jpeg', 'image/png', 'image/webp']);
  });

  it('refuses an image above the byte ceiling and states the limit', async () => {
    const input = await createTestImage({ format: 'jpeg', width: 400, height: 300 });
    const result = await createSharpImageProcessor().processImage(input, 100);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal.reason).toBe('IMAGE_TOO_LARGE_BYTES');
    expect(result.refusal.limit).toEqual({ unit: 'bytes', value: 100 });
    expect(result.refusal.maxBytes).toBe(100);
  });

  it('refuses truncated bytes as a decode failure, never as accepted media', async () => {
    const truncated = new Uint8Array([0xff, 0xd8, 0xff, 0x00, 0x01]);
    const result = await createSharpImageProcessor().processImage(truncated, FIVE_MEGABYTES);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal.reason).toBe('DECODE_FAILED');
  });
});
