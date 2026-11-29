/**
 * The effects every state-changing submission use case shares.
 *
 * None of these is a use case. They exist so the draft save, the publication and the withdrawal tell
 * the same story to the log and the taxonomy: one audit event per state change, awaited and fatal to
 * the write (`C-090`, `NFR-028`), analytics that cannot fail it (`C-089`), and an idempotent replay
 * that returns the recorded answer instead of a second submission (`C-001`, `C-014`).
 */
import type { ActorRole } from '../../audit/index.ts';
import { appendAuditEvent } from '../../audit/index.ts';
import { submissionFailure, type SubmissionFailure } from '../entities.ts';
import type { SubmissionAnalyticsEvent, SubmissionPorts } from '../ports.ts';

/** The audit fields a submission action supplies about itself. */
export interface SubmissionAuditInput {
  readonly actorId: string;
  readonly actorRole: ActorRole;
  /** A stable dotted verb, for example `submission.published`. */
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string;
  /** A stable token or a short statement of fact, never a secret or a person's data (`C-090`). */
  readonly reason?: string;
  readonly occurredAt: string;
  readonly correlationId?: string;
}

/**
 * Appends the one audit record for a state change.
 *
 * A failure to append is returned rather than thrown, because the change must then be abandoned: the
 * write and its audit record commit together or not at all (`NFR-028`).
 */
export async function appendSubmissionAudit(
  deps: Pick<SubmissionPorts, 'audit' | 'identifiers'>,
  input: SubmissionAuditInput,
): Promise<SubmissionFailure | null> {
  const appended = await appendAuditEvent(
    { store: deps.audit, identifiers: deps.identifiers },
    {
      actorId: input.actorId,
      actorRole: input.actorRole,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      ...(input.reason === undefined ? {} : { reason: input.reason }),
      occurredAt: input.occurredAt,
      ...(input.correlationId === undefined ? {} : { correlationId: input.correlationId }),
    },
  );
  if (appended.ok) return null;
  return submissionFailure(appended.code, appended.cause, appended.message, appended.fields);
}

/**
 * Emits product events, one at a time, without letting a failure reach the caller.
 *
 * `C-089` makes a lost event the emitter's to buffer, not a reason to undo a submission the resident
 * just published, so a rejected emit is dropped here and reported nowhere in the result.
 */
export async function emitSubmissionAnalytics(
  deps: Pick<SubmissionPorts, 'analytics'>,
  events: readonly SubmissionAnalyticsEvent[],
): Promise<void> {
  for (const event of events) {
    try {
      await deps.analytics.emit(event);
    } catch {
      // The event is dropped; the write it describes stands (`C-089`).
    }
  }
}

/**
 * A stable fingerprint of the validated request.
 *
 * Built from an ordered array rather than an object, so two payloads that differ only in key order are
 * the same request and a replay returns the recorded answer (`C-001`).
 */
export function fingerprintOf(
  parts: readonly (string | number | boolean | null | undefined)[],
): string {
  return JSON.stringify(parts.map((part) => (part === undefined ? null : part)));
}

/** The outcome of looking a key up before a write (`C-001`). */
export type ReplayLookup<T> =
  | { readonly kind: 'none' }
  | { readonly kind: 'replay'; readonly result: T }
  | { readonly kind: 'mismatch' };

/**
 * Looks up a previous answer for this idempotency key.
 *
 * The recorded value was written by this same use case for this same fingerprint, so narrowing it back
 * to `T` with the caller's guard cannot invent a shape the domain did not produce.
 */
export async function lookupReplay<T>(
  deps: Pick<SubmissionPorts, 'idempotency'>,
  key: string,
  fingerprint: string,
  isResult: (value: unknown) => value is T,
): Promise<ReplayLookup<T>> {
  let recorded: Awaited<ReturnType<SubmissionPorts['idempotency']['read']>>;
  try {
    recorded = await deps.idempotency.read(key);
  } catch {
    // A replay store that cannot be read is treated as a first attempt. The write itself is still
    // guarded by the record's own rules; only the replay shortcut is lost.
    return { kind: 'none' };
  }
  if (recorded === null) return { kind: 'none' };
  if (recorded.fingerprint !== fingerprint) return { kind: 'mismatch' };
  return isResult(recorded.result) ? { kind: 'replay', result: recorded.result } : { kind: 'none' };
}

/** Records the answer for a key after a successful write (`C-001`). */
export async function recordAnswer(
  deps: Pick<SubmissionPorts, 'idempotency'>,
  key: string,
  fingerprint: string,
  result: unknown,
  at: string,
): Promise<void> {
  try {
    await deps.idempotency.record(key, { fingerprint, result }, at);
  } catch {
    // The write succeeded; a replay store that refuses is the emitter's to repair, not a reason to
    // report a failure the caller did not have (`C-001`).
  }
}

/**
 * The refusal `C-001` requires when one key is reused for a different payload.
 *
 * The field token is `REUSED_WITH_DIFFERENT_PAYLOAD`, which `C-001` prints and admits to the field-reason
 * set, and the field is the header that carried the key.
 */
export function reusedKeyFailure(): SubmissionFailure {
  return submissionFailure(
    'VALIDATION_FAILED',
    'IDEMPOTENCY_KEY_REUSED',
    'That idempotency key was already used for a different request.',
    { 'Idempotency-Key': 'REUSED_WITH_DIFFERENT_PAYLOAD' },
  );
}
