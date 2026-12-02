/**
 * The opaque upload checksum (`C-094`).
 *
 * A retried transfer is recognised by the checksum of the bytes received, so the same capture is
 * stored once. The checksum names no person and carries no file name.
 *
 * @module media/checksum
 */
import { createHash } from 'node:crypto';

/**
 * Compute the SHA-256 of one upload.
 *
 * @param body - The received bytes.
 * @returns Lower-case hexadecimal, which is safe to store and compare.
 */
export function mediaChecksum(body: Uint8Array): string {
  return createHash('sha256').update(body).digest('hex');
}
