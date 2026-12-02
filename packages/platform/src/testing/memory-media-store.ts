/**
 * The media object store double (`FEAT-015`, `C-094`).
 *
 * It implements the same {@link MediaObjectStore} as the S3 adapter: write-once, a missing variant
 * reads as `null`, and deleting an attachment removes every variant. It holds bytes in memory and
 * uses the same key and same-origin path builders, so a key or route change cannot land in one and
 * not the other. It is never exported from the package root.
 *
 * @module testing/memory-media-store
 */
import {
  MEDIA_STORED_VARIANTS,
  type MediaObjectStore,
  type MediaReadVariant,
  type MediaStoreWrite,
  type StoredMedia,
} from '../ports/object-store.ts';
import { ObjectKeyTakenError } from '../adapters/storage/s3/adapter.ts';
import { mediaObjectKey, mediaReadPath } from '../adapters/storage/media/keys.ts';

/** The in-memory store, with the state a test may inspect. */
export interface MemoryMediaStore extends MediaObjectStore {
  /** Whether one variant is present. */
  has(attachmentId: string, variant: MediaReadVariant): boolean;
  /** How many variants are stored. */
  readonly size: number;
  /** Remove everything, for a test that reuses one store. */
  clear(): void;
}

/** Create the double. */
export function createMemoryMediaStore(): MemoryMediaStore {
  const objects = new Map<string, { body: Uint8Array; contentType: string }>();

  return {
    get size() {
      return objects.size;
    },
    has(attachmentId, variant) {
      return objects.has(mediaObjectKey(attachmentId, variant));
    },
    clear() {
      objects.clear();
    },

    async put(media: MediaStoreWrite) {
      const key = mediaObjectKey(media.attachmentId, media.variant);
      if (objects.has(key)) throw new ObjectKeyTakenError(key);
      objects.set(key, { body: Uint8Array.from(media.body), contentType: media.contentType });
      return { key, etag: `"mem-${objects.size}"` };
    },

    async get(attachmentId, variant): Promise<StoredMedia | null> {
      const stored = objects.get(mediaObjectKey(attachmentId, variant));
      if (stored === undefined) return null;
      return {
        body: Uint8Array.from(stored.body),
        contentType: stored.contentType,
        etag: `"mem-${[...objects.keys()].indexOf(mediaObjectKey(attachmentId, variant)) + 1}"`,
      };
    },

    async delete(attachmentId) {
      let deleted = 0;
      for (const variant of MEDIA_STORED_VARIANTS) {
        if (objects.delete(mediaObjectKey(attachmentId, variant))) deleted += 1;
      }
      return { deleted };
    },

    readPath(attachmentId, variant) {
      return mediaReadPath(attachmentId, variant);
    },
  };
}
