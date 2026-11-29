/**
 * The run ledger's identity (`C-083`, `C-086`; ADR-002 "Worker run keys use the durable idempotency
 * store").
 *
 * The store's claim/replay semantics need PostgreSQL and are proven by the job integration suite
 * beside this file. What is asserted here is the part that decides whether a key can ever be replayed
 * against another run's result: the fingerprint is stable, keyed only by the run key, and shaped like
 * the digest the store records.
 */
import { describe, expect, it } from 'vitest';

import { RUN_LEDGER_SCOPE, RUN_REPLAY_WINDOW_SECONDS, runFingerprint } from './runs.ts';

describe('the run ledger', () => {
  it('fingerprints a run key as a sha-256 hex digest, stably', () => {
    const fingerprint = runFingerprint('overdue-check:2026-11-19');
    expect(fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(runFingerprint('overdue-check:2026-11-19')).toBe(fingerprint);
  });

  it('gives different run keys different fingerprints', () => {
    expect(runFingerprint('overdue-check:2026-11-19')).not.toBe(
      runFingerprint('overdue-check:2026-11-20'),
    );
    expect(runFingerprint('overdue-check:2026-11-19')).not.toBe(
      runFingerprint('cache-prewarm:2026-11-19T10:10'),
    );
  });

  it('claims under one fixed scope, so a job name never becomes a scope', () => {
    expect(RUN_LEDGER_SCOPE).toBe('worker.job');
  });

  it('keeps a completed key replayable for an operational week', () => {
    expect(RUN_REPLAY_WINDOW_SECONDS).toBe(7 * 24 * 60 * 60);
  });
});
