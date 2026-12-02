/**
 * Scanner selection from configuration (`FEAT-015`, `NFR-030`).
 *
 * `none` is unavailable; `local` is the development substitute; `http` is the external adapter. A
 * selected provider without its endpoint or credential cannot be built, matching the boot-time
 * validation that refuses that environment.
 */
import { describe, expect, it } from 'vitest';

import { createContentSafetyScanner } from './index.ts';
import type { HttpClient } from '../../ports/http.ts';

const HTTP: HttpClient = {
  async send() {
    return { status: 200, headers: {}, body: new TextEncoder().encode('{"status":"clean"}') };
  },
};

const INPUT = {
  body: new Uint8Array([1, 2, 3]),
  contentType: 'image/jpeg',
  checksum: 'checksum',
} as const;

describe('content safety scanner selection', () => {
  it('answers unavailable when the provider is none', async () => {
    const scanner = createContentSafetyScanner(
      { provider: 'none', endpoint: null, apiKey: null, timeoutMs: 1000 },
      HTTP,
    );
    await expect(scanner.scan(INPUT)).resolves.toEqual({
      status: 'unavailable',
      cause: 'SCANNER_NOT_CONFIGURED',
    });
  });

  it('uses the local substitute when selected', async () => {
    const scanner = createContentSafetyScanner(
      { provider: 'local', endpoint: null, apiKey: null, timeoutMs: 1000 },
      HTTP,
    );
    await expect(scanner.scan(INPUT)).resolves.toEqual({ status: 'clean' });
  });

  it('uses the HTTP adapter when selected and configured', async () => {
    const scanner = createContentSafetyScanner(
      {
        provider: 'http',
        endpoint: 'https://scanner.example.test/scan',
        apiKey: 'test-key',
        timeoutMs: 1000,
      },
      HTTP,
    );
    await expect(scanner.scan(INPUT)).resolves.toEqual({ status: 'clean' });
  });

  it('refuses to build an HTTP scanner without its endpoint or credential', () => {
    expect(() =>
      createContentSafetyScanner(
        { provider: 'http', endpoint: null, apiKey: 'test-key', timeoutMs: 1000 },
        HTTP,
      ),
    ).toThrow();
    expect(() =>
      createContentSafetyScanner(
        {
          provider: 'http',
          endpoint: 'https://scanner.example.test/scan',
          apiKey: null,
          timeoutMs: 1000,
        },
        HTTP,
      ),
    ).toThrow();
  });
});
