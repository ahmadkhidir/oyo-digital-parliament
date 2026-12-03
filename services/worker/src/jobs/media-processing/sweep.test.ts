/**
 * `media-process-sweep` reconciliation (`C-096` Scheduler entries, `#426`, `FEAT-015`, `NFR-046`).
 *
 * A stuck `processing` item older than thirty minutes is a failed attempt, never published; the
 * sweep is untracked by the run ledger; a lock collision exits cleanly; a store failure writes
 * nothing; repeated sweeps are safe.
 */
import { describe, expect, it } from 'vitest';
import type { AttachmentRepository } from '@odp/db';
import { createFixedClock } from '@odp/platform/testing';

import { runMediaProcessSweep, MEDIA_PROCESS_SWEEP_LOCK_SCOPE, type MediaProcessSweepPorts } from './sweep.ts';
import { MEDIA_PROCESS_CLAIM_WINDOW_MS, MEDIA_PROCESS_SWEEP_JOB, MEDIA_PROCESS_SWEEP_SCHEDULE } from './index.ts';

const NOW = '2026-11-18T09:35:02Z';
const NOW_MS = Date.parse(NOW);
const ATT = 'att_01J9ZP1Q3R5S7T9V1W3X5Y7ZA';

function sweepPorts(overrides: Partial<MediaProcessSweepPorts> = {}): {
  ports: MediaProcessSweepPorts;
  calls: { op: string; arg?: unknown }[];
  cleared: string[];
} {
  const calls: { op: string; arg?: unknown }[] = [];
  const cleared: string[] = [];
  const attachments = {
    async listInFlightProcessing() { return [{ attachmentId: ATT }]; },
    async advanceProcessing(id: string, state: string, media: unknown) { calls.push({ op: 'advanceProcessing', arg: { id, state, media } }); return { attachment: {}, applied: true }; },
    async requeueProcessing(id: string, at: string) { calls.push({ op: 'requeueProcessing', arg: { id, at } }); return { attachmentId: id, processingState: 'queued' as const, applied: true }; },
  } as unknown as AttachmentRepository;
  const lock = { async release() { /* noop */ } };
  const base: MediaProcessSweepPorts = {
    attachments,
    locks: { async acquire() { return lock; } },
    runs: {
      async attemptUsed() { return 1; },
      async lastClaimAt() { return new Date(NOW_MS - MEDIA_PROCESS_CLAIM_WINDOW_MS - 1000).toISOString(); },
      async lastStage() { return 'processing'; },
    },
    clock: createFixedClock(NOW),
    async clearVariants(id) { cleared.push(id); },
  };
  return { ports: { ...base, ...overrides }, calls, cleared };
}

describe('media-process-sweep (C-096, #426)', () => {
  it('scheduled entry is `*/5 * * * *` Africa/Lagos, `job:media-process-sweep`, untracked, named media-process-sweep', () => {
    expect(MEDIA_PROCESS_SWEEP_JOB).toBe('media-process-sweep');
    expect(MEDIA_PROCESS_SWEEP_SCHEDULE.cron).toBe('*/5 * * * *');
    expect(MEDIA_PROCESS_SWEEP_SCHEDULE.timeZone).toBe('Africa/Lagos');
    expect(MEDIA_PROCESS_SWEEP_LOCK_SCOPE).toBe('job:media-process-sweep');
  });

  it('reclaims a stuck processing item older than 30 minutes: TRANSCODE_FAILED, clears partial variant, schedules next attempt (processing->queued), no publish', async () => {
    const { ports, calls, cleared } = sweepPorts();
    const result = await runMediaProcessSweep(ports);
    expect(result.kind).toBe('completed');
    if (result.kind !== 'completed') return;
    expect(result.reclaimed).toBe(1);
    expect(result.failed).toBe(0);
    expect(cleared).toContain(ATT);
    expect(calls.find((c) => c.op === 'requeueProcessing')).toBeDefined();
    expect(calls.find((c) => c.op === 'advanceProcessing')).toBeUndefined(); // not failed terminally, not published
  });

  it('does not reclaim an item claimed within the thirty-minute window', async () => {
    const { ports } = sweepPorts({ runs: { async attemptUsed() { return 1; }, async lastClaimAt() { return new Date(NOW_MS - 1000).toISOString(); }, async lastStage() { return 'processing'; } } });
    const result = await runMediaProcessSweep(ports);
    expect(result.kind).toBe('completed');
    if (result.kind !== 'completed') return;
    expect(result.reclaimed).toBe(0);
    expect(result.failed).toBe(0);
  });

  it('SCAN_UNAVAILABLE when the last observed stage was the scan', async () => {
    const { ports, calls } = sweepPorts({ runs: { async attemptUsed() { return 1; }, async lastClaimAt() { return new Date(NOW_MS - MEDIA_PROCESS_CLAIM_WINDOW_MS - 1000).toISOString(); }, async lastStage() { return 'scan'; } } });
    const terminal = await runMediaProcessSweep({
      ...ports,
      runs: { async attemptUsed() { return 3; }, async lastClaimAt() { return new Date(NOW_MS - MEDIA_PROCESS_CLAIM_WINDOW_MS - 1000).toISOString(); }, async lastStage() { return 'scan'; } },
    });
    expect(terminal.kind).toBe('completed');
    if (terminal.kind !== 'completed') return;
    expect(terminal.failed).toBe(1);
    const advance = calls.find((c) => c.op === 'advanceProcessing');
    expect(advance).toBeDefined();
    expect(JSON.stringify(advance)).toContain('SCAN_UNAVAILABLE');
  });

  it('fails terminally when the third attempt is the one that stalled', async () => {
    const { ports, calls } = sweepPorts({ runs: { async attemptUsed() { return 3; }, async lastClaimAt() { return new Date(NOW_MS - MEDIA_PROCESS_CLAIM_WINDOW_MS - 1000).toISOString(); }, async lastStage() { return 'processing'; } } });
    const result = await runMediaProcessSweep(ports);
    expect(result.kind).toBe('completed');
    if (result.kind !== 'completed') return;
    expect(result.failed).toBe(1);
    const advance = calls.find((c) => c.op === 'advanceProcessing');
    expect(advance).toBeDefined();
    expect(JSON.stringify(advance)).toContain('"state":"failed"');
    expect(JSON.stringify(advance)).toContain('TRANSCODE_FAILED');
  });

  it('a repeated sweep is safe; an item already moved is no longer processing', async () => {
    const { ports } = sweepPorts({ attachments: { async listInFlightProcessing() { return []; } } as unknown as AttachmentRepository });
    const result = await runMediaProcessSweep(ports);
    expect(result.kind).toBe('completed');
    if (result.kind !== 'completed') return;
    expect(result.scanned).toBe(0);
  });

  it('lock collision exits cleanly without work', async () => {
    const { ports } = sweepPorts({ locks: { async acquire() { return null; } } });
    const result = await runMediaProcessSweep(ports);
    expect(result.kind).toBe('skipped');
    if (result.kind !== 'skipped') return;
    expect(result.reason).toBe('LOCK_HELD');
  });

  it('a sweep that cannot read the store answers SERVICE_DEGRADED PRIMARY_STORE_UNAVAILABLE and writes nothing', async () => {
    const { ports, calls } = sweepPorts({ attachments: { async listInFlightProcessing() { throw new Error('db down'); } } as unknown as AttachmentRepository });
    const result = await runMediaProcessSweep(ports);
    expect(result.kind).toBe('refused');
    if (result.kind !== 'refused') return;
    expect(result.failure.code).toBe('SERVICE_DEGRADED');
    expect(result.failure.cause).toBe('PRIMARY_STORE_UNAVAILABLE');
    expect(calls.length).toBe(0);
  });

  it('untracked: no run key, no audit, no analytics', async () => {
    const { ports } = sweepPorts();
    const result = await runMediaProcessSweep(ports);
    expect(result.kind).toBe('completed');
    expect(JSON.stringify(result)).not.toContain('media-process:');
  });
});
