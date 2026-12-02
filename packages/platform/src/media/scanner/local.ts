/**
 * The local scanner substitute (`FEAT-015`, `NFR-030`).
 *
 * The committed stack runs no malware or illegal-imagery service. This substitute recognises the
 * EICAR antivirus test file so a developer can exercise the held path, and answers `clean` for
 * anything else. It is a development aid, not a production scanner: the local environment contract
 * selects it explicitly, and a deployment that selects `none` answers `unavailable` instead.
 *
 * The bytes are inspected in memory and never written, logged or retained.
 *
 * @module media/scanner/local
 */
import type { ContentSafetyScannerPort } from '../../ports/content-safety-scanner.ts';

/** The standard EICAR antivirus test string. */
const EICAR_MARKER = 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE';

/** Create the local substitute. */
export function createLocalContentSafetyScanner(): ContentSafetyScannerPort {
  return {
    async scan(input) {
      const text = Buffer.from(input.body).toString('latin1');
      if (text.includes(EICAR_MARKER)) {
        return { status: 'held', matchClass: 'malware' };
      }
      return { status: 'clean' };
    },
  };
}
