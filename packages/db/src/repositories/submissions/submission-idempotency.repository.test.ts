/**
 * The submission idempotency adapter (`C-001`, ADR-002).
 *
 * Proves the stored answer comes back for a replay, that the record carries the payload fingerprint,
 * that the retention window is 24 hours from the caller's instant, and that an unfinished claim is not
 * replayed.
 */
import { describe, expect, it } from 'vitest';
import { createSubmissionIdempotencyRepository } from './submission-idempotency.repository.ts';
import { idempotencyRecord } from '../../schema/idempotency-record.ts';
import { createTestDatabase } from '../../testing/index.ts';

const T0 = '2026-01-05T09:00:00Z';
const KEY = '77777777-7777-4777-8777-777777777777';

describe('submission idempotency repository', () => {
  it('stores and replays one answer with its payload fingerprint', async () => {
    const database = await createTestDatabase();
    try {
      const repository = createSubmissionIdempotencyRepository(database.db);
      await repository.record(
        KEY,
        { fingerprint: 'fp-1', result: { ok: true, id: 'sub_0001' } },
        T0,
      );

      expect(await repository.read(KEY)).toEqual({
        fingerprint: 'fp-1',
        result: { ok: true, id: 'sub_0001' },
      });

      const rows = await database.db.select().from(idempotencyRecord);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        scope: 'submission',
        key: KEY,
        state: 'completed',
        createdAt: T0,
        expiresAt: '2026-01-06T09:00:00Z',
      });
    } finally {
      await database.dispose();
    }
  });

  it('overwrites the recorded answer when the same key is completed twice', async () => {
    const database = await createTestDatabase();
    try {
      const repository = createSubmissionIdempotencyRepository(database.db);
      await repository.record(KEY, { fingerprint: 'fp-1', result: { ok: true } }, T0);
      await repository.record(KEY, { fingerprint: 'fp-2', result: { ok: false } }, T0);
      expect(await repository.read(KEY)).toEqual({ fingerprint: 'fp-2', result: { ok: false } });
      expect(await database.db.select().from(idempotencyRecord)).toHaveLength(1);
    } finally {
      await database.dispose();
    }
  });

  it('does not replay a key that never completed', async () => {
    const database = await createTestDatabase();
    try {
      await database.db.insert(idempotencyRecord).values({
        scope: 'submission',
        key: KEY,
        fingerprint: 'fp-1',
        state: 'in_progress',
        response: null,
        createdAt: T0,
        expiresAt: '2026-01-06T09:00:00Z',
      });
      expect(await createSubmissionIdempotencyRepository(database.db).read(KEY)).toBeNull();
    } finally {
      await database.dispose();
    }
  });

  it('returns null for a key it has never seen', async () => {
    const database = await createTestDatabase();
    try {
      expect(
        await createSubmissionIdempotencyRepository(database.db).read(
          '88888888-8888-4888-8888-888888888888',
        ),
      ).toBeNull();
    } finally {
      await database.dispose();
    }
  });
});
