/**
 * The `moderation_routing` payload (`C-081`, `FEAT-011`, `NFR-045`).
 *
 * One field: the posted comment's text. The author's name, display name, telephone number and member
 * identifier are not part of the contract and never reach this reader — the de-identification
 * boundary assembles the payload from its allow-list, so a field added upstream cannot leak here.
 *
 * The length limit is the one `schema.md` gives `Comment.body`, so the discussion boundary and the
 * capability refuse the same comment at the same length.
 *
 * @module capabilities/moderation_routing/payload
 */
import type { AllowedValue } from '../../deidentification/deidentify.ts';
import type { PayloadRead } from '../definition.ts';

/** `schema.md` `Comment.body` `maxLength`. */
export const MODERATION_COMMENT_BODY_MAX_LENGTH = 2000;

/** The de-identified `C-081` payload. */
export interface ModerationRoutingPayload {
  /** The comment text, retained verbatim: it is the member's words, not the model's input to edit. */
  readonly commentBody: string;
}

/**
 * Reads the payload the boundary assembled.
 *
 * @param payload - The allow-listed, scalar payload.
 * @returns The validated payload, or the field map `C-001` defines. `C-081` names a missing or empty
 *   `commentBody` as `VALIDATION_FAILED`, which this reader produces through `PAYLOAD_INVALID`.
 */
export function readModerationRoutingPayload(
  payload: Readonly<Record<string, AllowedValue>>,
): PayloadRead<ModerationRoutingPayload> {
  const fields: Record<string, string> = {};
  const body = payload.commentBody;

  let commentBody = '';
  if (typeof body !== 'string' || body.trim() === '') {
    fields.commentBody = 'REQUIRED';
  } else if (body.length > MODERATION_COMMENT_BODY_MAX_LENGTH) {
    fields.commentBody = 'TOO_LONG';
  } else {
    commentBody = body;
  }

  if (Object.keys(fields).length > 0) return { ok: false, fields };

  return { ok: true, value: { commentBody } };
}
