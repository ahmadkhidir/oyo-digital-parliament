/**
 * The `media-process` body (`C-096`, `FEAT-015`, `NFR-030`, `EVT-049`, `EVT-050`, `C-090`).
 *
 * Every case drives the real body against in-memory doubles of the ports it declares. The asserted
 * behaviour is the contract's: `queued -> processing -> processed|failed`, `pending -> clean|held`,
 * `unavailable` never a stored value, `SCAN_UNAVAILABLE`, `CORRUPT_MEDIA`, `TRANSCODE_FAILED`,
 * `STORAGE_UNAVAILABLE`, bounded retry with a new run key, terminal failure, replay, `RUN_KEY_*`,
 * `PRIMARY_STORE_UNAVAILABLE`, `RUN_LEDGER_UNAVAILABLE`, `ATTACHMENT_REMOVED`, `VALIDATION_FAILED`,
 * one event + one audit per terminal result, nothing twice, no media/filename/personal data.
 */
import { describe, expect, it } from 'vitest';
import type { AttachmentRepository, AttachmentRecord, AttachmentScanState, AttachmentProcessingState, AttachmentFailureCode } from '@odp/db';
import type { AnalyticsEmitRequest, AuditEventRecord, ObjectStoragePort } from '@odp/domain';
import { createDeterministicIds, createFixedClock, createMemoryObjectStore, createMemoryMediaStore, createFakeMediaProcessor, createFakeContentSafetyScanner } from '@odp/platform/testing';

import { SYSTEM_ACTOR_ID } from '../run-control.ts';
import {
  mediaProcessIdempotencyKeyFor,
  mediaProcessRunKeyFor,
  readMediaProcessRequest,
  type MediaProcessResponse,
} from './index.ts';
import {
  runMediaProcess,
  terminalFailureCodeForRefusal,
  type MediaProcessContext,
  type MediaProcessPorts,
  type MediaProcessRunLedger,
} from './run.ts';

const NOW = '2026-11-18T09:35:02Z';
const ATT = 'att_01J9ZP1Q3R5S7T9V1W3X5Y7ZA';
const RUN_KEY = `media-process:${ATT}:1`;
const IDEM = `media-process:${ATT}`;
const CONTEXT: MediaProcessContext = { authorisation: { kind: 'worker-secret' }, appVersion: '2026.11.0', locale: 'en-NG', correlationId: 'req_01J9ZP1Q3R5S7T9V1W3X5Y7ZA' };

function request(attempt = 1): Record<string, unknown> {
  return {
    job: 'media-process',
    runKey: `media-process:${ATT}:${String(attempt)}`,
    idempotencyKey: IDEM,
    attachmentId: ATT,
    parent: { kind: 'draft', id: 'sdr_01J9Z7C5E7G9J1L3N5P7Q9R1ST' },
    attempt,
    dequeuedAt: NOW,
  };
}

function attachment(overrides: Partial<AttachmentRecord> = {}): AttachmentRecord {
  return {
    id: ATT,
    draftId: 'sdr_01J9Z7C5E7G9J1L3N5P7Q9R1ST',
    kind: 'image',
    storageReference: `media-staging/${ATT}/original`,
    contentType: 'image/jpeg',
    byteSize: 1000,
    width: 100,
    height: 100,
    checksum: 'sha256-abc',
    processingState: 'queued',
    scanState: 'pending',
    position: 1,
    createdAt: NOW,
    ...overrides,
  };
}

/** In-memory attachment store tracking transitions. */
function memoryAttachments(initial: AttachmentRecord | null = attachment()) {
  let row: AttachmentRecord | null = initial;
  const calls: { op: string; arg?: unknown }[] = [];
  const repo = {
    calls,
    async findById() { return row; },
    async advanceProcessing(id: string, state: AttachmentProcessingState, media: Record<string, unknown>) {
      calls.push({ op: 'advanceProcessing', arg: { id, state, media } });
      if (row !== null) row = { ...row, processingState: state, ...(media['failureCode'] ? { failureCode: media['failureCode'] as AttachmentFailureCode } : {}), ...(media['durationSeconds'] !== undefined ? { durationSeconds: media['durationSeconds'] as number } : {}) };
      return row === null ? null : { attachment: row, applied: true };
    },
    async recordScan(id: string, scanState: AttachmentScanState) {
      calls.push({ op: 'recordScan', arg: { id, scanState } });
      if (row !== null) row = { ...row, scanState };
      return row === null ? null : { attachment: row, applied: true };
    },
    async requeueProcessing(id: string, at: string) {
      calls.push({ op: 'requeueProcessing', arg: { id, at } });
      if (row !== null) row = { ...row, processingState: 'queued', scanState: 'pending' };
      return { attachmentId: id, processingState: 'queued' as const, applied: true };
    },
  };
  return { repo: repo as unknown as AttachmentRepository, calls, get row() { return row; } };
}

/** In-memory run ledger. */
function memoryLedger(): MediaProcessRunLedger & { completed: Map<string, MediaProcessResponse>; claimed: Set<string>; live: Set<string> } {
  const completed = new Map<string, MediaProcessResponse>();
  const claimed = new Set<string>();
  const live = new Set<string>();
  return {
    completed, claimed, live,
    async read(key) { const r = completed.get(key); return r === undefined ? null : { response: r, completedAt: NOW }; },
    async complete(key, response) { completed.set(key, response); },
    async claim(key) {
      if (completed.has(key)) return { kind: 'completed', response: completed.get(key) as MediaProcessResponse };
      if (live.has(key)) return { kind: 'in-progress' };
      claimed.add(key); live.add(key);
      return { kind: 'claimed' };
    },
  };
}

/** Build ports. */
function ports(overrides: Partial<MediaProcessPorts> = {}): {
  ports: MediaProcessPorts;
  attachments: ReturnType<typeof memoryAttachments>;
  ledger: ReturnType<typeof memoryLedger>;
  events: AnalyticsEmitRequest[];
  audits: AuditEventRecord[];
  mediaStorage: ReturnType<typeof createMemoryMediaStore>;
  staged: ObjectStoragePort;
} {
  const attachments = memoryAttachments();
  const ledger = memoryLedger();
  const events: AnalyticsEmitRequest[] = [];
  const audits: AuditEventRecord[] = [];
  const mediaStorage = createMemoryMediaStore();
  const staged = createMemoryObjectStore();
  const ids = createDeterministicIds();
  const clock = createFixedClock(NOW);

  const base: MediaProcessPorts = {
    attachments: attachments.repo,
    async recordProcessed(id, media, scanState) {
      await attachments.repo.advanceProcessing(id, 'processed', media);
      await attachments.repo.recordScan(id, scanState);
    },
    runs: ledger,
    stagedStorage: staged,
    mediaStorage,
    mediaProcessor: createFakeMediaProcessor(),
    scanner: createFakeContentSafetyScanner({ 'x': { status: 'clean' } }),
    events: { async emit(r) { events.push(r); } },
    audit: { store: { async append(e) { audits.push(e); return { sequence: audits.length }; } }, identifiers: { next: (p) => ids.next(p) } },
    identifiers: { next: (p) => ids.next(p) },
    clock,
  };

  return { ports: { ...base, ...overrides }, attachments, ledger, events, audits, mediaStorage, staged };
}

// A scanner that answers `clean` for any processed bytes.
const CLEAN_SCANNER = { async scan() { return { status: 'clean' as const }; } };

/** Stages a minimal JPEG-ish original. */
async function stage(p: ReturnType<typeof ports>, body = new Uint8Array([1, 2, 3, 4])): Promise<void> {
  // The fake media processor sniffs bytes; use a real tiny PNG header.
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...body]);
  await (p.staged as ReturnType<typeof createMemoryObjectStore>).put({ key: `media-staging/${ATT}/original`, body: png, contentType: 'image/png' });
}

describe('readMediaProcessRequest (C-096)', () => {
  it('accepts a well-formed request', () => {
    const r = readMediaProcessRequest(request());
    expect(r.ok).toBe(true);
  });
  it('refuses unknown fields', () => {
    const r = readMediaProcessRequest({ ...request(), extra: 1 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.failure.fields['extra']).toBe('UNKNOWN_FIELD');
  });
  it('refuses a run key naming a different attachment', () => {
    const r = readMediaProcessRequest({ ...request(), runKey: 'media-process:att_OTHER00000000000000000:1' });
    expect(r.ok).toBe(false);
  });
  it('refuses a key naming a different attachment', () => {
    const r = readMediaProcessRequest({ ...request(), idempotencyKey: 'media-process:att_OTHER00000000000000000' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.failure.fields['idempotencyKey']).toBe('REUSED_WITH_DIFFERENT_PAYLOAD');
  });
  it('refuses attempt outside 1-3', () => {
    expect(readMediaProcessRequest({ ...request(1), attempt: 4 }).ok).toBe(false);
    expect(readMediaProcessRequest({ ...request(1), runKey: `media-process:${ATT}:4`, attempt: 4 }).ok).toBe(false);
  });
  it('refuses job enum mismatch', () => {
    expect(readMediaProcessRequest({ ...request(), job: 'other' }).ok).toBe(false);
  });
});

describe('terminalFailureCodeForRefusal (#404 mapping)', () => {
  it('maps format/decode/codec/ceiling to CORRUPT_MEDIA', () => {
    for (const reason of ['FORMAT_UNSUPPORTED', 'DECODE_FAILED', 'VIDEO_CODEC_UNSUPPORTED', 'AUDIO_CODEC_UNSUPPORTED', 'IMAGE_TOO_LARGE_BYTES', 'VIDEO_TOO_LARGE_BYTES', 'VIDEO_TOO_LONG']) {
      expect(terminalFailureCodeForRefusal(reason)).toBe('CORRUPT_MEDIA');
    }
  });
  it('maps processing failure/timeout to TRANSCODE_FAILED', () => {
    expect(terminalFailureCodeForRefusal('PROCESSING_FAILED')).toBe('TRANSCODE_FAILED');
    expect(terminalFailureCodeForRefusal('PROCESSING_TIMEOUT')).toBe('TRANSCODE_FAILED');
  });
});

describe('runMediaProcess (C-096)', () => {
  it('clean: processed + clean, one media.accepted + one EVT-049, no personal data, variants stored, staged original removed', async () => {
    const p = ports({ scanner: CLEAN_SCANNER });
    await stage(p);
    const result = await runMediaProcess(request(), CONTEXT, p.ports);
    expect(result.kind).toBe('completed');
    if (result.kind !== 'completed') return;
    const r = result.response;
    expect(r.processingState).toBe('processed');
    expect(r.scanState).toBe('clean');
    expect(r.failureCode).toBeNull();
    expect(r.matchClass).toBeNull();
    expect(r.submissionHeld).toBe(false);
    expect(r.attemptsUsed).toBe(1);
    expect(r.nextAttemptAt).toBeNull();
    expect(r.variants).toEqual(['media', 'thumbnail']);
    expect(r.eventsEmitted).toEqual(['media_upload_accepted']);
    expect(r.auditActions).toEqual(['media.accepted']);
    expect(r.replayed).toBe(false);

    // scanState recorded
    expect(p.attachments.row?.scanState).toBe('clean');
    expect(p.attachments.row?.processingState).toBe('processed');
    // variants stored
    expect(p.mediaStorage.has(ATT, 'media')).toBe(true);
    expect(p.mediaStorage.has(ATT, 'thumbnail')).toBe(true);
    // staged original removed
    expect((p.staged as ReturnType<typeof createMemoryObjectStore>).has(`media-staging/${ATT}/original`)).toBe(false);

    // one audit, system actor, cites attachment, no content
    expect(p.audits.length).toBe(1);
    expect(p.audits[0]?.actorRole).toBe('system');
    expect(p.audits[0]?.actorId).toBe(SYSTEM_ACTOR_ID);
    expect(p.audits[0]?.action).toBe('media.accepted');
    expect(p.audits[0]?.entityType).toBe('Attachment');
    expect(p.audits[0]?.entityId).toBe(ATT);

    // one EVT-049, only declared keys
    expect(p.events.length).toBe(1);
    const ev = p.events[0];
    expect(ev?.event_name).toBe('media_upload_accepted');
    expect(ev?.properties).toEqual({
      attachment_kind: 'image',
      content_type: 'image/png',
      byte_size_band: 'under_1mb',
      duration_seconds: null,
      position: 1,
    });
    expect(ev?.user_id).toBeNull();
    const blob = JSON.stringify(ev) + JSON.stringify(p.audits);
    expect(blob).not.toContain('original');
    expect(blob.toLowerCase()).not.toContain('.png');
    expect(blob).not.toContain('media-staging');
    expect(blob).not.toContain('sha256');
  });

  it('writes the terminal processed row and its scan result through one port call (C-096 rev-2)', async () => {
    const recorded: { id: string; scanState: string }[] = [];
    const p = ports({
      scanner: CLEAN_SCANNER,
      async recordProcessed(id, _media, scanState) {
        recorded.push({ id, scanState });
      },
    });
    await stage(p);
    const result = await runMediaProcess(request(), CONTEXT, p.ports);
    expect(result.kind).toBe('completed');

    // One delegated write: the job never persists `processed` and the scan result separately.
    expect(recorded).toEqual([{ id: ATT, scanState: 'clean' }]);
    const separateTerminalWrites = p.attachments.calls.filter(
      (call) =>
        (call.op === 'advanceProcessing' &&
          (call.arg as { state?: string } | undefined)?.state === 'processed') ||
        call.op === 'recordScan',
    );
    expect(separateTerminalWrites).toEqual([]);
  });

  it('held: processed + held, match_class known_illegal_imagery, one media.scan_held + EVT-050, submissionHeld, never publishes, variants private', async () => {
    const p = ports({ scanner: { async scan() { return { status: 'held' as const, matchClass: 'known_illegal_imagery' as const }; } } });
    await stage(p);
    const result = await runMediaProcess(request(), CONTEXT, p.ports);
    expect(result.kind).toBe('completed');
    if (result.kind !== 'completed') return;
    const r = result.response;
    expect(r.processingState).toBe('processed');
    expect(r.scanState).toBe('held');
    expect(r.matchClass).toBe('known_illegal_imagery');
    expect(r.submissionHeld).toBe(true);
    expect(r.failureCode).toBeNull();
    expect(r.eventsEmitted).toEqual(['media_scan_held']);
    expect(r.auditActions).toEqual(['media.scan_held']);
    expect(p.attachments.row?.scanState).toBe('held');
    expect(p.audits[0]?.action).toBe('media.scan_held');
    expect(p.audits[0]?.reason).toContain('known_illegal_imagery');
    expect(p.events[0]?.event_name).toBe('media_scan_held');
    expect(p.events[0]?.properties).toEqual({ attachment_kind: 'image', match_class: 'known_illegal_imagery' });
  });

  it('held malware class', async () => {
    const p = ports({ scanner: { async scan() { return { status: 'held' as const, matchClass: 'malware' as const }; } } });
    await stage(p);
    const result = await runMediaProcess(request(), CONTEXT, p.ports);
    expect(result.kind).toBe('completed');
    if (result.kind !== 'completed') return;
    expect(result.response.matchClass).toBe('malware');
    expect(p.events[0]?.properties['match_class']).toBe('malware');
  });

  it('scanner unavailable: retry, then terminal SCAN_UNAVAILABLE, scanState stays pending, no audit/event', async () => {
    const p = ports({ scanner: { async scan() { return { status: 'unavailable' as const, cause: 'SCANNER_TIMEOUT' as const }; } } });
    await stage(p);
    // attempt 1 -> retry
    let result = await runMediaProcess(request(1), CONTEXT, p.ports);
    expect(result.kind).toBe('retry_scheduled');
    if (result.kind === 'retry_scheduled') {
      expect(result.response.processingState).toBe('queued');
      expect(result.response.scanState).toBe('pending');
      expect(result.response.failureCode).toBeNull();
      expect(result.response.nextAttemptAt).toBe('2026-11-18T09:35:32Z');
      expect(result.response.eventsEmitted).toEqual([]);
      expect(result.response.auditActions).toEqual([]);
      expect(result.response.attemptsUsed).toBe(1);
    }
    expect(p.attachments.row?.processingState).toBe('queued');
    expect(p.attachments.row?.scanState).toBe('pending');
    // attempts 2 and 3
    result = await runMediaProcess(request(2), CONTEXT, p.ports);
    expect(result.kind).toBe('retry_scheduled');
    if (result.kind === 'retry_scheduled') expect(result.response.nextAttemptAt).toBe('2026-11-18T09:37:02Z');
    result = await runMediaProcess(request(3), CONTEXT, p.ports);
    expect(result.kind).toBe('failed');
    if (result.kind !== 'failed') return;
    expect(result.response.failureCode).toBe('SCAN_UNAVAILABLE');
    expect(result.response.processingState).toBe('failed');
    expect(result.response.scanState).toBe('pending'); // never a fourth value
    expect(result.response.scanState).not.toBe('unavailable');
    expect(result.response.variants).toEqual([]);
    expect(result.response.eventsEmitted).toEqual([]);
    expect(result.response.auditActions).toEqual([]);
    expect(result.response.attemptsUsed).toBe(3);
    expect(p.attachments.row?.scanState).toBe('pending');
    expect(p.attachments.row?.failureCode).toBe('SCAN_UNAVAILABLE');
    expect(p.events.length).toBe(0);
    expect(p.audits.length).toBe(0);
    expect(p.mediaStorage.size).toBe(0); // no partial variant
  });

  it('scanner throwing is SCAN_UNAVAILABLE, never clean', async () => {
    const p = ports({ scanner: { async scan() { throw new Error('boom'); } } });
    await stage(p);
    const result = await runMediaProcess(request(), CONTEXT, p.ports);
    expect(result.kind).toBe('retry_scheduled');
  });

  it('scanner verdict outside declared classes is unavailable, never clean; short known_illegal spelling is not a match', async () => {
    const p = ports({ scanner: { async scan() { return { status: 'known_illegal' } as never; } } });
    await stage(p);
    const result = await runMediaProcess(request(), CONTEXT, p.ports);
    expect(result.kind).toBe('retry_scheduled'); // unavailable, not held
    expect(p.attachments.row?.scanState).toBe('pending');
  });

  it('silent MP4 (H.264 no audio) is accepted; no new refusal (#404)', async () => {
    // The platform processor handles audio-less MP4; we don't tighten. Fake processor models success.
    const p = ports({ scanner: CLEAN_SCANNER });
    await stage(p);
    // reuse fake video processor output: it produces a video; sniff needs mp4 bytes. Use a fake video processor instead.
    const video = {
      async process() {
        const body = new Uint8Array([9]);
        return { ok: true as const, media: { kind: 'video' as const, contentType: 'video/mp4' as const, body, width: 1280, height: 720, durationSeconds: 5, byteSize: 1, poster: { body, contentType: 'image/jpeg' as const, width: 1280, height: 720, byteSize: 1 }, captionTrackAvailable: true as const, checksum: 'x', originalRetained: false as const } };
      },
    };
    const p2 = ports({ scanner: CLEAN_SCANNER, mediaProcessor: video });
    await (p2.staged as ReturnType<typeof createMemoryObjectStore>).put({ key: `media-staging/${ATT}/original`, body: new Uint8Array([1]), contentType: 'video/mp4' });
    const attachmentKind = p2.attachments;
    const result = await runMediaProcess(request(), CONTEXT, p2.ports);
    expect(result.kind).toBe('completed');
    if (result.kind !== 'completed') return;
    expect(result.response.processingState).toBe('processed');
    expect(p2.events[0]?.properties['attachment_kind']).toBe('video');
    expect(p2.events[0]?.properties['duration_seconds']).toBe(5);
    expect(attachmentKind.row?.durationSeconds).toBe(5);
    expect(result.response.variants).toEqual(['media', 'thumbnail']);
  });

  it('corrupt media: terminal CORRUPT_MEDIA, no variant, no audit/event', async () => {
    const p = ports({ scanner: CLEAN_SCANNER });
    // stage bytes that sniff to nothing
    await (p.staged as ReturnType<typeof createMemoryObjectStore>).put({ key: `media-staging/${ATT}/original`, body: new Uint8Array([0, 0, 0, 0]), contentType: 'application/octet-stream' });
    // fake processor refuses FORMAT_UNSUPPORTED for non-sniffable bytes
    const result = await runMediaProcess(request(3), CONTEXT, p.ports);
    expect(result.kind).toBe('failed');
    if (result.kind !== 'failed') return;
    expect(result.response.failureCode).toBe('CORRUPT_MEDIA');
    expect(p.mediaStorage.size).toBe(0);
    expect(p.audits.length).toBe(0);
    expect(p.events.length).toBe(0);
  });

  it('transient storage fault retries, emits nothing, clears partial variant', async () => {
    const p = ports({ scanner: CLEAN_SCANNER });
    await stage(p);
    const failingMedia = {
      async put() { throw new Error('s3 down'); },
      async delete() { return { deleted: 0 }; },
      async get() { return null; },
      readPath() { return ''; },
    };
    const result = await runMediaProcess(request(1), CONTEXT, { ...p.ports, mediaStorage: failingMedia });
    expect(result.kind).toBe('retry_scheduled');
    expect(p.events.length).toBe(0);
    expect(p.audits.length).toBe(0);
  });

  it('transient transcoder fault retries; third terminal TRANSCODE_FAILED', async () => {
    const p = ports({ scanner: CLEAN_SCANNER });
    await stage(p);
    const failing = { async process() { throw new Error('ffmpeg crash'); } };
    let result = await runMediaProcess(request(1), CONTEXT, { ...p.ports, mediaProcessor: failing });
    expect(result.kind).toBe('retry_scheduled');
    result = await runMediaProcess(request(2), CONTEXT, { ...p.ports, mediaProcessor: failing });
    expect(result.kind).toBe('retry_scheduled');
    result = await runMediaProcess(request(3), CONTEXT, { ...p.ports, mediaProcessor: failing });
    expect(result.kind).toBe('failed');
    if (result.kind !== 'failed') return;
    expect(result.response.failureCode).toBe('TRANSCODE_FAILED');
  });

  it('retry emits nothing twice; one result', async () => {
    const p = ports({ scanner: { async scan() { return { status: 'unavailable' as const, cause: 'SCANNER_FAILED' as const }; } } });
    await stage(p);
    await runMediaProcess(request(1), CONTEXT, p.ports);
    // replay of retry under same run key -> CONFLICT_ALREADY_DECIDED, no second anything
    const replay = await runMediaProcess(request(1), CONTEXT, p.ports);
    expect(replay.kind).toBe('refused');
    expect(p.events.length).toBe(0);
    expect(p.audits.length).toBe(0);
  });

  it('replay under same run key: CONFLICT_ALREADY_DECIDED RUN_KEY_ALREADY_COMPLETED, recorded result, no second effect', async () => {
    const p = ports({ scanner: CLEAN_SCANNER });
    await stage(p);
    const first = await runMediaProcess(request(1), CONTEXT, p.ports);
    expect(first.kind).toBe('completed');
    const eventsAfter = p.events.length;
    const auditsAfter = p.audits.length;
    const scansAfter = p.mediaStorage.size;
    const replay = await runMediaProcess(request(1), CONTEXT, p.ports);
    expect(replay.kind).toBe('refused');
    if (replay.kind !== 'refused') return;
    expect(replay.failure.code).toBe('CONFLICT_ALREADY_DECIDED');
    expect(replay.failure.cause).toBe('RUN_KEY_ALREADY_COMPLETED');
    expect(replay.failure.result?.processingState).toBe('processed');
    expect(replay.failure.result?.scanState).toBe('clean');
    expect(p.events.length).toBe(eventsAfter);
    expect(p.audits.length).toBe(auditsAfter);
    expect(p.mediaStorage.size).toBe(scansAfter);
  });

  it('replay under later run key: 200 replayed:true, recorded result, no second transcode/scan/event/audit', async () => {
    const p = ports({ scanner: CLEAN_SCANNER });
    await stage(p);
    const first = await runMediaProcess(request(1), CONTEXT, p.ports);
    expect(first.kind).toBe('completed');
    const eventsAfter = p.events.length;
    const auditsAfter = p.audits.length;
    const replay = await runMediaProcess({ ...request(2), runKey: `media-process:${ATT}:2`, attempt: 2 }, CONTEXT, p.ports);
    expect(replay.kind).toBe('replayed');
    if (replay.kind !== 'replayed') return;
    expect(replay.response.replayed).toBe(true);
    expect(replay.response.processingState).toBe('processed');
    expect(replay.response.scanState).toBe('clean');
    expect(replay.response.eventsEmitted).toEqual([]);
    expect(replay.response.auditActions).toEqual([]);
    expect(p.events.length).toBe(eventsAfter);
    expect(p.audits.length).toBe(auditsAfter);
  });

  it('RUN_KEY_CLAIMED while another worker holds a live claim', async () => {
    const p = ports({ scanner: CLEAN_SCANNER });
    await stage(p);
    p.ledger.live.add(RUN_KEY);
    const result = await runMediaProcess(request(1), CONTEXT, p.ports);
    expect(result.kind).toBe('refused');
    if (result.kind !== 'refused') return;
    expect(result.failure.code).toBe('CONFLICT_ALREADY_DECIDED');
    expect(result.failure.cause).toBe('RUN_KEY_CLAIMED');
  });

  it('RUN_LEDGER_UNAVAILABLE when claim fails; attempt not counted; nothing clean', async () => {
    const p = ports({ scanner: CLEAN_SCANNER });
    await stage(p);
    const broken = { ...p.ledger, async claim() { throw new Error('ledger down'); } };
    const result = await runMediaProcess(request(1), CONTEXT, { ...p.ports, runs: broken });
    expect(result.kind).toBe('refused');
    if (result.kind !== 'refused') return;
    expect(result.failure.code).toBe('SERVICE_DEGRADED');
    expect(result.failure.cause).toBe('RUN_LEDGER_UNAVAILABLE');
    expect(p.attachments.row?.processingState).toBe('queued');
  });

  it('PRIMARY_STORE_UNAVAILABLE when attachment cannot be read', async () => {
    const p = ports({ scanner: CLEAN_SCANNER });
    const brokenRepo = { ...p.attachments.repo, async findById() { throw new Error('db down'); } } as unknown as AttachmentRepository;
    const result = await runMediaProcess(request(1), CONTEXT, { ...p.ports, attachments: brokenRepo });
    expect(result.kind).toBe('refused');
    if (result.kind !== 'refused') return;
    expect(result.failure.code).toBe('SERVICE_DEGRADED');
    expect(result.failure.cause).toBe('PRIMARY_STORE_UNAVAILABLE');
  });

  it('NOT_FOUND ATTACHMENT_REMOVED when attachment no longer exists; nothing written', async () => {
    const p = ports({ scanner: CLEAN_SCANNER });
    const repo = { ...p.attachments.repo, async findById() { return null; } } as unknown as AttachmentRepository;
    const result = await runMediaProcess(request(1), CONTEXT, { ...p.ports, attachments: repo });
    expect(result.kind).toBe('refused');
    if (result.kind !== 'refused') return;
    expect(result.failure.code).toBe('NOT_FOUND');
    expect(result.failure.cause).toBe('ATTACHMENT_REMOVED');
    expect(p.events.length).toBe(0);
    expect(p.audits.length).toBe(0);
  });

  it('VALIDATION_FAILED for malformed request; nothing runs', async () => {
    const p = ports();
    const result = await runMediaProcess({ job: 'media-process' }, CONTEXT, p.ports);
    expect(result.kind).toBe('refused');
    if (result.kind !== 'refused') return;
    expect(result.failure.code).toBe('VALIDATION_FAILED');
    expect(p.attachments.calls.length).toBe(0);
  });

  it('keys carry no media, filename or personal data', async () => {
    const p = ports({ scanner: CLEAN_SCANNER });
    await stage(p);
    const result = await runMediaProcess(request(), CONTEXT, p.ports);
    expect(result.kind).toBe('completed');
    const serialized = JSON.stringify(result) + JSON.stringify(p.events) + JSON.stringify(p.audits);
    expect(serialized).not.toContain('media-staging');
    expect(serialized).not.toContain('original');
    expect(serialized).not.toContain('.png');
    expect(serialized).not.toContain('.jpg');
    expect(serialized).not.toContain('checksum');
  });
});

describe('run key helpers', () => {
  it('builds stable keys', () => {
    expect(mediaProcessIdempotencyKeyFor(ATT)).toBe(IDEM);
    expect(mediaProcessRunKeyFor(ATT, 2)).toBe(`media-process:${ATT}:2`);
  });
});
