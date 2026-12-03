/**
 * The media-process queue transport, consumer and reconciliation reads (`C-096`, `#425`, `#426`).
 *
 * The queue is the `Attachment` table `@odp/db` exposes; no message broker is invented. `media-process`
 * items are `queued` attachments drained oldest first by the continuous consumer this module owns; the
 * reconciliation sweep reads in-flight `processing` rows and compares each row's latest claim in the
 * run ledger against the thirty-minute window. The worker writes no SQL itself; this runtime adapter
 * owns the one read over the durable idempotency store, exactly as `runtime/runs.ts` already does for
 * the ledger.
 *
 * The consumer is a long-lived loop beside the scheduler, not a scheduled tick: `C-096` delivers one
 * item per accepted attachment, continuously. It stops claiming when the process drains, and a failed
 * pass or a throw from one item is logged and retried on the next pass rather than ending the loop.
 * A transient failure's `nextAttemptAt` gates the next attempt, so the bounded retry keeps the
 * contract's 30-second and 2-minute spacing instead of burning all three attempts in one burst.
 *
 * Nothing here reads or logs media content, a filename, a storage reference, a checksum, alt text, a
 * caption or any personal data; the projection `@odp/db` returns is narrow.
 */
import type { AttachmentParent, AttachmentRepository, DatabaseHandle } from '@odp/db';
import type { ClockPort } from '@odp/domain';

import {
  MEDIA_PROCESS_JOB,
  MEDIA_PROCESS_MAX_ATTEMPTS,
  mediaProcessIdempotencyKeyFor,
  mediaProcessRunKeyFor,
  type MediaProcessParent,
  type MediaProcessRequest,
  type MediaProcessResponse,
} from '../jobs/media-processing/index.ts';
import type { Logger } from './log.ts';

/** The scope the worker run ledger claims under (`runtime/runs.ts` `RUN_LEDGER_SCOPE`). */
export const RUN_LEDGER_SCOPE = 'worker.job';

/** The `media-process` run-key prefix. */
const RUN_KEY_PREFIX = 'media-process:';

/** A media-process run key. */
export const RUN_KEY_PATTERN = /^media-process:att_[0-9A-Z]{4,26}:[1-3]$/;

/** Reads latest-claim time for a key set. */
const LATEST_CLAIM =
  'select max(created_at) as at from idempotency_record where scope = $1 and key like $2';

/** Counts media-process attempts for one attachment. */
const ATTEMPT_COUNT =
  "select count(*)::int as n from idempotency_record where scope = $1 and key like $2 and key ~ '^media-process:att_[0-9A-Z]{4,26}:[1-3]$'";

/** Normalises a stored instant to `C-001`. */
function iso(value: unknown): string | null {
  if (typeof value !== 'string' && !(value instanceof Date)) return null;
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** Escapes a `LIKE` pattern. */
function likeEscape(value: string): string {
  return value.replace(/[\\%_]/g, (m) => `\\${m}`);
}

/** The reconciliation reads over the durable run ledger. */
export interface MediaSweepRunLedger {
  attemptUsed(attachmentId: string): Promise<number>;
  lastClaimAt(attachmentId: string): Promise<string | null>;
  lastStage(attachmentId: string): Promise<'processing' | 'scan' | null>;
}

/** Build reconciliation reads over the durable run ledger. */
export function createMediaSweepRunLedger(database: DatabaseHandle): MediaSweepRunLedger {
  return {
    async attemptUsed(attachmentId) {
      const like = `${likeEscape(RUN_KEY_PREFIX + attachmentId)}:%`;
      const rows = await database.pool.query<{ n: number }>(ATTEMPT_COUNT, [RUN_LEDGER_SCOPE, like]);
      return rows.rows[0]?.n ?? 0;
    },

    async lastClaimAt(attachmentId) {
      const like = `${likeEscape(RUN_KEY_PREFIX + attachmentId)}:%`;
      const rows = await database.pool.query<{ at: unknown }>(LATEST_CLAIM, [RUN_LEDGER_SCOPE, like]);
      return iso(rows.rows[0]?.at);
    },

    async lastStage() {
      // No stage column; a stuck `processing` row's last observed stage is `processing`. A scanner
      // that never answered maps to `SCAN_UNAVAILABLE` in the job itself; the sweep cannot see it.
      return 'processing';
    },
  };
}

/** Determines the next attempt number for an attachment from the durable ledger. */
export async function nextAttemptFor(database: DatabaseHandle, attachmentId: string): Promise<number> {
  const used = await createMediaSweepRunLedger(database).attemptUsed(attachmentId);
  return Math.min(used + 1, MEDIA_PROCESS_MAX_ATTEMPTS);
}

/** The parent kind `@odp/db` reports, mapped to `C-096`. */
function parentOf(item: AttachmentParent): MediaProcessParent {
  if ('submissionId' in item && item.submissionId !== undefined) return { kind: 'submission', id: item.submissionId };
  if ('draftId' in item && item.draftId !== undefined) return { kind: 'draft', id: item.draftId };
  return { kind: 'draft', id: '' };
}

/** Reads the recorded result of a run key, for the retry spacing `C-096` states. */
export interface MediaQueueRunLedger {
  read(runKey: string): Promise<{ readonly response: MediaProcessResponse } | null>;
}

/** What the queue transport needs. */
export interface MediaProcessQueueDeps {
  readonly attachments: AttachmentRepository;
  readonly database: DatabaseHandle;
  readonly clock: ClockPort;
  /** The run ledger, read only to respect a recorded `nextAttemptAt`. */
  readonly runs: MediaQueueRunLedger;
  /** Dispatch one built `media-process` request. */
  dispatch(request: MediaProcessRequest): Promise<void>;
}

/** How often an idle consumer looks for new queue items. */
export const MEDIA_QUEUE_POLL_INTERVAL_MS = 1_000;

/** How many queue items one pass claims. */
export const MEDIA_QUEUE_BATCH_SIZE = 25;

/**
 * Whether a requeued item's recorded `nextAttemptAt` is still in the future.
 *
 * `C-096` spaces the two transient retries at 30 seconds and 2 minutes. A completed attempt recorded
 * `retry_scheduled` with that instant; until it passes, the item waits instead of burning its next
 * attempt immediately. A missing record (a stalled attempt the sweep reclaimed, or a claim that never
 * completed) is not deferred.
 *
 * @param deps - The queue dependencies, whose ledger and clock decide the spacing.
 * @param attachmentId - The item being considered.
 * @param attempt - The attempt the next dispatch would use, counting from 1.
 * @param nowMs - The consumer's current instant.
 */
async function retryNotDue(
  deps: MediaProcessQueueDeps,
  attachmentId: string,
  attempt: number,
  nowMs: number,
): Promise<boolean> {
  if (attempt <= 1) return false;
  let prior: { readonly response: MediaProcessResponse } | null;
  try {
    prior = await deps.runs.read(mediaProcessRunKeyFor(attachmentId, attempt - 1));
  } catch {
    // A ledger that cannot be read is not a reason to hold the item; the job's own claim will refuse
    // a live one, and the sweep reclaims a stalled attempt.
    return false;
  }
  const next = prior?.response.nextAttemptAt ?? null;
  if (next === null) return false;
  const due = Date.parse(next);
  return Number.isFinite(due) && due > nowMs;
}

/**
 * Drain `queued` attachments oldest first, building `C-096` requests with the correct next attempt
 * and stable idempotency key, and dispatching each. No run time is defined here; the continuous
 * consumer below calls it, and the scheduler never does.
 *
 * @param deps - The repository, database, ledger, clock and dispatch sink.
 * @param limit - How many items to take this pass.
 * @returns How many items were dispatched.
 */
export async function drainMediaProcessingQueue(deps: MediaProcessQueueDeps, limit = MEDIA_QUEUE_BATCH_SIZE): Promise<number> {
  const items = await deps.attachments.listAwaitingProcessing({ limit });
  const dequeuedAt = deps.clock.now().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const nowMs = deps.clock.now().getTime();
  let dispatched = 0;

  for (const item of items) {
    // Only narrow, non-personal queue fields are read; nothing is logged.
    const attempt = await nextAttemptFor(deps.database, item.attachmentId).catch(() => 1);
    if (await retryNotDue(deps, item.attachmentId, attempt, nowMs)) continue;

    const request: MediaProcessRequest = {
      job: MEDIA_PROCESS_JOB,
      runKey: mediaProcessRunKeyFor(item.attachmentId, attempt),
      idempotencyKey: mediaProcessIdempotencyKeyFor(item.attachmentId),
      attachmentId: item.attachmentId,
      parent: parentOf(item.parent),
      attempt,
      dequeuedAt,
    };
    await deps.dispatch(request);
    dispatched += 1;
  }

  return dispatched;
}

/** The consumer's knobs. */
export interface MediaProcessConsumerOptions {
  /** How long an idle pass waits before looking again. */
  readonly pollIntervalMs?: number;
  /** How many items one pass takes. */
  readonly batchSize?: number;
  /** Where a failed pass is reported; never content, only the job name and the error. */
  readonly logger?: Pick<Logger, 'info' | 'error'>;
  /** True once the process is draining: no new item is claimed and the loop ends. */
  readonly isDraining?: () => boolean;
  /** Test seam for the wait between passes. */
  readonly sleep?: (milliseconds: number) => Promise<void>;
}

/** The continuous `media-process` queue consumer. */
export interface MediaProcessConsumer {
  /** Starts the loop. Calling it twice is harmless. */
  start(): void;
  /** Stops claiming, waits for the pass in flight, and resolves. Safe to call twice. */
  stop(): Promise<void>;
  /** Runs one pass now; a test drives this instead of waiting for the loop. */
  runOnce(): Promise<number>;
}

/**
 * Create the continuous queue consumer `C-096` names as the `media-process` surface.
 *
 * The loop is deliberately independent of `src/scheduler.ts`: the queue item is delivered per
 * attachment and is not a tick. It drains while items remain, waits `pollIntervalMs` when the queue is
 * empty, and never lets one failed pass end it.
 *
 * @param deps - What one pass needs.
 * @param options - Poll interval, batch size, logger, drain seam and the test's sleep.
 */
export function createMediaProcessConsumer(
  deps: MediaProcessQueueDeps,
  options: MediaProcessConsumerOptions = {},
): MediaProcessConsumer {
  const pollIntervalMs = options.pollIntervalMs ?? MEDIA_QUEUE_POLL_INTERVAL_MS;
  const batchSize = options.batchSize ?? MEDIA_QUEUE_BATCH_SIZE;
  let stopped = false;
  let running: Promise<void> | null = null;
  let wake: (() => void) | null = null;

  const draining = (): boolean => options.isDraining?.() === true;

  const wait = async (milliseconds: number): Promise<void> => {
    if (stopped || milliseconds <= 0) {
      // Yield to the event loop so a long backlog cannot starve the probe listener or a timer.
      await Promise.resolve();
      return;
    }
    if (options.sleep !== undefined) {
      await options.sleep(milliseconds);
      return;
    }
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        wake = null;
        resolve();
      }, milliseconds);
      timer.unref?.();
      wake = () => {
        clearTimeout(timer);
        wake = null;
        resolve();
      };
    });
  };

  const runOnce = async (): Promise<number> => {
    if (stopped) return 0;
    try {
      return await drainMediaProcessingQueue(deps, batchSize);
    } catch (error) {
      // A store read or one item's dispatch failed. The loop stays alive; the next pass re-reads the
      // queue, and an item left `processing` is the sweep's to reclaim (`C-096`).
      options.logger?.error('worker.media.queue_failed', { job: MEDIA_PROCESS_JOB, error });
      return 0;
    }
  };

  const loop = async (): Promise<void> => {
    while (!stopped && !draining()) {
      const processed = await runOnce();
      if (stopped || draining()) return;
      await wait(processed > 0 ? 0 : pollIntervalMs);
    }
  };

  return {
    start() {
      if (running !== null) return;
      stopped = false;
      running = loop()
        .catch((error: unknown) => {
          options.logger?.error('worker.media.consumer_failed', { job: MEDIA_PROCESS_JOB, error });
        })
        .finally(() => {
          running = null;
        });
    },

    async stop() {
      stopped = true;
      const pending = wake;
      wake = null;
      pending?.();
      if (running !== null) await running;
    },

    runOnce,
  };
}
