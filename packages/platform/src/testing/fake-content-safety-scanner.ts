/**
 * The deterministic content safety scanner double (`FEAT-015`, `NFR-030`).
 *
 * A test scripts one verdict per checksum. An unscripted checksum answers `unavailable`, never
 * `clean`, so a test cannot accidentally publish unscanned media through a forgotten fixture. The
 * double implements the same port as the local and HTTP adapters.
 *
 * @module testing/fake-content-safety-scanner
 */
import type {
  ContentSafetyScannerPort,
  ContentSafetyScanInput,
  ContentSafetyVerdict,
} from '../ports/content-safety-scanner.ts';

/** The scripted scanner, with its calls and verdict table exposed for assertions. */
export interface FakeContentSafetyScanner extends ContentSafetyScannerPort {
  /** Give one checksum a verdict. */
  setVerdict(checksum: string, verdict: ContentSafetyVerdict): void;
  /** Every input passed to {@link ContentSafetyScannerPort.scan}, in order. */
  readonly calls: readonly ContentSafetyScanInput[];
}

/**
 * Create the fake.
 *
 * @param verdicts - The initial script, keyed by checksum.
 */
export function createFakeContentSafetyScanner(
  verdicts: Readonly<Record<string, ContentSafetyVerdict>> = {},
): FakeContentSafetyScanner {
  const table = new Map(Object.entries(verdicts));
  const calls: ContentSafetyScanInput[] = [];

  return {
    calls,
    setVerdict(checksum, verdict) {
      table.set(checksum, verdict);
    },
    async scan(input) {
      calls.push(input);
      return (
        table.get(input.checksum) ?? { status: 'unavailable', cause: 'SCANNER_NOT_CONFIGURED' }
      );
    },
  };
}
