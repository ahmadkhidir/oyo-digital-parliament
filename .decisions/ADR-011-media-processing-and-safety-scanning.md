# ADR-011: Media processing and safety scanning

- Status: Accepted
- Date: 2026-12-02

## Context

`FEAT-015` lets a submission carry up to five images and one short video. An accepted image is
reduced to a 2048-pixel longest edge and re-encoded so location, device and capture metadata are
removed; the original is not kept (`NFR-047`). A video is MP4 with H.264 video and AAC audio, at most
30 seconds and 25 MB, transcoded to 1280 pixels wide with a poster frame. Every upload is scanned for
malware and known illegal imagery before its submission may publish; a match holds the whole
submission, and a scan that cannot finish never counts as clean (`NFR-030`).

The Media Service needs two boundaries: a processor that turns received bytes into publishable
variants, and a scanner that is the only pre-publication gate. The external scanner vendor is not
named by the specification, and the committed local stack runs no scanner service.

## Decision

**Image processing uses sharp.** It decodes JPEG, PNG and WebP, applies EXIF orientation, reduces the
longest edge to 2048 pixels, and re-encodes without metadata. Sharp's default output omits EXIF, GPS,
XMP, IPTC, device and capture tags unless `withMetadata()` is asked for; the adapter never asks, and
a test asserts the tags are absent from the stored bytes as well as from the metadata object. The
thumbnail is reduced to a 480-pixel longest edge. The received bytes are hashed with SHA-256 for
idempotent retries, then discarded: no original is written, cached or retained.

**Video processing uses the pinned `ffmpeg-static` and `ffprobe-static` binaries.** ffprobe confirms
the MP4 container and the H.264/AAC codecs and reads the duration; ffmpeg transcodes to 1280 pixels
wide, strips container metadata, and extracts a JPEG poster frame. The bytes travel through stdin and
stdout, so no temporary file or file name is created. The output is a fragmented MP4, which is a
valid `video/mp4` for the player and can be produced without a seekable file. The binaries are pinned
in the pnpm catalogue and fetched by the package's own install script; the workspace allows that one
build script and no other.

**The safety scanner is an external HTTP boundary with a local substitute.** The adapter posts the
media bytes to the configured endpoint with a bearer credential and a SHA-256 checksum header, and
reads `{ "status": "clean" }` or
`{ "status": "held", "matchClass": "malware" | "known_illegal_imagery" }` - the contract's exact
spellings, so EVT-050 receives `match_class` without a second vocabulary. Every other outcome - no
configuration, timeout, transport error, refusal, malformed body or unknown class - is
`unavailable`, never `clean`. `unavailable` is a job-stage outcome, not a stored scan state:
`Attachment.scanState` remains exactly `pending`, `clean` or `held`, so the worker records
`processingState:"failed"` with `failureCode:"SCAN_UNAVAILABLE"` and leaves the entity's `scanState`
at `pending` (`C-096`). The value is a gate on publication, not a moderation decision: a match holds
the whole submission (`NFR-030`), and a person decides the outcome afterwards.

`MEDIA_SCANNER_PROVIDER=local` selects a development substitute that recognises the EICAR antivirus
test string only. It exists so the committed stack can exercise the held path without a scanner
account. It is not a security control and must not be selected in staging or production; a deployment
that leaves the provider at `none` answers `unavailable`, so nothing publishes unscanned.

The configuration owns the image and video ceilings, the video duration ceiling, the processing
deadline and the scanner endpoint, credential and timeout. The ceilings default to the `FEAT-015`
values and may be tightened but never raised above them; the scanner credential is a secret with no
default, and selecting the HTTP scanner without it fails boot.

## Consequences

- `packages/platform` gains three runtime dependencies: `sharp`, `ffmpeg-static` and
  `ffprobe-static`. The two static packages increase install size; in exchange, a deployment does not
  depend on a host-installed encoder and a transcode is reproducible against a pinned version.
- The pinned ffmpeg build is GPL-enabled. It is used as a separate executable over a pipe, not
  linked into the application; the licence obligation travels with the binary and is recorded in the
  release checklist.
- Processing is bounded by one configurable deadline and reports `PROCESSING_TIMEOUT` rather than a
  late success. A video transcode is CPU-bound; the worker's concurrency, not this package, decides
  how many run at once.
- The external scanner vendor remains an operational choice. The adapter fixes only the request and
  answer shape, so a vendor with a different shape becomes a sibling adapter and the port does not
  change.
- The local substitute is deliberately weak and never allowed to stand in for the production gate.
  An unconfigured scanner is a hard refusal to publish, not a degraded pass.
- The original upload is never retained. A correction re-uploads the corrected capture as a new
  attachment; the processed variants are write-once under the attachment's opaque key.
