/**
 * The booted worker consumes the `media-process` queue (`C-096`, `FEAT-015`, `NFR-030`, `NFR-047`,
 * `EVT-049`, `EVT-050`, `C-090`).
 *
 * This is the end-to-end proof the queue consumer is wired into the process, not only its sweep: a
 * real upload record and its staged bytes are written to the disposable database and the in-memory
 * object store exactly as `C-094` writes them, `startWorker` boots, and the running consumer — with no
 * manual call and no scheduler tick — drains the item to `processed`+`clean` with one `media.accepted`
 * and one EVT-049. A scan match reaches `processed`+`held` with one `media.scan_held` and one EVT-050,
 * leaving the media private. An unreachable scanner retries on the contract's 30-second and 2-minute
 * spacing and then fails to `failed`+`SCAN_UNAVAILABLE` with `scanState` still `pending`, no stored
 * variant and no analytics event: nothing publishes unscanned.
 *
 * The suite skips when no `DATABASE_URL` is configured, exactly as the other wired-worker suites do.
 */
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';

import {
  createAttachmentRepository,
  createDatabase,
  createSubmissionDraftRepository,
  type DatabaseHandle,
} from '@odp/db';
import type { Platform } from '@odp/platform';
import {
  createDeterministicIds,
  createFakeContentSafetyScanner,
  createFakeMediaProcessor,
  createFixedClock,
  createMemoryMediaStore,
  createMemoryObjectStore,
} from '@odp/platform/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startWorker, type RunningWorker } from '../src/main.ts';
import { createJsonLogger } from '../src/runtime/log.ts';
import { createIdempotencyRunLedger } from '../src/runtime/runs.ts';
import type { MediaProcessResponse } from '../src/jobs/media-processing/index.ts';

const NOW = '2026-11-18T09:36:02Z';
const LATER = '2026-11-18T10:00:00Z';
const DRAFT = 'sdr_01J9Z7C5E7G9J1L3N5P7Q9R1ST';
const ATT_CLEAN = 'att_01J9ZP1Q3R5S7T9V1W3X5Y7ZA';
const ATT_HELD = 'att_01J9ZP2R4S6T8V1W3X5Y7Z9AB';
const ATT_UNAVAILABLE = 'att_01J9ZP3S5T7V9W1X3Y5Z7AB2C';

/** The migrations the disposable database is built from, in journal order. */
const MIGRATIONS = new URL('../../../packages/db/drizzle/', import.meta.url);

/** The repository `.env` a local run reads when the process environment has no database. */
const LOCAL_ENV = new URL('../../../.env', import.meta.url);

/** Either an instant or a function that reads one, so a step can wait without sleeping blindly. */
type Until = () => boolean | Promise<boolean>;

/** Reads `DATABASE_URL` from the process or, locally, from the git-ignored development file. */
async function resolveDatabaseUrl(): Promise<string | null> {
  const fromProcess = process.env['DATABASE_URL'];
  if (fromProcess !== undefined && fromProcess !== '') return fromProcess;
  try {
    const contents = await readFile(LOCAL_ENV, 'utf8');
    for (const line of contents.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('DATABASE_URL=')) continue;
      return trimmed.slice('DATABASE_URL='.length);
    }
  } catch {
    return null;
  }
  return null;
}

/** The same connection string against another database on the same server. */
function withDatabase(connectionString: string, name: string): string {
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  return url.toString();
}

/** A PNG header the fake processor sniffs as an image, with one marker byte per fixture. */
function png(marker: number): Uint8Array {
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, marker]);
}

/** The opaque checksum `C-094` stores for received bytes. */
function checksumOf(body: Uint8Array): string {
  return createHash('sha256').update(body).digest('hex');
}

/** The checksum of the bytes the fake processor derives from a staged download. */
function processedChecksum(staged: Uint8Array): string {
  return checksumOf(new TextEncoder().encode(`image:${checksumOf(staged)}`));
}

/** Waits for a condition the running process reaches, rather than assuming a fixed delay. */
async function waitFor(until: Until, label: string, timeoutMs = 20_000): Promise<void> {
  const started = Date.now();
  while (!(await until())) {
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${label}`);
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 25);
    });
  }
}

const databaseUrl = await resolveDatabaseUrl();

describe.skipIf(databaseUrl === null)('the booted worker consumes media-process (C-096)', () => {
  let handle: DatabaseHandle;
  let serverUrl = '';
  let databaseName = '';
  let worker: RunningWorker | null = null;

  const clock = createFixedClock(NOW);
  const identifiers = createDeterministicIds();
  const staged = createMemoryObjectStore();
  const media = createMemoryMediaStore();
  const scanner = createFakeContentSafetyScanner();

  beforeAll(async () => {
    const base = await resolveDatabaseUrl();
    if (base === null) throw new Error('DATABASE_URL disappeared before the suite started');
    serverUrl = base;
    databaseName = `odp_media_queue_${String(process.pid)}_${String(Date.now())}`;

    const admin = createDatabase({
      connectionString: withDatabase(serverUrl, 'postgres'),
      applicationName: 'odp-worker-test',
    });
    try {
      await admin.pool.query(`create database "${databaseName}"`);
    } finally {
      await admin.close();
    }

    handle = createDatabase({
      connectionString: withDatabase(serverUrl, databaseName),
      applicationName: 'odp-worker-test',
    });

    const files = (await readdir(MIGRATIONS)).filter((file) => file.endsWith('.sql')).sort((a, b) => a.localeCompare(b));
    for (const file of files) {
      const sql = await readFile(new URL(file, MIGRATIONS), 'utf8');
      await handle.pool.query(sql);
    }

    // A draft is the parent `C-094` accepts an upload against; the attachment rows are created by the
    // same repository the upload route calls, so the queue sees the production row shape.
    await createSubmissionDraftRepository(handle.db).create({
      id: DRAFT,
      wardStatus: 'unresolved',
      status: 'draft',
      createdAt: NOW,
      updatedAt: NOW,
      expiresAt: LATER,
    });

    const cleanBytes = png(1);
    const heldBytes = png(2);
    const unavailableBytes = png(3);
    scanner.setVerdict(processedChecksum(cleanBytes), { status: 'clean' });
    scanner.setVerdict(processedChecksum(heldBytes), { status: 'held', matchClass: 'known_illegal_imagery' });
    // The third checksum is deliberately unscripted: the fake answers `unavailable`, never `clean`.

    const repository = createAttachmentRepository(handle.db);
    let position = 1;
    for (const [id, body] of [
      [ATT_CLEAN, cleanBytes],
      [ATT_HELD, heldBytes],
      [ATT_UNAVAILABLE, unavailableBytes],
    ] as const) {
      await repository.create({
        id,
        parent: { draftId: DRAFT },
        kind: 'image',
        contentType: 'image/png',
        byteSize: body.byteLength,
        width: 1280,
        height: 720,
        position,
        storageReference: `media-staging/${id}/original`,
        checksum: checksumOf(body),
        createdAt: NOW,
      });
      await staged.put({
        key: `media-staging/${id}/original`,
        body,
        contentType: 'image/png',
      });
      position += 1;
    }

    const platform = {
      config: {},
      clock,
      ids: identifiers,
      sms: {},
      storage: staged,
      mediaStorage: media,
      mediaProcessor: createFakeMediaProcessor(),
      contentSafetyScanner: scanner,
      cache: {},
      cacheInvalidation: { async invalidate() { return { generation: 1 }; } },
      featureFlags: {},
      sessions: {},
      async close() {
        // The doubles hold nothing to release.
      },
    } as unknown as Platform;

    worker = await startWorker(
      {
        port: 0,
        host: '127.0.0.1',
        databaseUrl: withDatabase(serverUrl, databaseName),
        graceMs: 5_000,
        platform: {} as never,
      },
      {
        logger: createJsonLogger({ sink: { write() {} } }),
        platform,
        database: handle,
        exit: () => undefined,
        mediaQueuePollIntervalMs: 25,
      },
    );
  }, 180_000);

  afterAll(async () => {
    // `stop` closes the database handle the worker holds; a fresh admin connection drops the database.
    await worker?.stop('test-finished');
    if (worker === null) await handle?.close();
    if (databaseName === '' || serverUrl === '') return;
    const admin = createDatabase({
      connectionString: withDatabase(serverUrl, 'postgres'),
      applicationName: 'odp-worker-test',
    });
    try {
      await admin.pool.query(`drop database if exists "${databaseName}" with (force)`);
    } finally {
      await admin.close();
    }
  }, 60_000);

  /** How many attempts the run ledger records for one attachment. */
  async function completedAttempts(attachmentId: string): Promise<number> {
    const rows = await handle.pool.query<{ n: number }>(
      `select count(*)::int as n from idempotency_record where scope = 'worker.job' and state = 'completed' and key like $1`,
      [`media-process:${attachmentId}:%`],
    );
    return rows.rows[0]?.n ?? 0;
  }

  /** Whether the terminal result is recorded under the attachment's stable idempotency key. */
  async function recordedTerminal(attachmentId: string): Promise<boolean> {
    const rows = await handle.pool.query<{ n: number }>(
      `select count(*)::int as n from idempotency_record where scope = 'worker.job' and state = 'completed' and key = $1`,
      [`media-process:${attachmentId}`],
    );
    return (rows.rows[0]?.n ?? 0) === 1;
  }

  it('processes a real upload to processed+clean with one media.accepted and one EVT-049', async () => {
    const repository = createAttachmentRepository(handle.db);
    // The row reaches `processed`+`clean` before the audit append and the event; wait for the run
    // ledger's terminal record, which the job writes after both (`C-096` step 8).
    await waitFor(() => recordedTerminal(ATT_CLEAN), 'the clean upload to complete');

    const row = await repository.findById(ATT_CLEAN);
    expect(row?.processingState).toBe('processed');
    expect(row?.scanState).toBe('clean');
    expect(row?.failureCode).toBeUndefined();

    // The processed variants are stored and the staged original is not retained.
    expect(media.has(ATT_CLEAN, 'media')).toBe(true);
    expect(media.has(ATT_CLEAN, 'thumbnail')).toBe(true);
    expect(staged.has(`media-staging/${ATT_CLEAN}/original`)).toBe(false);

    const events = await handle.pool.query<{ event_name: string; n: number }>(
      `select event_name, count(*)::int as n from analytics_event group by event_name order by event_name`,
    );
    expect(events.rows).toContainEqual({ event_name: 'media_upload_accepted', n: 1 });

    const audits = await handle.pool.query<{ action: string; actor_role: string }>(
      `select action, actor_role from audit_event where entity_id = $1`,
      [ATT_CLEAN],
    );
    expect(audits.rows).toEqual([{ action: 'media.accepted', actor_role: 'system' }]);
  }, 30_000);

  it('a scan match reaches processed+held with EVT-050 and stores nothing public', async () => {
    const repository = createAttachmentRepository(handle.db);
    await waitFor(() => recordedTerminal(ATT_HELD), 'the matched upload to complete');

    const row = await repository.findById(ATT_HELD);
    expect(row?.processingState).toBe('processed');
    expect(row?.scanState).toBe('held');
    expect(staged.has(`media-staging/${ATT_HELD}/original`)).toBe(false);

    const events = await handle.pool.query<{ event_name: string; n: number }>(
      `select event_name, count(*)::int as n from analytics_event group by event_name order by event_name`,
    );
    expect(events.rows).toContainEqual({ event_name: 'media_scan_held', n: 1 });

    const audits = await handle.pool.query<{ action: string }>(
      `select action from audit_event where entity_id = $1`,
      [ATT_HELD],
    );
    expect(audits.rows).toEqual([{ action: 'media.scan_held' }]);
  }, 30_000);

  it('an unreachable scanner waits 30s then 2min and ends failed+SCAN_UNAVAILABLE, never clean', async () => {
    const repository = createAttachmentRepository(handle.db);

    await waitFor(async () => (await completedAttempts(ATT_UNAVAILABLE)) >= 1, 'the first scan attempt');
    const waiting = await repository.findById(ATT_UNAVAILABLE);
    expect(waiting?.processingState).toBe('queued');
    expect(waiting?.scanState).toBe('pending');

    // The first retry is due 30 seconds after the first failure; advance the injected clock to it.
    clock.advance(31_000);
    await waitFor(async () => (await completedAttempts(ATT_UNAVAILABLE)) >= 2, 'the second scan attempt');

    // The second retry is due 2 minutes later.
    clock.advance(121_000);
    await waitFor(() => recordedTerminal(ATT_UNAVAILABLE), 'the third attempt to fail terminally');

    const row = await repository.findById(ATT_UNAVAILABLE);
    expect(row?.processingState).toBe('failed');
    expect(row?.failureCode).toBe('SCAN_UNAVAILABLE');
    // `unavailable` is a job outcome, never a stored scan state (`C-096`).
    expect(row?.scanState).toBe('pending');
    // A terminal failure retains no stored variant and no staged original.
    expect(media.has(ATT_UNAVAILABLE, 'media')).toBe(false);
    expect(media.has(ATT_UNAVAILABLE, 'thumbnail')).toBe(false);
    expect(staged.has(`media-staging/${ATT_UNAVAILABLE}/original`)).toBe(false);

    // A terminal failure emits no analytics event and appends no audit entry (`C-096`).
    const events = await handle.pool.query<{ n: number }>(
      `select count(*)::int as n from analytics_event where event_name not in ('media_upload_accepted', 'media_scan_held')`,
    );
    expect(events.rows[0]?.n).toBe(0);
    const audits = await handle.pool.query<{ n: number }>(
      `select count(*)::int as n from audit_event where entity_id = $1`,
      [ATT_UNAVAILABLE],
    );
    expect(audits.rows[0]?.n).toBe(0);
  }, 40_000);

  it('records the stable idempotency key once and leaves the ledgers readable', async () => {
    const runs = createIdempotencyRunLedger<MediaProcessResponse>({ database: handle });
    await expect(runs.read(`media-process:${ATT_CLEAN}`)).resolves.not.toBeNull();
    await expect(runs.read(`media-process:${ATT_HELD}`)).resolves.not.toBeNull();
    const recorded = await runs.read(`media-process:${ATT_UNAVAILABLE}`);
    expect(recorded?.response.outcome).toBe('failed');
  });
});
