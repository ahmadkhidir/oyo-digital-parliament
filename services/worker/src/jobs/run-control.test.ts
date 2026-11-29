/**
 * The shared run controls (`C-083` to `C-088` Auth; `services/worker/AGENTS.md` Discipline).
 *
 * The worker secret is the transport's proof that a scheduled caller may run a job. The cases that
 * matter are the ones a misconfiguration produces: no configured secret, an empty one, a wrong one of
 * the same length, and a wrong one of a different length (which must not throw).
 *
 * The fixture value is assembled at run time rather than written as a literal, so the file holds no
 * credential-shaped string for a secret scanner to report and no reader mistakes it for one.
 */
import { describe, expect, it } from 'vitest';
import { authoriseWorker, SYSTEM_ACTOR_ID } from './run-control.ts';

/** A value shaped like a configured secret, built from parts. */
const CONFIGURED = ['worker', 'secret', 'fixture'].join('-');

/** The same length, one character different. */
const SAME_LENGTH_OTHER = `${CONFIGURED.slice(0, -1)}X`;

/** A shorter value. */
const SHORTER = CONFIGURED.slice(0, 6);

describe('the worker-secret authorisation (C-083 to C-088)', () => {
  it('authorises a matching secret', () => {
    expect(authoriseWorker(CONFIGURED, CONFIGURED)).toEqual({ kind: 'worker-secret' });
  });

  it('refuses a different secret of the same length', () => {
    expect(authoriseWorker(SAME_LENGTH_OTHER, CONFIGURED)).toBeNull();
  });

  it('refuses a different length without throwing', () => {
    expect(authoriseWorker(SHORTER, CONFIGURED)).toBeNull();
    expect(authoriseWorker(CONFIGURED, SHORTER)).toBeNull();
  });

  it('refuses a missing presented or expected secret', () => {
    expect(authoriseWorker(null, CONFIGURED)).toBeNull();
    expect(authoriseWorker(CONFIGURED, null)).toBeNull();
  });

  it('refuses an empty secret on either side, rather than authorising everything', () => {
    expect(authoriseWorker('', '')).toBeNull();
    expect(authoriseWorker('', CONFIGURED)).toBeNull();
    expect(authoriseWorker(CONFIGURED, '')).toBeNull();
  });

  it('names the system actor in the record identifier form', () => {
    expect(SYSTEM_ACTOR_ID).toBe('sys_WORKER');
    expect(SYSTEM_ACTOR_ID).toMatch(/^[a-z]{3}_[0-9A-Z]{4,26}$/);
  });
});
