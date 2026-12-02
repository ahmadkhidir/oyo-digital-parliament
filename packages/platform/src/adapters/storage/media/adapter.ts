/**
 * The media object store over the S3-compatible client (`FEAT-015`, `C-094`).
 *
 * The store writes the processed variants of one attachment under opaque keys, reads one variant by
 * its attachment identifier, and removes every variant with the attachment so an abandoned upload or
 * a draft discard leaves nothing behind. Reads reach the caller through the same-origin attachment
 * route, never through a storage address: {@link MediaObjectStore.readPath} names the attachment and
 * the variant only.
 *
 * @module adapters/storage/media/adapter
 */
import {
  MEDIA_READ_VARIANTS,
  MEDIA_STORED_VARIANTS,
  ObjectAlreadyExistsError,
  type MediaObjectStore,
  type MediaReadVariant,
  type MediaStoreWrite,
  type ObjectStoreClient,
  type StoredMedia,
} from '../../../ports/object-store.ts';
import { ObjectKeyTakenError } from '../s3/adapter.ts';
import { mediaObjectKey, mediaReadPath } from './keys.ts';

/** Validate one read variant. */
function isReadVariant(value: string): value is MediaReadVariant {
  return MEDIA_READ_VARIANTS.includes(value as MediaReadVariant);
}

/**
 * Create the media store.
 *
 * @param client - The S3-compatible client, shared with the artefact store.
 */
export function createMediaObjectStore(client: ObjectStoreClient): MediaObjectStore {
  return {
    async put(media: MediaStoreWrite) {
      const key = mediaObjectKey(media.attachmentId, media.variant);
      try {
        const { etag } = await client.put(key, media.body, media.contentType);
        return { key, etag };
      } catch (error) {
        if (error instanceof ObjectAlreadyExistsError) throw new ObjectKeyTakenError(key);
        throw error;
      }
    },

    async get(attachmentId, variant): Promise<StoredMedia | null> {
      if (!isReadVariant(variant)) {
        throw new Error('variant is not a readable media variant');
      }
      const stored = await client.get(mediaObjectKey(attachmentId, variant));
      if (stored === null) return null;
      return {
        body: stored.body,
        contentType: stored.contentType,
        etag: stored.etag,
      };
    },

    async delete(attachmentId) {
      let deleted = 0;
      for (const variant of MEDIA_STORED_VARIANTS) {
        const result = await client.delete(mediaObjectKey(attachmentId, variant));
        if (result.deleted) deleted += 1;
      }
      return { deleted };
    },

    readPath(attachmentId, variant) {
      if (!isReadVariant(variant)) {
        throw new Error('variant is not a readable media variant');
      }
      return mediaReadPath(attachmentId, variant);
    },
  };
}
