/**
 * The media key scheme (`FEAT-015`, `C-094`).
 *
 * A key carries the opaque attachment identifier and one of four fixed variant names. It never
 * carries a file name, an author, a member identifier or a ward description.
 */
import { describe, expect, it } from 'vitest';

import { mediaObjectKey, mediaReadPath } from './keys.ts';
import { CONTRACT_ATTACHMENT_ID } from '../../../testing/contracts.ts';

describe('media key scheme', () => {
  it('builds one key per attachment and variant', () => {
    expect(mediaObjectKey(CONTRACT_ATTACHMENT_ID, 'media')).toBe(
      `media/${CONTRACT_ATTACHMENT_ID}/media`,
    );
    expect(mediaObjectKey(CONTRACT_ATTACHMENT_ID, 'thumbnail')).toBe(
      `media/${CONTRACT_ATTACHMENT_ID}/thumbnail`,
    );
    expect(mediaObjectKey(CONTRACT_ATTACHMENT_ID, 'poster')).toBe(
      `media/${CONTRACT_ATTACHMENT_ID}/poster`,
    );
    expect(mediaObjectKey(CONTRACT_ATTACHMENT_ID, 'captions')).toBe(
      `media/${CONTRACT_ATTACHMENT_ID}/captions`,
    );
  });

  it('carries no file name, author, member identifier or ward description', () => {
    const key = mediaObjectKey(CONTRACT_ATTACHMENT_ID, 'thumbnail');
    expect(key).not.toContain('.jpg');
    expect(key).not.toContain('.mp4');
    expect(key).not.toContain('member');
    expect(key).not.toContain('ward');
    expect(key.split('/')).toHaveLength(3);
  });

  it('refuses a value that is not an attachment identifier', () => {
    expect(() => mediaObjectKey('sub_01J9ZP1Q3R5S7T9V1W3X5Y7ZA', 'media')).toThrow();
    expect(() => mediaObjectKey('../../etc/passwd', 'media')).toThrow();
    expect(() => mediaObjectKey('att_', 'media')).toThrow();
  });

  it('builds a same-origin read path, not a storage address', () => {
    expect(mediaReadPath(CONTRACT_ATTACHMENT_ID, 'media')).toBe(
      `/api/attachments/${CONTRACT_ATTACHMENT_ID}`,
    );
    expect(mediaReadPath(CONTRACT_ATTACHMENT_ID, 'poster')).toBe(
      `/api/attachments/${CONTRACT_ATTACHMENT_ID}?variant=poster`,
    );
    expect(mediaReadPath(CONTRACT_ATTACHMENT_ID, 'media')).not.toContain('media/');
    expect(mediaReadPath(CONTRACT_ATTACHMENT_ID, 'media')).not.toContain('s3');
  });
});
