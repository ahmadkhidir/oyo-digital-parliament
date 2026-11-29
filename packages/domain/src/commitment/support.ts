/**
 * The shared effects of the commitment use cases: one audit record per change, analytics that cannot
 * fail it, and an idempotent replay (`C-090`, `C-089`, `C-001`).
 */
import type { ActorRole } from '../audit/index.ts';
import { appendAuditEvent } from '../audit/index.ts';
import { commitmentFailure, type CommitmentFailure } from './entities.ts';
import type { CommitmentAnalyticsEvent, CommitmentPorts } from './ports.ts';

/** The audit fields a commitment action supplies about itself. */
export interface CommitmentAuditInput {
  readonly actorId: string;
  readonly actorRole: ActorRole;
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly reason?: string;
  readonly occurredAt: string;
  readonly correlationId?: string;
}

/** Appends the one audit record for a state change; a refusal abandons the change. */
export async function appendCommitmentAudit(
  deps: Pick<CommitmentPorts, 'audit' | 'identifiers'>,
  input: CommitmentAuditInput,
): Promise<CommitmentFailure | null> {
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
  return commitmentFailure(appended.code, appended.cause, appended.message, appended.fields);
}

/** Emits one product event; a rejection is dropped rather than undoing the write (`C-089`). */
export async function emitCommitmentAnalytics(
  deps: Pick<CommitmentPorts, 'analytics'>,
  event: CommitmentAnalyticsEvent,
): Promise<void> {
  try {
    await deps.analytics.emit(event);
  } catch {
    // The event is dropped; the write it describes stands.
  }
}

/** A stable fingerprint of the validated request (`C-001`). */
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

/** Looks up a previous answer for this idempotency key. */
export async function lookupReplay<T>(
  deps: Pick<CommitmentPorts, 'idempotency'>,
  key: string,
  fingerprint: string,
  isResult: (value: unknown) => value is T,
): Promise<ReplayLookup<T>> {
  let recorded: Awaited<ReturnType<CommitmentPorts['idempotency']['read']>>;
  try {
    recorded = await deps.idempotency.read(key);
  } catch {
    return { kind: 'none' };
  }
  if (recorded === null) return { kind: 'none' };
  if (recorded.fingerprint !== fingerprint) return { kind: 'mismatch' };
  return isResult(recorded.result) ? { kind: 'replay', result: recorded.result } : { kind: 'none' };
}

/** Records the answer for a key after a successful write (`C-001`). */
export async function recordAnswer(
  deps: Pick<CommitmentPorts, 'idempotency'>,
  key: string,
  fingerprint: string,
  result: unknown,
  at: string,
): Promise<void> {
  try {
    await deps.idempotency.record(key, { fingerprint, result }, at);
  } catch {
    // The write succeeded; a replay store that refuses is the emitter's to repair.
  }
}

/** The refusal `C-001` requires when one key is reused for a different payload. */
export function reusedKeyFailure(): CommitmentFailure {
  return commitmentFailure(
    'VALIDATION_FAILED',
    'IDEMPOTENCY_KEY_REUSED',
    'That idempotency key was already used for a different request.',
    { 'Idempotency-Key': 'REUSED_WITH_DIFFERENT_PAYLOAD' },
  );
}

/** A refusal for a store that did not answer. */
export function storeUnavailable(cause: string, message: string): CommitmentFailure {
  return commitmentFailure('SERVICE_DEGRADED', cause, message);
}
