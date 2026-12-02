/**
 * The `moderation_routing` payload reader (`C-081`, `NFR-045`).
 *
 * The only field the contract accepts is the comment text; a missing, blank or over-length comment is
 * refused before dispatch rather than sent.
 */
import { describe, expect, it } from 'vitest';

import { MODERATION_COMMENT_BODY_MAX_LENGTH, readModerationRoutingPayload } from './payload.ts';

describe('readModerationRoutingPayload', () => {
  it('reads the comment verbatim and nothing else', () => {
    const body =
      'The tender was never advertised in this ward, so how did the contractor get chosen?';
    expect(readModerationRoutingPayload({ commentBody: body })).toEqual({
      ok: true,
      value: { commentBody: body },
    });

    // Surrounding whitespace is the member's text, not the boundary's to trim.
    expect(readModerationRoutingPayload({ commentBody: `  ${body}  ` })).toEqual({
      ok: true,
      value: { commentBody: `  ${body}  ` },
    });
  });

  it('refuses a missing or blank comment as REQUIRED', () => {
    for (const commentBody of [undefined, '', '   ']) {
      const read = readModerationRoutingPayload(commentBody === undefined ? {} : { commentBody });
      expect(read).toEqual({ ok: false, fields: { commentBody: 'REQUIRED' } });
    }
  });

  it('refuses a non-string and an over-length comment', () => {
    expect(readModerationRoutingPayload({ commentBody: 42 })).toEqual({
      ok: false,
      fields: { commentBody: 'REQUIRED' },
    });

    const over = 'a'.repeat(MODERATION_COMMENT_BODY_MAX_LENGTH + 1);
    expect(readModerationRoutingPayload({ commentBody: over })).toEqual({
      ok: false,
      fields: { commentBody: 'TOO_LONG' },
    });

    const atLimit = 'a'.repeat(MODERATION_COMMENT_BODY_MAX_LENGTH);
    expect(readModerationRoutingPayload({ commentBody: atLimit }).ok).toBe(true);
  });
});
