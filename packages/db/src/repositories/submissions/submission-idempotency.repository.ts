/**
 * The submission module's durable idempotency records (ADR-002, `C-001`).
 *
 * A publication, a draft save and a withdrawal are replayed from the same store the rest of the
 * application uses: `(scope, key)` names the call, `fingerprint` the payload, and `response` the answer
 * a replay returns instead of a second write. The store lives outside `schema.md` because it is
 * infrastructure, never a part of the public record.
 *
 * The whole submission surface shares one scope. The keys are `Idempotency-Key` UUIDs and are unique
 * by construction, and the surfaces that could collide - a draft save and a publication - carry
 * different fingerprints precisely so a collision would be refused rather than replayed.
 */
import { and, eq, sql } from 'drizzle-orm';
import type { RecordedSubmissionAnswer, SubmissionIdempotencyPort } from '@odp/domain';
import { executorOf, type Executor } from '../../client.ts';
import { idempotencyRecord } from '../../schema/idempotency-record.ts';

/** The scope every submission surface claims under. */
const SUBMISSION_SCOPE = 'submission';
/** `C-001`: an `Idempotency-Key` is remembered for 24 hours. */
const IDEMPOTENCY_WINDOW_SECONDS = 24 * 60 * 60;

/** One repository implements the module's idempotency port. */
export type SubmissionIdempotencyRepository = SubmissionIdempotencyPort;

/**
 * Builds the idempotency adapter bound to an executor.
 *
 * @param executor - The shared client, or the transaction of the write it serves.
 */
export function createSubmissionIdempotencyRepository(
  executor: Executor,
): SubmissionIdempotencyRepository {
  const db = executorOf(executor);

  return {
    async read(key): Promise<RecordedSubmissionAnswer | null> {
      const rows = await db
        .select({
          fingerprint: idempotencyRecord.fingerprint,
          response: idempotencyRecord.response,
        })
        .from(idempotencyRecord)
        .where(
          and(
            eq(idempotencyRecord.scope, SUBMISSION_SCOPE),
            eq(idempotencyRecord.key, key),
            eq(idempotencyRecord.state, 'completed'),
          ),
        )
        .limit(1);
      const row = rows[0];
      return row === undefined ? null : { fingerprint: row.fingerprint, result: row.response };
    },

    async record(key, answer, at) {
      const expiresAt = new Date(Date.parse(at) + IDEMPOTENCY_WINDOW_SECONDS * 1000)
        .toISOString()
        .replace(/\.\d{3}Z$/, 'Z');
      await db
        .insert(idempotencyRecord)
        .values({
          scope: SUBMISSION_SCOPE,
          key,
          fingerprint: answer.fingerprint,
          state: 'completed',
          response: answer.result,
          createdAt: at,
          expiresAt,
        })
        .onConflictDoUpdate({
          target: [idempotencyRecord.scope, idempotencyRecord.key],
          set: {
            state: 'completed',
            fingerprint: answer.fingerprint,
            response: sql`${JSON.stringify(answer.result ?? null)}::jsonb`,
            expiresAt,
          },
        });
    },
  };
}
