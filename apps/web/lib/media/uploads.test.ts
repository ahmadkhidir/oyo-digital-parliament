/**
 * Evidence staging (`C-094`, `C-096`, `FEAT-015`).
 *
 * The received bytes must never occupy a processed variant key: the media store writes each
 * `media/<att>/<variant>` object once, and the worker has to write the processed `media` variant
 * without deleting the original first. This suite guards the key the upload path stages under.
 */
import { describe, expect, it } from 'vitest';
import { stagingKeyFor } from './staging';

describe('the upload staging key (C-094, C-096)', () => {
  it('is distinct from every processed variant key', () => {
    const attachmentId = 'att_EXAMPLE0001';

    expect(stagingKeyFor(attachmentId)).toBe(`media-staging/${attachmentId}/original`);
    expect(stagingKeyFor(attachmentId).startsWith('media/')).toBe(false);
    expect(stagingKeyFor(attachmentId)).not.toBe(`media/${attachmentId}/media`);
    expect(stagingKeyFor(attachmentId)).not.toBe(`media/${attachmentId}/thumbnail`);
    expect(stagingKeyFor(attachmentId)).not.toBe(`media/${attachmentId}/poster`);
  });

  it('carries the opaque attachment identifier and nothing personal', () => {
    const key = stagingKeyFor('att_EXAMPLE0001');
    expect(key).not.toMatch(/mbr_|telephone|name|ward/i);
  });
});
