/**
 * The continuous `media-process` queue consumer (`C-096`, `FEAT-015`, `NFR-030`, `EVT-049`).
 *
 * The queue item is delivered per accepted attachment and is not a scheduled tick. These cases prove
 * the consumer drains `queued` items without the scheduler, respects the recorded `nextAttemptAt`
 * between bounded retries, survives a failed pass, and waits for the item in flight on shutdown.
 */
import { describe, expect, it } from 'vitest';
import type { AttachmentQueueItem, DatabaseHandle } from '@odp/db';
import { createFixedClock } from '@odp/platform/testing';

import {
  mediaProcessRunKeyFor,
  type MediaProcessRequest,
  type MediaProcessResponse,
} from '../src/jobs/media-processing/index.ts';
import {
  createMediaProcessConsumer,
  drainMediaProcessingQueue,
  type MediaProcessQueueDeps,
  type MediaQueueRunLedger,
} from '../src/runtime/media-queue.ts';

const NOW = '2026-11-18T09:36:02Z';
const ATT_A = 'att_01J9ZP1Q3R5S7T9V1W3X5Y7ZA';
const ATT_B = 'att_01J9ZP2R4S6T8V1W3X5Y7Z9AB';
const DRAFT = 'sdr_01J9Z7C5E7G9J1L3N5P7Q9R1ST';

/** One narrow queue read, as `@odp/db` returns it. */
function queueItem(attachmentId: string, createdAt = NOW): AttachmentQueueItem {
  return {
    attachmentId,
    parent: { draftId: DRAFT },
    kind: 'image',
    contentType: 'image/jpeg',
    storageReference: `media-staging/${attachmentId}/original`,
    processingState: 'queued',
    createdAt,
  };
}

/** A database whose ledger read answers one attempt count. */
function attemptDatabase(count: () => number): DatabaseHandle {
  return {
    pool: {
      async query() {
        return { rows: [{ n: count() }] };
      },
    },
  } as unknown as DatabaseHandle;
}

/** A run ledger, read only for the retry spacing. */
function runLedger(
  entries: Readonly<Record<string, MediaProcessResponse>> = {},
): MediaQueueRunLedger & { set(key: string, response: MediaProcessResponse): void } {
  const completed = new Map(Object.entries(entries));
  return {
    async read(key) {
      const response = completed.get(key);
      return response === undefined ? null : { response };
    },
    set(key, response) {
      completed.set(key, response);
    },
  };
}

/** A recorded transient result with its `C-096` next attempt. */
function retryResult(attachmentId: string, attempt: number, nextAttemptAt: string): MediaProcessResponse {
  return {
    job: 'media-process',
    runKey: mediaProcessRunKeyFor(attachmentId, attempt),
    idempotencyKey: `media-process:${attachmentId}`,
    attachmentId,
    outcome: 'retry_scheduled',
    replayed: false,
    processingState: 'queued',
    scanState: 'pending',
    failureCode: null,
    matchClass: null,
    submissionHeld: false,
    attemptsUsed: attempt,
    nextAttemptAt,
    variants: [],
    eventsEmitted: [],
    auditActions: [],
    durationMs: 10,
  };
}

/** Waits for a predicate, so a loop test does not depend on a fixed delay. */
async function waitFor(predicate: () => boolean, timeoutMs = 2_000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('the consumer did not reach the expected state');
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 5);
    });
  }
}

/** A queue whose pending items a dispatch consumes, so the loop reaches an empty pass. */
function mutableQueue(items: AttachmentQueueItem[]) {
  return {
    async listAwaitingProcessing() {
      return items.map((item) => ({ ...item }));
    },
    take(attachmentId: string) {
      const index = items.findIndex((item) => item.attachmentId === attachmentId);
      if (index !== -1) items.splice(index, 1);
    },
    get size() {
      return items.length;
    },
  };
}

/** The deps one pass needs, with only the fields the consumer reads. */
function queueDeps(overrides: Partial<MediaProcessQueueDeps> & Pick<MediaProcessQueueDeps, 'dispatch'>): MediaProcessQueueDeps {
  return {
    attachments: { async listAwaitingProcessing() { return []; } } as unknown as MediaProcessQueueDeps['attachments'],
    database: attemptDatabase(() => 0),
    clock: createFixedClock(NOW),
    runs: runLedger(),
    ...overrides,
  };
}

describe('media-process queue consumer (C-096)', () => {
  it('drains queued attachments without the scheduler, building the queue item keys', async () => {
    const items = [queueItem(ATT_A), queueItem(ATT_B)];
    const queue = mutableQueue(items);
    const dispatched: MediaProcessRequest[] = [];
    const consumer = createMediaProcessConsumer(
      queueDeps({
        attachments: queue as unknown as MediaProcessQueueDeps['attachments'],
        dispatch: async (request) => {
          dispatched.push(request);
          queue.take(request.attachmentId);
        },
      }),
      { pollIntervalMs: 5 },
    );

    consumer.start();
    await waitFor(() => dispatched.length === 2);
    await consumer.stop();

    expect(dispatched.map((request) => request.attachmentId)).toEqual([ATT_A, ATT_B]);
    expect(dispatched.map((request) => request.runKey)).toEqual([
      mediaProcessRunKeyFor(ATT_A, 1),
      mediaProcessRunKeyFor(ATT_B, 1),
    ]);
    expect(dispatched[0]?.idempotencyKey).toBe(`media-process:${ATT_A}`);
    expect(dispatched[0]?.parent).toEqual({ kind: 'draft', id: DRAFT });
    expect(dispatched[0]?.job).toBe('media-process');
    expect(queue.size).toBe(0);
  });

  it('waits for the recorded nextAttemptAt before the next bounded retry (30s, then 2min)', async () => {
    const clock = createFixedClock(NOW);
    const queue = mutableQueue([queueItem(ATT_A)]);
    const ledger = runLedger({
      [mediaProcessRunKeyFor(ATT_A, 1)]: retryResult(ATT_A, 1, '2026-11-18T09:36:32Z'),
    });
    const dispatched: MediaProcessRequest[] = [];
    const consumer = createMediaProcessConsumer(
      queueDeps({
        attachments: queue as unknown as MediaProcessQueueDeps['attachments'],
        database: attemptDatabase(() => 1),
        clock,
        runs: ledger,
        dispatch: async (request) => {
          dispatched.push(request);
          queue.take(request.attachmentId);
        },
      }),
      { pollIntervalMs: 5 },
    );

    consumer.start();
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 40);
    });
    expect(dispatched).toHaveLength(0);

    // The first retry is due at 09:36:32Z; before then the item must not burn its second attempt.
    clock.advance(31_000);
    await waitFor(() => dispatched.length === 1);
    await consumer.stop();

    expect(dispatched[0]?.attempt).toBe(2);
    expect(dispatched[0]?.runKey).toBe(mediaProcessRunKeyFor(ATT_A, 2));
  });

  it('a failed pass is logged and does not stop the consumer', async () => {
    const queue = mutableQueue([queueItem(ATT_A)]);
    let attempts = 0;
    const consumer = createMediaProcessConsumer(
      queueDeps({
        attachments: queue as unknown as MediaProcessQueueDeps['attachments'],
        dispatch: async () => {
          attempts += 1;
          if (attempts === 1) throw new Error('a wiring defect in one item');
          queue.take(ATT_A);
        },
      }),
      { pollIntervalMs: 5 },
    );

    consumer.start();
    await waitFor(() => attempts >= 2);
    await consumer.stop();

    expect(attempts).toBe(2);
    expect(queue.size).toBe(0);
  });

  it('shutdown waits for the item in flight and starts no second pass', async () => {
    let started = false;
    const gate: { release?: () => void } = {};
    let calls = 0;
    const consumer = createMediaProcessConsumer(
      queueDeps({
        attachments: {
          async listAwaitingProcessing() {
            return [queueItem(ATT_A)];
          },
        } as unknown as MediaProcessQueueDeps['attachments'],
        dispatch: async () => {
          calls += 1;
          started = true;
          await new Promise<void>((resolve) => {
            gate.release = resolve;
          });
        },
      }),
      { pollIntervalMs: 5 },
    );

    consumer.start();
    await waitFor(() => started);

    let stopped = false;
    const stopping = consumer.stop().then(() => {
      stopped = true;
    });
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 20);
    });
    expect(stopped).toBe(false);

    gate.release?.();
    await stopping;
    expect(calls).toBe(1);
  });

  it('a direct pass claims at most the page size and returns how many it dispatched', async () => {
    const dispatched: MediaProcessRequest[] = [];
    const deps = queueDeps({
      attachments: {
        async listAwaitingProcessing(read: { readonly limit: number }) {
          return [queueItem(ATT_A), queueItem(ATT_B)].slice(0, read.limit);
        },
      } as unknown as MediaProcessQueueDeps['attachments'],
      dispatch: async (request) => {
        dispatched.push(request);
      },
    });

    await expect(drainMediaProcessingQueue(deps, 1)).resolves.toBe(1);
    expect(dispatched).toHaveLength(1);
  });
});
