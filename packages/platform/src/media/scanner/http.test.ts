/**
 * The HTTP scanner's mapping (`FEAT-015`, `NFR-030`, `C-094`).
 *
 * Every failure is asserted to be `unavailable`, never `clean`, and the request is asserted to carry
 * the bearer credential and checksum with no file name.
 */
import { describe, expect, it } from 'vitest';

import { createHttpContentSafetyScanner } from './http.ts';
import { createFakeContentSafetyScanner } from '../../testing/fake-content-safety-scanner.ts';
import { describeContentSafetyScannerContract } from '../../testing/contracts.ts';
import { HttpTimeoutError, type HttpClient, type HttpRequest } from '../../ports/http.ts';
import type { ContentSafetyScanInput } from '../../ports/content-safety-scanner.ts';

const CLEAN_INPUT: ContentSafetyScanInput = {
  body: new Uint8Array([1, 2, 3]),
  contentType: 'image/jpeg',
  checksum: 'clean-checksum',
};
const HELD_INPUT: ContentSafetyScanInput = {
  body: new Uint8Array([4, 5, 6]),
  contentType: 'video/mp4',
  checksum: 'held-checksum',
};
const FAILING_INPUT: ContentSafetyScanInput = {
  body: new Uint8Array([7, 8, 9]),
  contentType: 'image/png',
  checksum: 'failing-checksum',
};

/** A transport that answers by checksum, for the adapter and contract tests. */
function scriptedTransport(
  handler: (request: HttpRequest) => Promise<{ status: number; body: string }>,
): HttpClient {
  return {
    async send(request) {
      const response = await handler(request);
      return {
        status: response.status,
        headers: { 'content-type': 'application/json' },
        body: new TextEncoder().encode(response.body),
      };
    },
  };
}

/** The transport the contract suite drives. */
function contractTransport(): HttpClient {
  return scriptedTransport(async (request) => {
    const checksum = request.headers?.['x-content-sha256'];
    if (checksum === 'clean-checksum') return { status: 200, body: '{"status":"clean"}' };
    if (checksum === 'held-checksum') {
      return { status: 200, body: '{"status":"held","matchClass":"known_illegal_imagery"}' };
    }
    return { status: 503, body: '{}' };
  });
}

const contractScanner = createHttpContentSafetyScanner({
  endpoint: 'https://scanner.example.test/scan',
  apiKey: 'test-key',
  http: contractTransport(),
  timeoutMs: 5000,
});

describe('HTTP content safety scanner', () => {
  it('posts the bytes with a bearer credential and the checksum, never a file name', async () => {
    let seen: HttpRequest | undefined;
    const transport = scriptedTransport(async (request) => {
      seen = request;
      return { status: 200, body: '{"status":"clean"}' };
    });
    const adapter = createHttpContentSafetyScanner({
      endpoint: 'https://scanner.example.test/scan',
      apiKey: 'test-key',
      http: transport,
      timeoutMs: 5000,
    });

    await adapter.scan({ ...CLEAN_INPUT, body: new Uint8Array([42]) });
    expect(seen?.method).toBe('POST');
    expect(seen?.headers?.['authorization']).toBe('Bearer test-key');
    expect(seen?.headers?.['x-content-sha256']).toBe('clean-checksum');
    expect(seen?.headers?.['content-type']).toBe('image/jpeg');
    expect(seen?.url).not.toContain('clean-checksum');
  });

  it('answers unavailable on a timeout, a refusal or a malformed body', async () => {
    const cases: HttpClient[] = [
      { send: async () => Promise.reject(new HttpTimeoutError()) },
      scriptedTransport(async () => ({ status: 401, body: '{}' })),
      scriptedTransport(async () => ({ status: 200, body: 'not json' })),
      scriptedTransport(async () => ({ status: 200, body: '{"status":"held"}' })),
      // C-096 names the class `known_illegal_imagery`; the short spelling is not a declared class.
      scriptedTransport(async () => ({
        status: 200,
        body: '{"status":"held","matchClass":"illegal_imagery"}',
      })),
      scriptedTransport(async () => ({ status: 200, body: '{"status":"maybe"}' })),
    ];

    for (const http of cases) {
      const adapter = createHttpContentSafetyScanner({
        endpoint: 'https://scanner.example.test/scan',
        apiKey: 'test-key',
        http,
        timeoutMs: 5000,
      });
      const verdict = await adapter.scan(FAILING_INPUT);
      expect(verdict.status).toBe('unavailable');
    }
  });

  it('maps a scanner that cannot be reached to unavailable, never clean', async () => {
    const adapter = createHttpContentSafetyScanner({
      endpoint: 'https://scanner.example.test/scan',
      apiKey: 'test-key',
      http: { send: async () => Promise.reject(new Error('offline')) },
      timeoutMs: 5000,
    });
    await expect(adapter.scan(CLEAN_INPUT)).resolves.toEqual({
      status: 'unavailable',
      cause: 'SCANNER_FAILED',
    });
  });
});

describeContentSafetyScannerContract('HTTP scanner', () => ({
  scanner: contractScanner,
  clean: CLEAN_INPUT,
  held: HELD_INPUT,
  unavailable: FAILING_INPUT,
}));

describeContentSafetyScannerContract('fake scanner', () => {
  const scanner = createFakeContentSafetyScanner({
    'clean-checksum': { status: 'clean' },
    'held-checksum': { status: 'held', matchClass: 'malware' },
  });
  return {
    scanner,
    clean: CLEAN_INPUT,
    held: HELD_INPUT,
    unavailable: FAILING_INPUT,
  };
});
