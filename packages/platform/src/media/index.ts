/**
 * The media processing and safety components (`FEAT-015`, `NFR-030`, `NFR-047`, `C-094`, `C-096`).
 *
 * The composition root builds one processor and one scanner from the validated configuration. These
 * exports stay internal to the package; the application and the worker receive the built ports from
 * `src/index.ts` and never reach a decoder, a transcoder or a scanner client directly.
 *
 * @module media
 */
export { createMediaProcessor, type MediaProcessorOptions } from './processor.ts';
export { createSharpImageProcessor, type ImageProcessor } from './image/sharp.ts';
export { createFfmpegVideoProcessor, type VideoProcessor } from './video/ffmpeg.ts';
export { createContentSafetyScanner } from './scanner/index.ts';
export { createHttpContentSafetyScanner } from './scanner/http.ts';
export { createLocalContentSafetyScanner } from './scanner/local.ts';
export { createUnconfiguredContentSafetyScanner } from './scanner/none.ts';
export { sniffMedia, type SniffedMedia } from './sniff.ts';
export { mediaChecksum } from './checksum.ts';
export { ProcessingTimeoutError, withProcessingTimeout } from './timeout.ts';
