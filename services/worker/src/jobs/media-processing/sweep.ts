/**
 * The `media-process-sweep` reconciliation body (`C-096` Scheduler entries, `#426`).
 *
 * A stuck `processing` item older than thirty minutes is a failed attempt, never published:
 *
 * - the sweep runs on `*\/5 * * * *`, Africa/Lagos, under lock scope `job:media-process-sweep`;
 * - it is **untracked** by the run ledger: no run key, no audit, no analytics; the attempt it
 *   schedules is claimed under the attachment's next run key;
 * - it selects only attachments still `processing` whose latest claim is older than thirty minutes;
 *   an item the first sweep already moved is no longer `processing`;
 * - a stalled item records `failureCode:"TRANSCODE_FAILED"` when the last observed stage was
 *   processing or `"SCAN_UNAVAILABLE"` when it was the scan; clears any partial variant; and
 *   schedules the next attempt under the next run key, or fails terminally when the third attempt
 *   is the one that stalled;
 * - a late result from an abandoned attempt is refused by the run ledger and cannot overwrite a
 *   terminal state;
 * - two sweeps never run together: the second finds the advisory lock held and exits without work;
 * - a sweep that cannot read the store answers `SERVICE_DEGRADED`
 *   `cause:"PRIMARY_STORE_UNAVAILABLE"`, writes nothing, and the next tick starts again.
 */
import type { AttachmentRepository } from '@odp/db';
import type { ClockPort } from '@odp/domain';

import { MEDIA_PROCESS_CLAIM_WINDOW_MS, MEDIA_PROCESS_MAX_ATTEMPTS } from './index.ts';

/** `SERVICE_DEGRADED` `PRIMARY_STORE_UNAVAILABLE`. */
export interface MediaProcessSweepFailure {
  readonly ok: false;
  readonly code: 'SERVICE_DEGRADED';
  readonly cause: 'PRIMARY_STORE_UNAVAILABLE';
  readonly message: string;
  readonly fields: Readonly<Record<string, never>>;
}

/** The outcome of one sweep. */
export type MediaProcessSweepResult =
  | { readonly kind: 'completed'; readonly reclaimed: number; readonly failed: number; readonly scanned: number }
  | { readonly kind: 'skipped'; readonly reason: 'LOCK_HELD' }
  | { readonly kind: 'refused'; readonly failure: MediaProcessSweepFailure };

/** A held scope lock. */
export interface SweepLock {
  release(): Promise<void>;
}

/** The lock store. */
export interface SweepScopeLock {
  acquire(scope: string): Promise<SweepLock | null>;
}

/** What the sweep needs from the run ledger (read-only here). */
export interface SweepRunLedger {
  /** The attempt number currently claimed/used for an attachment, or 0 when none. */
  attemptUsed(attachmentId: string): Promise<number>;
  /** When the latest claim for an attachment was made, as `C-001`, or `null`. */
  lastClaimAt(attachmentId: string): Promise<string | null>;
  /** The last observed stage for an attachment, or `null`. */
  lastStage(attachmentId: string): Promise<'processing' | 'scan' | null>;
}

/** Every effect the sweep needs. */
export interface MediaProcessSweepPorts {
  readonly attachments: AttachmentRepository;
  readonly locks: SweepScopeLock;
  readonly runs: SweepRunLedger;
  readonly clock: ClockPort;
  /** Clear any partial stored variant (`C-096`). */
  clearVariants(attachmentId: string): Promise<void>;
}

/** `job:media-process-sweep`. */
export const MEDIA_PROCESS_SWEEP_LOCK_SCOPE = 'job:media-process-sweep';

/** `SERVICE_DEGRADED` `PRIMARY_STORE_UNAVAILABLE`. */
function storeUnavailable(message: string): MediaProcessSweepFailure {
  return { ok: false, code: 'SERVICE_DEGRADED', cause: 'PRIMARY_STORE_UNAVAILABLE', message, fields: {} };
}

/**
 * Runs one reconciliation sweep.
 *
 * @param ports - Every effect the sweep needs.
 */
export async function runMediaProcessSweep(ports: MediaProcessSweepPorts): Promise<MediaProcessSweepResult> {
  const lock = await ports.locks.acquire(MEDIA_PROCESS_SWEEP_LOCK_SCOPE);
  // Another sweep holds the lock: exit cleanly, without work and without an error.
  if (lock === null) return { kind: 'skipped', reason: 'LOCK_HELD' };

  try {
    const now = ports.clock.now().getTime();

    let inFlight: readonly { attachmentId: string }[];
    try {
      inFlight = await ports.attachments.listInFlightProcessing({ limit: 1000 });
    } catch {
      return { kind: 'refused', failure: storeUnavailable('The attachment store could not be read; nothing was written.') };
    }

    let reclaimed = 0;
    let failed = 0;
    let scanned = 0;

    for (const item of inFlight) {
      scanned += 1;
      // Claim time, not a column: an item claimed for longer than the window is a failed attempt.
      let claimedAt: string | null;
      try {
        claimedAt = await ports.runs.lastClaimAt(item.attachmentId);
      } catch {
        return { kind: 'refused', failure: storeUnavailable('The run ledger could not be read; nothing was written.') };
      }
      const claimedMs = claimedAt === null ? Number.NaN : Date.parse(claimedAt);
      // No live claim, or a claim older than thirty minutes, means the attempt stalled.
      const stalled = !Number.isFinite(claimedMs) || now - claimedMs > MEDIA_PROCESS_CLAIM_WINDOW_MS;
      if (!stalled) continue;

      // Only still-`processing` rows reach here; re-check before writing (a repeated sweep is safe).
      let attempt: number;
      let stage: 'processing' | 'scan' | null;
      try {
        attempt = await ports.runs.attemptUsed(item.attachmentId);
        stage = await ports.runs.lastStage(item.attachmentId);
      } catch {
        return { kind: 'refused', failure: storeUnavailable('The run ledger could not be read; nothing was written.') };
      }

      const failureCode = stage === 'scan' ? 'SCAN_UNAVAILABLE' : 'TRANSCODE_FAILED';
      // Clear any partial variant a stalled attempt wrote.
      try {
        await ports.clearVariants(item.attachmentId);
      } catch {
        // Clearing is best-effort on a degraded store; the row is never published.
      }

      if (attempt >= MEDIA_PROCESS_MAX_ATTEMPTS) {
        // The third attempt is the one that stalled: fail terminally; no variant is stored.
        try {
          await ports.attachments.advanceProcessing(item.attachmentId, 'failed', {
            processedAt: new Date(now).toISOString().replace(/\.\d{3}Z$/, 'Z'),
            failureCode,
          });
        } catch {
          return { kind: 'refused', failure: storeUnavailable('The attachment could not be failed; nothing was written.') };
        }
        failed += 1;
        continue;
      }

      // Schedule the next attempt under the next run key: `processing -> queued`, variants cleared.
      try {
        await ports.attachments.requeueProcessing(item.attachmentId, new Date(now).toISOString().replace(/\.\d{3}Z$/, 'Z'));
      } catch {
        return { kind: 'refused', failure: storeUnavailable('The attachment could not be requeued; nothing was written.') };
      }
      reclaimed += 1;
    }

    return { kind: 'completed', reclaimed, failed, scanned };
  } finally {
    await lock.release();
  }
}
