/**
 * Select the content safety scanner from configuration (`FEAT-015`, `NFR-030`, `C-094`).
 *
 * `none` answers `unavailable`; `local` is the development substitute that recognises the EICAR test
 * file only; `http` is the external scanner. A provider named but missing its endpoint or credential
 * cannot reach here: the configuration loader refuses that environment at boot.
 *
 * @module media/scanner
 */
import type { MediaScannerConfig } from '../../config/load.ts';
import type { HttpClient } from '../../ports/http.ts';
import type { ContentSafetyScannerPort } from '../../ports/content-safety-scanner.ts';
import { createHttpContentSafetyScanner } from './http.ts';
import { createLocalContentSafetyScanner } from './local.ts';
import { createUnconfiguredContentSafetyScanner } from './none.ts';

export type { HttpContentSafetyScannerConfig } from './http.ts';

/**
 * Build the configured scanner.
 *
 * @param config - The validated scanner settings.
 * @param http - The HTTP transport the `http` provider uses.
 */
export function createContentSafetyScanner(
  config: MediaScannerConfig,
  http: HttpClient,
): ContentSafetyScannerPort {
  if (config.provider === 'none') return createUnconfiguredContentSafetyScanner();
  if (config.provider === 'local') return createLocalContentSafetyScanner();

  const { endpoint, apiKey } = config;
  if (endpoint === null || apiKey === null) {
    // The schema makes both required when the provider is `http`; reaching here is a loader defect.
    throw new Error(
      'the content safety scanner is selected but its endpoint or credential is missing',
    );
  }
  return createHttpContentSafetyScanner({
    endpoint,
    apiKey,
    http,
    timeoutMs: config.timeoutMs,
  });
}
