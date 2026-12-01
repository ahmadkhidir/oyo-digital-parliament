/**
 * The Decision Queue's state from the address (`screens/15-decision-queue.md`, `C-040`).
 *
 * The screen opens on the work still owed and reaches the history view only when the reader asks for
 * it, so this suite proves the default and the states the address may name.
 */
import { describe, expect, it } from 'vitest';
import { readScreenQueueState } from './runtime';

describe('readScreenQueueState', () => {
  it('opens on awaiting rather than a history view', () => {
    expect(readScreenQueueState(undefined)).toBe('awaiting');
    expect(readScreenQueueState('')).toBe('awaiting');
    expect(readScreenQueueState('nonsense')).toBe('awaiting');
  });

  it('honours every state C-040 accepts', () => {
    expect(readScreenQueueState('awaiting')).toBe('awaiting');
    expect(readScreenQueueState('due')).toBe('due');
    expect(readScreenQueueState('overdue')).toBe('overdue');
    expect(readScreenQueueState('decided')).toBe('decided');
    expect(readScreenQueueState('all')).toBe('all');
  });
});
