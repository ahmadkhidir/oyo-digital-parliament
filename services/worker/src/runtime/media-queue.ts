/**
 * The media-process queue transport + reconciliation reads (`C-096`, `#425`, `#426`).
 *
 * The queue is the `Attachment` table `@odp/db` exposes; no message broker is invented. `media-process`
 * items are `queued` attachments drained oldest first; the reconciliation sweep reads in-flight
 * `processing` rows and compares each row's latest claim in the run ledger against the thirty-minute
 * window. The worker writes no SQL itself; this runtime adapter owns the one read over the durable
 * idempotency store, exactly as `runtime/runs.ts` already does for the ledger.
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
} from '../jobs/media-processing/index.ts';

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

/** What the queue transport needs. */
export interface MediaProcessQueueDeps {
  readonly attachments: AttachmentRepository;
  readonly database: DatabaseHandle;
  readonly clock: ClockPort;
  /** Dispatch one built `media-process` request. */
  dispatch(request: MediaProcessRequest): Promise<void>;
}

/**
 * Drain `queued` attachments oldest first, building `C-096` requests with the correct next attempt
 * and stable idempotency key, and dispatching each. No run time is defined here; the caller invokes
 * `drain` from `src/scheduler.ts`.
 *
 * @param deps - The repository, database, clock and dispatch sink.
 * @param limit - How many items to take this pass.
 */
export async function drainMediaProcessingQueue(deps: MediaProcessQueueDeps, limit = 25): Promise<number> {
  const items = await deps.attachments.listAwaitingProcessing({ limit });
  const dequeuedAt = deps.clock.now().toISOString().replace(/\.\d{3}Z$/, 'Z');
  let dispatched = 0;

  for (const item of items) {
    // Only narrow, non-personal queue fields are read; nothing is logged.
    const attempt = await nextAttemptFor(deps.database, item.attachmentId).catch(() => 1);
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
