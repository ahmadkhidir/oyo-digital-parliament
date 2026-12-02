/**
 * The local scanner substitute (`FEAT-015`, `NFR-030`).
 *
 * It is a development aid: it recognises the EICAR test string and nothing else. A deployment that
 * selects `none` must answer unavailable instead, which `none.test.ts` proves.
 */
import { describe, expect, it } from 'vitest';

import { createLocalContentSafetyScanner } from './local.ts';

const INPUT = {
  contentType: 'image/jpeg',
  checksum: 'checksum',
} as const;

describe('local content safety scanner', () => {
  it('holds the EICAR antivirus test file as malware', async () => {
    const body = new TextEncoder().encode(
      'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*',
    );
    await expect(createLocalContentSafetyScanner().scan({ ...INPUT, body })).resolves.toEqual({
      status: 'held',
      matchClass: 'malware',
    });
  });

  it('answers clean for an ordinary file', async () => {
    const body = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    await expect(createLocalContentSafetyScanner().scan({ ...INPUT, body })).resolves.toEqual({
      status: 'clean',
    });
  });
});
