/**
 * The staging key for one received upload (`C-094`, `C-096`).
 *
 * The media store writes each processed variant exactly once at `media/<att>/<variant>`. The
 * received original is staged elsewhere, so the worker can write the processed `media` variant
 * without first deleting the object it still needs for a retry. The key carries the opaque `att_`
 * identifier only, and no file name or person.
 *
 * @module media/staging
 */

/** The staged original's key. It never collides with the processed variant keys. */
export function stagingKeyFor(attachmentId: string): string {
  return `media-staging/${attachmentId}/original`;
}
