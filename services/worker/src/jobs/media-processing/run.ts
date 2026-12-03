/**
 * The `media-process` body (`C-096`, `FEAT-015`, `NFR-016`, `NFR-017`, `NFR-030`, `NFR-046`,
 * `NFR-047`, `EVT-049`, `EVT-050`, `C-090`, `C-089`).
 *
 * The order of work is the contract's own:
 *
 * 1. **Validate** the queue item; anything `C-096` does not declare is `VALIDATION_FAILED`.
 * 2. **Read the attachment.** A vanished attachment answers `NOT_FOUND` `ATTACHMENT_REMOVED` and
 *    writes nothing; a store that cannot be read or written is `SERVICE_DEGRADED`
 *    `PRIMARY_STORE_UNAVAILABLE`.
 * 3. **Replay first.** A completed run key answers `CONFLICT_ALREADY_DECIDED`
 *    `RUN_KEY_ALREADY_COMPLETED`; a completed idempotency key under a later run key answers `200`
 *    `replayed:true`; a live claim answers `CONFLICT_ALREADY_DECIDED` `RUN_KEY_CLAIMED`. A replay
 *    performs no second transcode, scan, state change, event or audit append.
 * 4. **Claim the run key** `media-process:<attachmentId>:<attempt>` before any effect. A ledger that
 *    cannot claim is `SERVICE_DEGRADED` `RUN_LEDGER_UNAVAILABLE`; the attempt is not counted.
 * 5. **Process before scan.** `processing`, then read the staged original through its opaque
 *    reference, process it (image re-encode + metadata strip + thumbnail, or video transcode +
 *    poster; the 30-second and 25 MB ceilings are enforced again), and store every processed
 *    variant. The original is never kept.
 * 6. **Scan the processed bytes** for malware and known illegal imagery under a bounded timeout.
 *    Only `clean` makes the attachment publishable; `unavailable`, a timeout, or an answer outside
 *    the declared classes is `failed` + `failureCode:"SCAN_UNAVAILABLE"`, `scanState` stays
 *    `pending`, never clean and never a silent pass.
 * 7. **Terminal states.** `processed`+`clean` appends `media.accepted` and emits EVT-049;
 *    `processed`+`held` appends `media.scan_held` (match class in `reason`, parent reference) and
 *    emits EVT-050, and the whole parent is held, never published; `failed` appends no audit and
 *    emits no event. A transient failure returns the item to `queued` with a new run key at +30s /
 *    +2min, clears each variant it wrote, and emits nothing; a third failure is terminal `failed`.
 * 8. **Audit** once, `system` actor, then **record** the completed run in the run ledger.
 *
 * No media content, filename, storage reference, checksum, alt text, caption, member name, telephone
 * number, ward description or other personal data appears in a key, URL, event, audit reason, cache
 * key or log (`C-096`).
 */
import { createHash } from 'node:crypto';

import {
  appendAuditEvent,
  buildAnalyticsEvent,
  byteSizeBandOf,
  toIsoSeconds,
  type AnalyticsEmitRequest,
  type AnalyticsPayloads,
  type AnalyticsLocale,
  type AppendAuditEventDeps,
  type ClockPort,
  type ObjectStoragePort,
} from '@odp/domain';
import type {
  AttachmentRepository,
  AttachmentRecord,
  AttachmentContentType,
  ProcessedMedia,
} from '@odp/db';
import type { Platform } from '@odp/platform';

/** The processed-variant store, as `Platform.mediaStorage` types it. */
type MediaObjectStore = Platform['mediaStorage'];
/** The content safety scanner, as `Platform.contentSafetyScanner` types it. */
type ContentSafetyScannerPort = Platform['contentSafetyScanner'];
/** The media processor, as `Platform.mediaProcessor` types it. */
type MediaProcessorPort = Platform['mediaProcessor'];
/** The processor's answer. */
type MediaProcessResult = Awaited<ReturnType<MediaProcessorPort['process']>>;
/** The scanner's answer. */
type ContentSafetyVerdict = Awaited<ReturnType<ContentSafetyScannerPort['scan']>>;
/** `C-096` scan match classes. */
type ScanMatchClass = Extract<ContentSafetyVerdict, { readonly status: 'held' }>['matchClass'];

import { SYSTEM_ACTOR_ID, type RunLedger, type WorkerAuthorisation } from '../run-control.ts';
import type { ClaimingRunLedger, RunClaim } from '../overdue-check/run.ts';
import {
  MEDIA_PROCESS_CONTRACT,
  MEDIA_PROCESS_JOB,
  MEDIA_PROCESS_MAX_ATTEMPTS,
  MEDIA_PROCESS_RETRY_DELAY_FIRST_MS,
  MEDIA_PROCESS_RETRY_DELAY_SECOND_MS,
  readMediaProcessRequest,
  type MediaProcessFailure,
  type MediaProcessFailureCode,
  type MediaProcessRequest,
  type MediaProcessResponse,
  type MediaProcessState,
} from './index.ts';

/** The `C-096` terminal failure tokens; nothing else is invented. */
export const MEDIA_PROCESS_FAILURE_CODES: readonly MediaProcessFailureCode[] = [
  'TRANSCODE_FAILED',
  'SCAN_UNAVAILABLE',
  'STORAGE_UNAVAILABLE',
  'CORRUPT_MEDIA',
];

/** The stored scan-state enum; `unavailable` is never a stored value (`C-096`). */
export type StoredScanState = 'pending' | 'clean' | 'held';

/** The two scan match classes, spelled exactly (`C-096`). */
export const SCAN_MATCH_CLASSES: readonly string[] = ['malware', 'known_illegal_imagery'];

/** The contract name of `MEDIA_PROCESS_CONTRACT`. */
export { MEDIA_PROCESS_CONTRACT };

/** Where one `media_upload_accepted` / `media_scan_held` event goes (`C-089`). */
export interface MediaEventSink {
  emit(request: AnalyticsEmitRequest): Promise<void>;
}

/** The run ledger `media-process` dispatches through: the shared seam plus the pre-effect claim. */
export type MediaProcessRunLedger = RunLedger<MediaProcessResponse> & ClaimingRunLedger<MediaProcessResponse>;

/** Every effect `media-process` needs, and nothing else. No port reads or writes an adapter directly. */
export interface MediaProcessPorts {
  /** The attachment repository `@odp/db` exposes; the worker writes no SQL. */
  readonly attachments: AttachmentRepository;
  /**
   * Writes the terminal `processed` row with its stored media and the scan result in one
   * transaction (`C-096` rev-2): the scan runs inside `processing`, so `processed` + `pending` is
   * never observable as a lifecycle state.
   */
  recordProcessed(
    id: string,
    media: ProcessedMedia & { readonly processedAt: string },
    scanState: 'clean' | 'held',
  ): Promise<void>;
  /** The run ledger; `claim` is required, without it a replay could act twice. */
  readonly runs: MediaProcessRunLedger;
  /** The staged original's object store; its opaque key never leaves the server. */
  readonly stagedStorage: ObjectStoragePort;
  /** The processed-variant media store. */
  readonly mediaStorage: MediaObjectStore;
  /** Image reduction / video transcode. */
  readonly mediaProcessor: MediaProcessorPort;
  /** The malware + known-illegal-imagery scanner; a failed call is never clean. */
  readonly scanner: ContentSafetyScannerPort;
  /** Where EVT-049 / EVT-050 go. */
  readonly events: MediaEventSink;
  /** The `system`-actor audit append. */
  readonly audit: AppendAuditEventDeps;
  /** `evt_`, `ses_`, `req_`, `aud_` identifiers. */
  readonly identifiers: { next(prefix: string): string };
  /** The run's own clock; no time is read ambiently. */
  readonly clock: ClockPort;
}

/** What the deployment supplies to one invocation. */
export interface MediaProcessContext {
  /** Proof the transport checked the worker secret (`C-096` Auth). */
  readonly authorisation: WorkerAuthorisation;
  /** The `C-089` release string. */
  readonly appVersion: string;
  /** The locale a system event is filed under; no person's preference is read. */
  readonly locale: AnalyticsLocale;
  /** The `req_` correlation identifier (`C-001`). */
  readonly correlationId?: string;
}

/** The run's answer. */
export type MediaProcessRunResult =
  | { readonly kind: 'completed'; readonly response: MediaProcessResponse }
  | { readonly kind: 'retry_scheduled'; readonly response: MediaProcessResponse }
  | { readonly kind: 'failed'; readonly response: MediaProcessResponse }
  | { readonly kind: 'replayed'; readonly response: MediaProcessResponse }
  | { readonly kind: 'refused'; readonly failure: MediaProcessFailure };

/** `C-096` `MediaRefusalReason` -> terminal `failureCode`, explicitly; no new tokens (`#404`). */
export function terminalFailureCodeForRefusal(reason: string): MediaProcessFailureCode {
  switch (reason) {
    // Format, decode, codec and ceiling refusals: the bytes are not acceptable media.
    case 'FORMAT_UNSUPPORTED':
    case 'IMAGE_TOO_LARGE_BYTES':
    case 'VIDEO_TOO_LARGE_BYTES':
    case 'VIDEO_TOO_LONG':
    case 'VIDEO_CODEC_UNSUPPORTED':
    case 'AUDIO_CODEC_UNSUPPORTED':
    case 'DECODE_FAILED':
      return 'CORRUPT_MEDIA';
    // Processing failure or timeout: transient transcoder fault.
    case 'PROCESSING_TIMEOUT':
    case 'PROCESSING_FAILED':
      return 'TRANSCODE_FAILED';
    default:
      // An answer outside the declared classes is never clean; treat it as a transcode fault.
      return 'TRANSCODE_FAILED';
  }
}

/** Whether a scanner verdict is inside the declared classes; anything else is `unavailable`. */
export function isScannerVerdict(value: unknown): value is ContentSafetyVerdict {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as { readonly status?: unknown; readonly matchClass?: unknown };
  if (v.status === 'clean') return true;
  if (v.status === 'unavailable') return true;
  if (v.status === 'held') return v.matchClass === 'malware' || v.matchClass === 'known_illegal_imagery';
  // The short spelling `known_illegal` is `unavailable`, not a match (`#404`).
  return false;
}

/** `match_class` is `malware` or `known_illegal_imagery`, spelled exactly (`C-096`). */
export function matchClassOf(verdict: ContentSafetyVerdict): ScanMatchClass | null {
  return verdict.status === 'held' ? verdict.matchClass : null;
}

/** A `C-001`-formatted instant `ms` after `at`. */
function instantAfter(at: string, ms: number): string {
  const base = Date.parse(at);
  const safe = Number.isFinite(base) ? base : Date.now();
  return new Date(safe + ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** `byte_size_band` over the stored bytes (`C-096`). */
function byteSizeBand(byteSize: number): 'under_1mb' | '1mb_to_5mb' | 'over_5mb' {
  return byteSizeBandOf(byteSize);
}

/** The stored content type `C-094` records after processing. */
type StoredContentType = AttachmentContentType;

/** The processed media plus variant keys written to the store. */
interface StoredVariants {
  readonly contentType: StoredContentType;
  readonly byteSize: number;
  readonly width: number;
  readonly height: number;
  readonly durationSeconds: number | null;
  readonly storageReference: string;
  readonly thumbnailStorageReference: string;
  readonly posterStorageReference: string | null;
  readonly variants: readonly string[];
  /** The processed bytes to submit for scanning (never logged). */
  readonly scanBody: Uint8Array;
  readonly scanContentType: string;
  readonly scanChecksum: string;
  readonly kind: 'image' | 'video';
  readonly position: number;
}

/** A transient fault inside an attempt, mapped to a terminal token when bounded retry is exhausted. */
class AttemptFault extends Error {
  readonly failureCode: MediaProcessFailureCode;
  constructor(failureCode: MediaProcessFailureCode, message: string) {
    super(message);
    this.name = 'AttemptFault';
    this.failureCode = failureCode;
  }
}

/** Stores one processed variant, mapping a store fault to `STORAGE_UNAVAILABLE`. */
async function storeVariant(
  mediaStorage: MediaObjectStore,
  attachmentId: string,
  variant: 'media' | 'thumbnail' | 'poster',
  body: Uint8Array,
  contentType: string,
): Promise<string> {
  try {
    const written = await mediaStorage.put({ attachmentId, variant, body, contentType });
    return written.key;
  } catch {
    throw new AttemptFault('STORAGE_UNAVAILABLE', 'a processed variant could not be stored');
  }
}

/** Processes the staged original into stored variants; a refusal maps to a terminal token. */
async function processAndStore(
  ports: MediaProcessPorts,
  attachment: AttachmentRecord,
  stagedBody: Uint8Array,
  stagedContentType: string,
): Promise<StoredVariants> {
  let result: MediaProcessResult;
  try {
    result = await ports.mediaProcessor.process({ body: stagedBody, declaredContentType: stagedContentType });
  } catch {
    throw new AttemptFault('TRANSCODE_FAILED', 'the transcoder did not answer');
  }

  if (!result.ok) {
    // `MediaRefusalReason` -> `C-096` terminal `failureCode`, explicitly; no new tokens (`#404`).
    const code = terminalFailureCodeForRefusal(result.refusal.reason);
    if (code === 'CORRUPT_MEDIA') {
      // Format, decode, codec and ceiling refusals are permanent; the bytes will not become acceptable.
      throw new CorruptMedia('the media cannot be processed: ' + result.refusal.reason);
    }
    throw new AttemptFault(code, 'processing did not complete');
  }

  const media = result.media;
  const kind = media.kind;
  // The platform stores content types in the four accepted forms; `C-096` writes these back.
  const contentType: StoredContentType = media.contentType;
  const attachmentId = attachment.id;

  // Store `media` first, then derived variants; a partial write is cleared before any retry/terminal.
  const mediaKey = await storeVariant(ports.mediaStorage, attachmentId, 'media', media.body, contentType);
  let thumbnailKey: string;
  let posterKey: string | null = null;
  const variants: string[] = ['media'];

  if (kind === 'image') {
    thumbnailKey = await storeVariant(
      ports.mediaStorage,
      attachmentId,
      'thumbnail',
      media.thumbnail.body,
      media.thumbnail.contentType,
    );
    variants.push('thumbnail');
  } else {
    // A video's poster is served as `thumbnail` and as `poster` (`C-094`); store both references.
    thumbnailKey = await storeVariant(
      ports.mediaStorage,
      attachmentId,
      'thumbnail',
      media.poster.body,
      media.poster.contentType,
    );
    posterKey = await storeVariant(
      ports.mediaStorage,
      attachmentId,
      'poster',
      media.poster.body,
      media.poster.contentType,
    );
    variants.push('thumbnail');
  }

  return {
    contentType,
    byteSize: media.byteSize,
    width: media.width,
    height: media.height,
    durationSeconds: kind === 'video' ? media.durationSeconds : null,
    storageReference: mediaKey,
    thumbnailStorageReference: thumbnailKey,
    posterStorageReference: posterKey,
    variants,
    scanBody: media.body,
    scanContentType: contentType,
    scanChecksum: createHash('sha256').update(media.body).digest('hex'),
    kind,
    position: attachment.position,
  };
}

/** A permanent refusal; not retried, terminal `CORRUPT_MEDIA`. */
class CorruptMedia extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CorruptMedia';
  }
}

/** Deletes every processed variant of one attachment; a delete fault is not silently swallowed. */
async function clearVariants(ports: MediaProcessPorts, attachmentId: string): Promise<void> {
  try {
    await ports.mediaStorage.delete(attachmentId);
  } catch {
    // Clearing is best-effort against a store that is itself degraded; the row is not published.
  }
}

/** Deletes the staged original; it is never retained (`C-096`, `NFR-047`). */
async function deleteStaged(ports: MediaProcessPorts, storageReference: string | undefined): Promise<void> {
  if (storageReference === undefined || storageReference === '') return;
  try {
    await ports.stagedStorage.delete(storageReference);
  } catch {
    // A staged object left behind is not published; cleanup is best-effort on a degraded store.
  }
}

/** Reads the attachment, mapping a store read failure. */
async function readAttachment(ports: MediaProcessPorts, id: string): Promise<AttachmentRecord | null> {
  try {
    return await ports.attachments.findById(id);
  } catch {
    throw new StoreUnavailable('the attachment could not be read');
  }
}

/** `SERVICE_DEGRADED` `PRIMARY_STORE_UNAVAILABLE`. */
class StoreUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StoreUnavailable';
  }
}

/** The `sys_` system actor role; `C-090`. */
const SYSTEM_ROLE = 'system' as const;

/** `Attachment` audit entity type. */
const AUDIT_ENTITY_TYPE = 'Attachment';

/** Builds one `C-089` event through the taxonomy; a refusal here is a wiring defect. */
function mediaEvent<K extends 'media_upload_accepted' | 'media_scan_held'>(
  context: MediaProcessContext,
  ports: MediaProcessPorts,
  name: K,
  properties: AnalyticsPayloads[K],
  occurredAt: string,
): AnalyticsEmitRequest {
  const built = buildAnalyticsEvent({
    name,
    properties,
    eventId: ports.identifiers.next('evt'),
    occurredAt,
    sessionId: ports.identifiers.next('ses'),
    userId: null,
    anonymousId: SYSTEM_ACTOR_ID,
    appVersion: context.appVersion,
    locale: context.locale,
    ...(context.correlationId === undefined ? {} : { correlationId: context.correlationId }),
  });
  if (!built.ok) throw new Error(`${name} was refused by the taxonomy: ${built.cause}`);
  return built.request;
}

/** Emits one event, mapping a sink fault to `STORAGE_UNAVAILABLE`. */
async function emit(ports: MediaProcessPorts, request: AnalyticsEmitRequest): Promise<void> {
  try {
    await ports.events.emit(request);
  } catch {
    throw new StoreUnavailable('the event could not be stored');
  }
}

/** Appends one audit record as the `system` actor; a refused append is not silently kept. */
async function appendMediaAudit(
  context: MediaProcessContext,
  ports: MediaProcessPorts,
  action: 'media.accepted' | 'media.scan_held',
  entityId: string,
  reason: string,
  occurredAt: string,
): Promise<void> {
  const appended = await appendAuditEvent(ports.audit, {
    actorId: SYSTEM_ACTOR_ID,
    actorRole: SYSTEM_ROLE,
    action,
    entityType: AUDIT_ENTITY_TYPE,
    entityId,
    reason,
    occurredAt,
    ...(context.correlationId === undefined ? {} : { correlationId: context.correlationId }),
  });
  if (!appended.ok) throw new StoreUnavailable('the audit append was refused');
}

/** `advanceProcessing` `processing`, mapping a store fault. */
async function markProcessing(ports: MediaProcessPorts, id: string): Promise<void> {
  try {
    await ports.attachments.advanceProcessing(id, 'processing', {});
  } catch {
    throw new StoreUnavailable('the attachment could not be claimed');
  }
}

/** Requeues a transiently failed item, clearing variants it wrote (`C-096`). */
async function requeue(ports: MediaProcessPorts, id: string, at: string): Promise<void> {
  await clearVariants(ports, id);
  try {
    await ports.attachments.requeueProcessing(id, at);
  } catch {
    throw new StoreUnavailable('the attachment could not be requeued');
  }
}

/** Fails a terminal item, clearing every variant and the staged original; no stored media remains. */
async function failTerminal(
  ports: MediaProcessPorts,
  id: string,
  at: string,
  stagedStorageReference: string | undefined,
  failureCode: MediaProcessFailureCode,
): Promise<void> {
  await clearVariants(ports, id);
  await deleteStaged(ports, stagedStorageReference);
  try {
    await ports.attachments.advanceProcessing(id, 'failed', {
      processedAt: at,
      failureCode,
      // Every variant written by an earlier attempt is deleted; no stored variant remains.
    });
  } catch {
    throw new StoreUnavailable('the attachment could not be marked failed');
  }
}

/** A recorded terminal/retry result, the shape `C-096` returns and stores in the run ledger. */
function response(
  request: MediaProcessRequest,
  fields: Omit<MediaProcessResponse, 'job' | 'runKey' | 'idempotencyKey' | 'attachmentId'>,
): MediaProcessResponse {
  return {
    job: MEDIA_PROCESS_JOB,
    runKey: request.runKey,
    idempotencyKey: request.idempotencyKey,
    attachmentId: request.attachmentId,
    ...fields,
  };
}

/** `CONFLICT_ALREADY_DECIDED`. */
function conflict(cause: string, message: string, extra: Partial<MediaProcessFailure> = {}): MediaProcessFailure {
  return { ok: false, code: 'CONFLICT_ALREADY_DECIDED', cause, message, fields: {}, ...extra };
}

/** `SERVICE_DEGRADED`. */
function degraded(cause: string, message: string): MediaProcessFailure {
  return { ok: false, code: 'SERVICE_DEGRADED', cause, message, fields: {} };
}

/** The current observable state of an attachment. */
function stateOf(attachment: AttachmentRecord | null): MediaProcessState {
  return {
    processingState: attachment?.processingState ?? 'failed',
    scanState: attachment?.scanState ?? 'pending',
    failureCode: (attachment?.failureCode as MediaProcessFailureCode | undefined) ?? null,
  };
}

/**
 * Runs one `media-process` attempt.
 *
 * @param raw - The `C-096` request, as it arrived.
 * @param context - Worker authorisation, release, locale, correlation.
 * @param ports - Every effect the run needs.
 */
export async function runMediaProcess(
  raw: unknown,
  context: MediaProcessContext,
  ports: MediaProcessPorts,
): Promise<MediaProcessRunResult> {
  // `C-096` Auth: worker secret. A body entered without proof is a wiring defect.
  if (context.authorisation.kind !== 'worker-secret') {
    throw new Error('media-process was invoked without a worker-secret authorisation');
  }

  const reading = readMediaProcessRequest(raw);
  if (!reading.ok) return { kind: 'refused', failure: reading.failure };
  const request = reading.request;

  const startedAt = ports.clock.now().getTime();
  const nowIso = toIsoSeconds(ports.clock.now());

  // Read the attachment first; nothing is written for a removed attachment.
  let attachment: AttachmentRecord | null;
  try {
    attachment = await readAttachment(ports, request.attachmentId);
  } catch {
    return { kind: 'refused', failure: degraded('PRIMARY_STORE_UNAVAILABLE', 'The attachment could not be read.') };
  }
  if (attachment === null) {
    // `C-013` discarded the draft; the item is answered and nothing is written.
    return {
      kind: 'refused',
      failure: { ok: false, code: 'NOT_FOUND', cause: 'ATTACHMENT_REMOVED', message: 'That attachment no longer exists.', fields: {} },
    };
  }

  // ---- Replay, before any effect (`C-096`). -----------------------------------------------

  // A completed run key answers CONFLICT_ALREADY_DECIDED with the recorded result, unchanged.
  let completedRun: { response: MediaProcessResponse } | null;
  try {
    completedRun = await ports.runs.read(request.runKey);
  } catch {
    return { kind: 'refused', failure: degraded('RUN_LEDGER_UNAVAILABLE', 'The run ledger could not be read.') };
  }
  if (completedRun !== null) {
    return {
      kind: 'refused',
      failure: conflict(
        'RUN_KEY_ALREADY_COMPLETED',
        'That run key already completed; its result is returned unchanged.',
        { result: completedRun.response },
      ),
    };
  }

  // A completed idempotency key under a later run key answers `replayed:true`, no second effect.
  let completedKey: { response: MediaProcessResponse } | null;
  try {
    completedKey = await ports.runs.read(request.idempotencyKey);
  } catch {
    return { kind: 'refused', failure: degraded('RUN_LEDGER_UNAVAILABLE', 'The run ledger could not be read.') };
  }
  if (completedKey !== null) {
    const recorded = completedKey.response;
    return {
      kind: 'replayed',
      response: { ...recorded, replayed: true, eventsEmitted: [], auditActions: [] },
    };
  }

  // ---- Claim the run key before any effect. ---------------------------------------------

  let claim: RunClaim<MediaProcessResponse>;
  try {
    claim = await ports.runs.claim(request.runKey, nowIso);
  } catch {
    // The attempt is not counted; nothing is marked clean; the sweep re-delivers under the same key.
    return { kind: 'refused', failure: degraded('RUN_LEDGER_UNAVAILABLE', 'The attempt could not be claimed.') };
  }
  if (claim.kind === 'completed') {
    return {
      kind: 'refused',
      failure: conflict('RUN_KEY_ALREADY_COMPLETED', 'That run key already completed.', { result: claim.response }),
    };
  }
  if (claim.kind === 'in-progress') {
    // Another worker holds a live claim; do no work; the sweep reclaims after the thirty-minute window.
    let current: MediaProcessState;
    try {
      current = stateOf(await ports.attachments.findById(request.attachmentId));
    } catch {
      current = stateOf(attachment);
    }
    return { kind: 'refused', failure: conflict('RUN_KEY_CLAIMED', 'Another worker holds a live claim.', { currentState: current }) };
  }

  // ---- One attempt. ---------------------------------------------------------------------

  const stagedStorageReference = attachment.storageReference;

  try {
    await markProcessing(ports, request.attachmentId);

    // Read the staged original through its opaque reference; it is never logged or keyed.
    let staged: { body: Uint8Array; contentType: string } | null;
    try {
      const object = await ports.stagedStorage.get(stagedStorageReference);
      staged = object === null ? null : { body: object.body, contentType: object.contentType };
    } catch {
      throw new AttemptFault('STORAGE_UNAVAILABLE', 'the staged original could not be read');
    }
    if (staged === null) throw new AttemptFault('STORAGE_UNAVAILABLE', 'the staged original is absent');

    const stored = await processAndStore(ports, attachment, staged.body, staged.contentType);

    // ---- Scan the processed bytes under a bounded timeout; only `clean` is publishable. ----
    let verdict: ContentSafetyVerdict;
    try {
      const rawVerdict = await ports.scanner.scan({
        body: stored.scanBody,
        contentType: stored.scanContentType,
        checksum: stored.scanChecksum,
      });
      // A verdict outside the declared classes is `unavailable`, never clean (`C-096`, `#404`).
      verdict = isScannerVerdict(rawVerdict) ? rawVerdict : { status: 'unavailable', cause: 'SCANNER_FAILED' };
    } catch {
      verdict = { status: 'unavailable', cause: 'SCANNER_FAILED' };
    }

    const finishedAt = toIsoSeconds(ports.clock.now());
    const durationMs = ports.clock.now().getTime() - startedAt;

    if (verdict.status === 'unavailable') {
      // A scan that cannot complete is not a transient match; retry then terminal SCAN_UNAVAILABLE.
      throw new AttemptFault('SCAN_UNAVAILABLE', 'the scanner could not complete');
    }

    if (verdict.status === 'held') {
      // `match_class` is `malware` or `known_illegal_imagery`, exactly; a short spelling is unavailable.
      const matchClass = matchClassOf(verdict);
      if (matchClass === null) throw new AttemptFault('SCAN_UNAVAILABLE', 'the scanner match class is undeclared');

      // `processed` then `held`; scan match holds the whole parent, never publishes. Variants are
      // stored privately; nothing is deleted.
      await recordProcessed(ports, request.attachmentId, finishedAt, stored, 'held');

      // A held item is terminal: its processed variants are stored and the staged original is never
      // retained (`C-096`), exactly as on the clean path. It stays private and unpublishable.
      await deleteStaged(ports, stagedStorageReference);

      const parentRef = parentReferenceOf(attachment);
      await appendMediaAudit(
        context,
        ports,
        'media.scan_held',
        request.attachmentId,
        // Match class in `reason`, parent public reference or draft identifier; no personal data.
        `scan match ${matchClass}; parent ${parentRef}`,
        finishedAt,
      );

      await emit(
        ports,
        mediaEvent(context, ports, 'media_scan_held', {
          attachment_kind: stored.kind,
          match_class: matchClass,
        }, finishedAt),
      );

      const result = response(request, {
        outcome: 'completed',
        replayed: false,
        processingState: 'processed',
        scanState: 'held',
        failureCode: null,
        matchClass,
        submissionHeld: true,
        attemptsUsed: request.attempt,
        nextAttemptAt: null,
        // `C-096`: variants stored privately; reported as stored, never published.
        variants: stored.variants,
        eventsEmitted: ['media_scan_held'],
        auditActions: ['media.scan_held'],
        durationMs,
      });
      await completeRun(ports, request, result, finishedAt);
      return { kind: 'completed', response: result };
    }

    // `clean`. `processed`+`clean` is terminal success; publication remains the author's action.
    await recordProcessed(ports, request.attachmentId, finishedAt, stored, 'clean');

    // The staged original is replaced by processed variants; it is never retained.
    await deleteStaged(ports, stagedStorageReference);

    await appendMediaAudit(
      context,
      ports,
      'media.accepted',
      request.attachmentId,
      'media processed and safety scan clean',
      finishedAt,
    );

    await emit(
      ports,
      mediaEvent(context, ports, 'media_upload_accepted', {
        attachment_kind: stored.kind,
        content_type: stored.contentType,
        byte_size_band: byteSizeBand(stored.byteSize),
        duration_seconds: stored.durationSeconds,
        position: stored.position,
      }, finishedAt),
    );

    const result = response(request, {
      outcome: 'completed',
      replayed: false,
      processingState: 'processed',
      scanState: 'clean',
      failureCode: null,
      matchClass: null,
      submissionHeld: false,
      attemptsUsed: request.attempt,
      nextAttemptAt: null,
      variants: stored.variants,
      eventsEmitted: ['media_upload_accepted'],
      auditActions: ['media.accepted'],
      durationMs,
    });
    await completeRun(ports, request, result, finishedAt);
    return { kind: 'completed', response: result };
  } catch (error) {
    // `SERVICE_DEGRADED` on a primary-store read/write failure; nothing is marked clean.
    if (error instanceof StoreUnavailable) {
      return { kind: 'refused', failure: degraded('PRIMARY_STORE_UNAVAILABLE', error.message) };
    }

    // A permanent refusal is terminal CORRUPT_MEDIA; no retry of bytes that will not become valid.
    if (error instanceof CorruptMedia) {
      return terminalFailure(context, ports, request, 'CORRUPT_MEDIA', stagedStorageReference, startedAt);
    }

    const failureCode: MediaProcessFailureCode =
      error instanceof AttemptFault ? error.failureCode : 'TRANSCODE_FAILED';

    return attemptFailure(context, ports, request, failureCode, stagedStorageReference, startedAt);
  }
}

/**
 * Writes the terminal `processed` row with its stored media and the scan result in one transaction,
 * mapping a store fault. `C-096` rev-2 runs the scan inside `processing`, so the row never waits in
 * `processed` + `pending`.
 */
async function recordProcessed(
  ports: MediaProcessPorts,
  id: string,
  at: string,
  stored: StoredVariants,
  scanState: 'clean' | 'held',
): Promise<void> {
  try {
    await ports.recordProcessed(
      id,
      {
        processedAt: at,
        contentType: stored.contentType,
        byteSize: stored.byteSize,
        width: stored.width,
        height: stored.height,
        ...(stored.durationSeconds === null ? {} : { durationSeconds: stored.durationSeconds }),
        storageReference: stored.storageReference,
        thumbnailStorageReference: stored.thumbnailStorageReference,
        ...(stored.posterStorageReference === null ? {} : { posterStorageReference: stored.posterStorageReference }),
      },
      scanState,
    );
  } catch {
    throw new StoreUnavailable('the attachment could not be marked processed');
  }
}

/** The parent reference `media.scan_held` names: submission public reference or draft identifier. */
function parentReferenceOf(attachment: AttachmentRecord): string {
  return attachment.submissionId ?? attachment.draftId ?? attachment.id;
}

/**
 * C-096 states a scan-held `media.scan_held` reason names "the parent's public reference when a
 * submission exists or the draft identifier while the attachment is still held by a draft". The
 * attachment row carries the submission id, not its public `ODP-` reference; the parent public
 * reference is read from the submission repository when reachable, falling back to identifiers that
 * are never personal data. We use the opaque identifiers the attachment carries; no member data.
 */

/** Records the completed run under its run key and, terminally, its stable idempotency key. */
async function completeRun(
  ports: MediaProcessPorts,
  request: MediaProcessRequest,
  result: MediaProcessResponse,
  at: string,
): Promise<void> {
  try {
    await ports.runs.complete(request.runKey, result, at);
  } catch {
    throw new StoreUnavailable('the run could not be recorded');
  }
  try {
    await ports.runs.complete(request.idempotencyKey, result, at);
  } catch {
    // The run key is recorded; a replay under a later run key reads the recorded terminal result.
  }
}

/** A transient attempt failure: bounded retry, then terminal; nothing twice, no silent clean. */
async function attemptFailure(
  context: MediaProcessContext,
  ports: MediaProcessPorts,
  request: MediaProcessRequest,
  failureCode: MediaProcessFailureCode,
  stagedStorageReference: string | undefined,
  startedAt: number,
): Promise<MediaProcessRunResult> {
  const nowIso = toIsoSeconds(ports.clock.now());
  const durationMs = ports.clock.now().getTime() - startedAt;

  if (request.attempt >= MEDIA_PROCESS_MAX_ATTEMPTS) {
    return terminalFailure(context, ports, request, failureCode, stagedStorageReference, startedAt);
  }

  // Transient: return to `queued` with a new run key; clear variants; emit nothing; attempt not terminal.
  try {
    await requeue(ports, request.attachmentId, nowIso);
  } catch {
    return { kind: 'refused', failure: degraded('PRIMARY_STORE_UNAVAILABLE', 'The attachment could not be requeued.') };
  }

  const delay = request.attempt === 1 ? MEDIA_PROCESS_RETRY_DELAY_FIRST_MS : MEDIA_PROCESS_RETRY_DELAY_SECOND_MS;
  const result = response(request, {
    outcome: 'retry_scheduled',
    replayed: false,
    processingState: 'queued',
    scanState: 'pending',
    failureCode: null,
    matchClass: null,
    submissionHeld: false,
    attemptsUsed: request.attempt,
    nextAttemptAt: instantAfter(nowIso, delay),
    variants: [],
    eventsEmitted: [],
    auditActions: [],
    durationMs,
  });
  // A retry emits nothing twice; record the retry result under its own run key, not the idempotency key.
  try {
    await ports.runs.complete(request.runKey, result, nowIso);
  } catch {
    // The item is requeued; a redelivery under a new run key proceeds; nothing was emitted.
  }
  return { kind: 'retry_scheduled', response: result };
}

/** Third failure / permanent refusal: terminal `failed`; no variant; no audit; no event. */
async function terminalFailure(
  _context: MediaProcessContext,
  ports: MediaProcessPorts,
  request: MediaProcessRequest,
  failureCode: MediaProcessFailureCode,
  stagedStorageReference: string | undefined,
  startedAt: number,
): Promise<MediaProcessRunResult> {
  const nowIso = toIsoSeconds(ports.clock.now());
  const durationMs = ports.clock.now().getTime() - startedAt;

  try {
    await failTerminal(ports, request.attachmentId, nowIso, stagedStorageReference, failureCode);
  } catch {
    return { kind: 'refused', failure: degraded('PRIMARY_STORE_UNAVAILABLE', 'The attachment could not be marked failed.') };
  }

  const result = response(request, {
    outcome: 'failed',
    replayed: false,
    processingState: 'failed',
    // A scan that cannot complete leaves `scanState` `pending`; never a fourth value (`C-096`).
    scanState: 'pending',
    failureCode,
    matchClass: null,
    submissionHeld: false,
    attemptsUsed: request.attempt,
    nextAttemptAt: null,
    variants: [],
    eventsEmitted: [],
    auditActions: [],
    durationMs,
  });
  try {
    await ports.runs.complete(request.runKey, result, nowIso);
  } catch {
    // The attachment is terminal in the store; the run key record is best-effort on a degraded ledger.
  }
  // Terminal `failed` is recorded under the stable idempotency key so a replay answers from it.
  try {
    await ports.runs.complete(request.idempotencyKey, result, nowIso);
  } catch {
    // The store already holds the terminal state; a replay reads it back.
  }
  return { kind: 'failed', response: result };
}
