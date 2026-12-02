/**
 * The content safety scanner (`FEAT-015`, `NFR-030`, `C-094`, `C-096`).
 *
 * Every uploaded image and video is matched for malware and known illegal imagery before its
 * submission may publish. A match is a hold on the whole submission, never a refusal of the upload; a
 * scan that cannot complete is `unavailable`, and nothing may treat an unfinished scan as clean.
 *
 * The scanner receives the media bytes and an opaque checksum. It never receives a file name, an
 * author, a ward or a storage address, and no adapter logs the body.
 *
 * @module ports/content-safety-scanner
 */

/**
 * The two classes a scan matches (`FEAT-015`, `EVT-050`, `C-096`).
 *
 * The spelling is the contract's, so the value can travel to EVT-050's `match_class` without a
 * second vocabulary.
 */
export const SCAN_MATCH_CLASSES = ['malware', 'known_illegal_imagery'] as const;

/** One scan match class. */
export type ScanMatchClass = (typeof SCAN_MATCH_CLASSES)[number];

/** Why a scan did not answer. A scanner that is absent or broken is unavailable, never clean. */
export type ScanUnavailableCause =
  'SCANNER_NOT_CONFIGURED' | 'SCANNER_TIMEOUT' | 'SCANNER_FAILED' | 'SCANNER_REFUSED';

/** One media item submitted for matching. */
export interface ContentSafetyScanInput {
  readonly body: Uint8Array;
  readonly contentType: string;
  /** SHA-256 of the bytes, so a result can be tied to this upload without a file name. */
  readonly checksum: string;
}

/**
 * The scanner's answer.
 *
 * `held` holds the whole submission at publication (`NFR-030`). `unavailable` is a job-stage outcome,
 * not a stored scan state: `Attachment.scanState` is exactly `pending`, `clean` or `held` (`C-096`),
 * so the worker records `processingState:"failed"` with `failureCode:"SCAN_UNAVAILABLE"` and leaves
 * the entity's `scanState` at `pending`. The caller never reads `unavailable` as clean.
 */
export type ContentSafetyVerdict =
  | { readonly status: 'clean' }
  | { readonly status: 'held'; readonly matchClass: ScanMatchClass }
  | { readonly status: 'unavailable'; readonly cause: ScanUnavailableCause };

/** The external content safety scanner behind its seam. */
export interface ContentSafetyScannerPort {
  /**
   * Match one media item.
   *
   * @param input - The media bytes, its processed type and an opaque checksum.
   * @returns `clean`, `held` with the match class, or `unavailable` with a stable cause. A failed
   *   call never answers `clean`.
   */
  scan(input: ContentSafetyScanInput): Promise<ContentSafetyVerdict>;
}
