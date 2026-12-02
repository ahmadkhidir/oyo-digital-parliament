/**
 * The HTTP content safety scanner (`FEAT-015`, `NFR-030`, `C-094`, `C-096`).
 *
 * The specification names no scanner vendor, so this adapter speaks one documented JSON shape: the
 * media bytes are posted to the configured endpoint with a bearer credential and a checksum header,
 * and the answer is `{ "status": "clean" }` or
 * `{ "status": "held", "matchClass": "malware" | "illegal_imagery" }`.
 *
 * Every failure is `unavailable`: a timeout, a transport error, a refusal, a malformed body or an
 * unrecognised class. The adapter never converts an unfinished scan into `clean`, and it never puts
 * the media, a file name or the credential into an error or a log.
 *
 * @module media/scanner/http
 */
import { HttpTimeoutError, type HttpClient } from '../../ports/http.ts';
import {
  SCAN_MATCH_CLASSES,
  type ContentSafetyScannerPort,
  type ContentSafetyVerdict,
  type ScanMatchClass,
} from '../../ports/content-safety-scanner.ts';

/** What the HTTP scanner needs from configuration. */
export interface HttpContentSafetyScannerConfig {
  readonly endpoint: string;
  readonly apiKey: string;
  readonly http: HttpClient;
  readonly timeoutMs: number;
}

/** Read a verdict without trusting the provider's shape. */
function verdictOf(body: Uint8Array): ContentSafetyVerdict | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;

  const status = (parsed as { status?: unknown }).status;
  if (status === 'clean') return { status: 'clean' };

  if (status === 'held') {
    const matchClass = (parsed as { matchClass?: unknown }).matchClass;
    if (
      typeof matchClass === 'string' &&
      SCAN_MATCH_CLASSES.includes(matchClass as ScanMatchClass)
    ) {
      return { status: 'held', matchClass: matchClass as ScanMatchClass };
    }
    // A hold with no class is still a hold the operator must resolve, but the adapter cannot state
    // the class the event needs; it is safer to report the scan as unavailable than to invent one.
    return null;
  }

  return null;
}

/**
 * Create the HTTP scanner.
 *
 * @param config - The endpoint, credential, transport and bounded timeout.
 */
export function createHttpContentSafetyScanner(
  config: HttpContentSafetyScannerConfig,
): ContentSafetyScannerPort {
  return {
    async scan(input) {
      let response;
      try {
        response = await config.http.send({
          method: 'POST',
          url: config.endpoint,
          headers: {
            'content-type': input.contentType,
            accept: 'application/json',
            authorization: `Bearer ${config.apiKey}`,
            'x-content-sha256': input.checksum,
          },
          body: input.body,
          timeoutMs: config.timeoutMs,
        });
      } catch (error) {
        return {
          status: 'unavailable',
          cause: error instanceof HttpTimeoutError ? 'SCANNER_TIMEOUT' : 'SCANNER_FAILED',
        };
      }

      if (response.status < 200 || response.status >= 300) {
        return { status: 'unavailable', cause: 'SCANNER_REFUSED' };
      }

      const verdict = verdictOf(response.body);
      return verdict ?? { status: 'unavailable', cause: 'SCANNER_REFUSED' };
    },
  };
}
