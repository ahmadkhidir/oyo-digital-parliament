/**
 * The object-store seam (`C-036`, `C-088`).
 *
 * Narrower than the domain's storage port: it knows an object key, a body, an entity tag and a
 * signed URL, and nothing about what an artefact means. A second S3-compatible provider implements
 * this interface and nothing above it changes.
 *
 * @module ports/object-store
 */
/** One object as the store returned it. */
export interface StoredObjectResponse {
  readonly body: Uint8Array;
  readonly contentType: string;
  readonly etag: string | null;
}

/** The provider-level object operations. */
export interface ObjectStoreClient {
  /**
   * Write an object only if the key is free.
   *
   * @returns The entity tag, when the provider reports one.
   * @throws ObjectAlreadyExistsError when the key is taken, and ObjectStoreUnavailableError on a
   *   transport or provider failure. Nothing is overwritten.
   */
  put(
    key: string,
    body: Uint8Array,
    contentType: string,
  ): Promise<{ readonly etag: string | null }>;

  /** @returns The object, or `null` when the key does not exist. */
  get(key: string): Promise<StoredObjectResponse | null>;

  /** @returns Whether a key existed and was removed. */
  delete(key: string): Promise<{ readonly deleted: boolean }>;

  /** Mint a presigned GET URL for one key. */
  presignGet(key: string, ttlSeconds: number): Promise<string>;
}

/** A write refused because a published artefact already occupies the key. */
export class ObjectAlreadyExistsError extends Error {
  constructor() {
    super('an object already exists at this key');
    this.name = 'ObjectAlreadyExistsError';
  }
}

/** The store could not be reached, or refused the request for a non-conflict reason. */
export class ObjectStoreUnavailableError extends Error {
  constructor() {
    super('the object store is unavailable');
    this.name = 'ObjectStoreUnavailableError';
  }
}

/** A read of an object that does not exist. */
export class ObjectNotFoundError extends Error {
  constructor() {
    super('the object does not exist');
    this.name = 'ObjectNotFoundError';
  }
}

/**
 * The variants a media read may ask for (`C-094`).
 *
 * `media` is the processed image or video, `thumbnail` the reduced image or poster, and `poster` a
 * video's poster frame alone. The caption track has a reserved storage slot but is not a public read
 * variant; it is served with the player rather than through the attachment route.
 */
export const MEDIA_READ_VARIANTS = ['media', 'thumbnail', 'poster'] as const;

/** One media variant a caller may read. */
export type MediaReadVariant = (typeof MEDIA_READ_VARIANTS)[number];

/** Every variant written beside one attachment, including the reserved caption track. */
export const MEDIA_STORED_VARIANTS = ['media', 'thumbnail', 'poster', 'captions'] as const;

/** One stored variant. */
export type MediaStoredVariant = (typeof MEDIA_STORED_VARIANTS)[number];

/** One processed media variant to write. */
export interface MediaStoreWrite {
  /** The opaque `att_` identifier. Never a file name, an author or a ward (`C-094`). */
  readonly attachmentId: string;
  readonly variant: MediaStoredVariant;
  readonly body: Uint8Array;
  readonly contentType: string;
}

/** A stored media variant, read back in full. It carries no storage address. */
export interface StoredMedia {
  readonly body: Uint8Array;
  readonly contentType: string;
  /** The provider's entity tag, when it reported one. */
  readonly etag: string | null;
}

/**
 * The media object store (`C-094`, `C-096`).
 *
 * It writes the processed variants under a key built from the attachment identifier and the variant
 * only, and removes every variant with the attachment so an abandoned upload leaves nothing behind.
 * A read reaches the caller through the application, never through a public storage address: the
 * same-origin path names the attachment and the variant, and the route authorises each read against
 * the parent submission's visibility.
 */
export interface MediaObjectStore {
  /**
   * Write one processed variant.
   *
   * @throws ObjectKeyTakenError when the variant already exists; a retried upload with the same bytes
   *   is a replay and stores nothing twice.
   */
  put(media: MediaStoreWrite): Promise<{ readonly key: string; readonly etag: string | null }>;

  /**
   * Read one processed variant.
   *
   * @returns The variant, or `null` when it is absent. A media read never invents an empty body.
   */
  get(attachmentId: string, variant: MediaReadVariant): Promise<StoredMedia | null>;

  /**
   * Remove every variant of one attachment.
   *
   * @returns How many variants existed and were removed.
   */
  delete(attachmentId: string): Promise<{ readonly deleted: number }>;

  /**
   * The same-origin path a reader asks for.
   *
   * The path carries the opaque attachment identifier and the variant, never a storage key, a file
   * name or a signed object-store address (`C-094`).
   */
  readPath(attachmentId: string, variant: MediaReadVariant): string;
}
