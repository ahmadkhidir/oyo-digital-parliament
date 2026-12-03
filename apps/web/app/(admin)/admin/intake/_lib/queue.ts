/**
 * The on-device offline queue for assisted intake (`C-059`, `NFR-008`, `FEAT-015`,
 * `screens/14-assisted-intake.md`).
 *
 * Submissions and captures queue locally with their original time and replay once. A queued capture
 * uploads before its submission publishes; a failed capture stays with its queued submission. Replay
 * is idempotent on `clientRecordId` server-side, so a dropped connection never produces a duplicate.
 * Nothing resident leaves the device until replay; no name/number enters a URL or log.
 */

/** A queued capture file + its description. */
export interface QueuedCapture {
  readonly id: string;
  /** `data:` URL of the bytes (small images); the original time it was taken. */
  readonly dataUrl: string;
  readonly contentType: string;
  readonly kind: 'image' | 'video';
  readonly capturedAt: string;
  readonly description: string;
  /** Local upload state. */
  readonly uploadState: 'queued' | 'uploading' | 'uploaded' | 'failed';
  /** Server `att_` id once uploaded. */
  readonly attachmentId?: string;
  readonly error?: string;
}

/** A queued intake item. */
export interface QueuedSubmission {
  readonly clientRecordId: string;
  /** Original `C-001` submission time, preserved across replay. */
  readonly submittedAt: string;
  readonly payload: unknown;
  readonly captures: readonly QueuedCapture[];
  /** Whether this item has been replayed once (prevents duplicate replay). */
  readonly replayed?: boolean;
}

const KEY = 'odp.assisted-intake.queue.v1';

/** Reads the local queue. */
export function readQueue(): readonly QueuedSubmission[] {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (raw === null || raw === undefined) return [];
    const parsed = JSON.parse(raw) as QueuedSubmission[];
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

/** Writes the local queue. */
export function writeQueue(items: readonly QueuedSubmission[]): void {
  try { globalThis.localStorage?.setItem(KEY, JSON.stringify(items)); } catch { /* quota */ }
}

/** Adds one item. */
export function enqueue(item: QueuedSubmission): readonly QueuedSubmission[] {
  const next = [...readQueue().filter((q) => q.clientRecordId !== item.clientRecordId), item];
  writeQueue(next);
  return next;
}

/** Removes one item (e.g. once replayed). */
export function dequeue(clientRecordId: string): readonly QueuedSubmission[] {
  const next = readQueue().filter((q) => q.clientRecordId !== clientRecordId);
  writeQueue(next);
  return next;
}

/** Whether the device reports connectivity. */
export function isOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
}
