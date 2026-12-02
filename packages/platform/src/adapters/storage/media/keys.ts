/**
 * The media object-key scheme (`FEAT-015`, `C-094`).
 *
 * A variant is written under `media/<attachmentId>/<variant>`. The key carries the opaque `att_`
 * identifier and one of four fixed variant names, and nothing else: no file name, no author, no
 * member identifier and no ward description. The identifier is validated before it is used, so a
 * caller cannot smuggle a path segment into the key.
 *
 * @module adapters/storage/media/keys
 */
import { isIdentifier } from '../../../ids/ids.ts';
import {
  MEDIA_READ_VARIANTS,
  MEDIA_STORED_VARIANTS,
  type MediaReadVariant,
  type MediaStoredVariant,
} from '../../../ports/object-store.ts';

/** Whether a value is an Attachment identifier (`C-001`). */
function isAttachmentId(value: string): boolean {
  return isIdentifier(value) && value.startsWith('att_');
}

/**
 * The key for one stored media variant.
 *
 * @param attachmentId - The opaque `att_` identifier.
 * @param variant - The variant name.
 * @throws when the identifier is not an attachment identifier or the variant is unknown.
 */
export function mediaObjectKey(attachmentId: string, variant: MediaStoredVariant): string {
  if (!isAttachmentId(attachmentId)) {
    throw new Error('attachmentId is not an attachment identifier');
  }
  if (!MEDIA_STORED_VARIANTS.includes(variant)) {
    throw new Error('variant is not one of the stored media variants');
  }
  return `media/${attachmentId}/${variant}`;
}

/** The same-origin attachment route `C-094` declares. */
const MEDIA_READ_PATH = '/api/attachments';

/**
 * The same-origin path for one readable variant.
 *
 * The path carries the opaque attachment identifier and the variant, never a storage key, a file
 * name or a signed object-store address. The route authorises each read against the parent
 * submission's visibility (`C-094`).
 *
 * @param attachmentId - The opaque `att_` identifier.
 * @param variant - `media`, `thumbnail` or `poster`.
 */
export function mediaReadPath(attachmentId: string, variant: MediaReadVariant): string {
  if (!isAttachmentId(attachmentId)) {
    throw new Error('attachmentId is not an attachment identifier');
  }
  if (!MEDIA_READ_VARIANTS.includes(variant)) {
    throw new Error('variant is not a readable media variant');
  }
  const query = variant === 'media' ? '' : `?variant=${variant}`;
  return `${MEDIA_READ_PATH}/${encodeURIComponent(attachmentId)}${query}`;
}
