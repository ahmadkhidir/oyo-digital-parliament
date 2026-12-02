/**
 * The unconfigured scanner (`FEAT-015`, `NFR-030`).
 *
 * A missing scanner is `unavailable`, never `clean`: nothing may publish unscanned because a
 * deployment forgot to configure the gate.
 */
import { describe, expect, it } from 'vitest';

import { createUnconfiguredContentSafetyScanner } from './none.ts';

describe('unconfigured content safety scanner', () => {
  it('answers unavailable rather than clean', async () => {
    const verdict = await createUnconfiguredContentSafetyScanner().scan({
      body: new Uint8Array([1]),
      contentType: 'image/jpeg',
      checksum: 'checksum',
    });
    expect(verdict).toEqual({ status: 'unavailable', cause: 'SCANNER_NOT_CONFIGURED' });
  });
});
