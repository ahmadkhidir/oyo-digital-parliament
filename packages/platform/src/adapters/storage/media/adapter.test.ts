/**
 * The media object store over the S3 client (`FEAT-015`, `C-094`).
 *
 * The adapter and the memory double run the same contract suite. The adapter test uses a scripted
 * client, so no bucket or network is reached.
 */
import { describe, expect, it } from 'vitest';

import { createMediaObjectStore } from './adapter.ts';
import { createMemoryMediaStore } from '../../../testing/memory-media-store.ts';
import {
  describeMediaObjectStoreContract,
  CONTRACT_ATTACHMENT_ID,
} from '../../../testing/contracts.ts';
import {
  ObjectAlreadyExistsError,
  ObjectStoreUnavailableError,
  type ObjectStoreClient,
} from '../../../ports/object-store.ts';

/** A scripted S3-compatible client, write-once and in memory. */
function createScriptedClient(): ObjectStoreClient & { readonly keys: string[] } {
  const objects = new Map<string, { body: Uint8Array; contentType: string }>();
  const keys: string[] = [];

  return {
    keys,
    async put(key, body, contentType) {
      if (objects.has(key)) throw new ObjectAlreadyExistsError();
      keys.push(key);
      objects.set(key, { body: Uint8Array.from(body), contentType });
      return { etag: `"etag-${objects.size}"` };
    },
    async get(key) {
      const stored = objects.get(key);
      if (stored === undefined) return null;
      return {
        body: Uint8Array.from(stored.body),
        contentType: stored.contentType,
        etag: '"etag"',
      };
    },
    async delete(key) {
      return { deleted: objects.delete(key) };
    },
    async presignGet(key) {
      return `https://store.example.test/${key}?signature=test`;
    },
  };
}

describe('media object store adapter', () => {
  it('writes, reads and removes variants under opaque keys', async () => {
    const client = createScriptedClient();
    const store = createMediaObjectStore(client);
    const body = new Uint8Array([1, 2, 3]);

    await store.put({
      attachmentId: CONTRACT_ATTACHMENT_ID,
      variant: 'media',
      body,
      contentType: 'image/jpeg',
    });
    await store.put({
      attachmentId: CONTRACT_ATTACHMENT_ID,
      variant: 'thumbnail',
      body: new Uint8Array([4]),
      contentType: 'image/jpeg',
    });

    expect(client.keys).toEqual([
      `media/${CONTRACT_ATTACHMENT_ID}/media`,
      `media/${CONTRACT_ATTACHMENT_ID}/thumbnail`,
    ]);
    await expect(store.get(CONTRACT_ATTACHMENT_ID, 'media')).resolves.toMatchObject({
      body,
      contentType: 'image/jpeg',
    });
    await expect(store.delete(CONTRACT_ATTACHMENT_ID)).resolves.toEqual({ deleted: 2 });
    await expect(store.get(CONTRACT_ATTACHMENT_ID, 'media')).resolves.toBeNull();
  });

  it('reports an unavailable store rather than inventing an object', async () => {
    const store = createMediaObjectStore({
      async put() {
        throw new ObjectStoreUnavailableError();
      },
      async get() {
        throw new ObjectStoreUnavailableError();
      },
      async delete() {
        throw new ObjectStoreUnavailableError();
      },
      async presignGet() {
        throw new ObjectStoreUnavailableError();
      },
    });

    await expect(store.get(CONTRACT_ATTACHMENT_ID, 'media')).rejects.toBeInstanceOf(
      ObjectStoreUnavailableError,
    );
  });
});

describeMediaObjectStoreContract('media object store adapter', () =>
  createMediaObjectStore(createScriptedClient()),
);

describeMediaObjectStoreContract('memory media store', () => createMemoryMediaStore());
