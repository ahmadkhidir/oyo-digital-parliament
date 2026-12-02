/**
 * The unconfigured scanner (`FEAT-015`, `NFR-030`, `C-094`).
 *
 * A deployment without a content safety scanner does not pretend to scan: every answer is
 * `unavailable`, so nothing publishes unscanned. This is the safe failure the specification requires,
 * not a degraded success.
 *
 * @module media/scanner/none
 */
import type { ContentSafetyScannerPort } from '../../ports/content-safety-scanner.ts';

/** The scanner used when no scanner is configured. */
export function createUnconfiguredContentSafetyScanner(): ContentSafetyScannerPort {
  return {
    async scan() {
      return { status: 'unavailable', cause: 'SCANNER_NOT_CONFIGURED' };
    },
  };
}
