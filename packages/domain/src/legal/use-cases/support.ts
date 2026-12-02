/**
 * The effects every state-changing legal use case shares.
 *
 * None of these is a use case. They exist so the report, the decision and the review-date change tell
 * the same story to the log and the taxonomy: one audit event per state change, awaited and fatal to the
 * write (`C-090`, `NFR-028`), analytics that cannot fail it (`C-089`), an idempotent replay that returns
 * the recorded answer instead of a second write (`C-001`), and the cache clears a changed item needs
 * (`C-075`).
 */
import type { ActorRole } from '../../audit/index.ts';
import { appendAuditEvent } from '../../audit/index.ts';
import type { CacheInvalidation, CacheFamily } from '../../ports/cache.ts';
import { legalFailure, type LegalCaller, type LegalFailure } from '../entities.ts';
import type { LegalAnalyticsEvent } from '../entities.ts';
import { toIsoSeconds } from '../policies.ts';
import type { LegalPorts } from '../ports.ts';

/** The audit fields a legal action supplies about itself. */
export interface LegalAuditInput {
  readonly actorId: string;
  readonly actorRole: ActorRole;
  /** A stable dotted verb, for example `legal.takedown`. */
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string;
  /** A stable token or structural reference, never a person's data or held text (`C-090`). */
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
export async function appendLegalAudit(
  deps: Pick<LegalPorts, 'audit' | 'identifiers'>,
  input: LegalAuditInput,
): Promise<LegalFailure | null> {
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
  return legalFailure(appended.code, appended.cause, appended.message, appended.fields);
}

/**
 * Emits product events one at a time, without letting a failure reach the caller.
 *
 * `C-089` makes a lost event the emitter's to buffer, not a reason to undo a decision the reviewer has
 * just recorded, so a rejected emit is dropped here and reported nowhere in the result.
 */
export async function emitLegalAnalytics(
  deps: Pick<LegalPorts, 'analytics'>,
  events: readonly LegalAnalyticsEvent[],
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
export type LegalReplayLookup<T> =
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
  deps: Pick<LegalPorts, 'idempotency'>,
  key: string,
  fingerprint: string,
  isResult: (value: unknown) => value is T,
): Promise<LegalReplayLookup<T>> {
  let recorded: Awaited<ReturnType<LegalPorts['idempotency']['read']>>;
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
  deps: Pick<LegalPorts, 'idempotency'>,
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
export function reusedKeyFailure(): LegalFailure {
  return legalFailure(
    'VALIDATION_FAILED',
    'IDEMPOTENCY_KEY_REUSED',
    'That idempotency key was already used for a different request.',
    { 'Idempotency-Key': 'REUSED_WITH_DIFFERENT_PAYLOAD' },
  );
}

/** The instant the injected clock reads, in `C-001` form. */
export function nowIso(deps: Pick<LegalPorts, 'clock'>): string {
  return toIsoSeconds(deps.clock.now());
}

/**
 * Clears the cached public pages a decision makes stale (`C-075`).
 *
 * A cache that refuses is not a reason to fail a change that has already been recorded: the pre-warmer
 * clears the page on its next pass, so the refusal is swallowed.
 */
export async function invalidateLegalCaches(
  deps: Pick<LegalPorts, 'cache'>,
  input: { readonly reference?: string; readonly families: readonly CacheFamily[] },
): Promise<void> {
  if (deps.cache === undefined) return;
  const invalidations: CacheInvalidation[] = [];
  if (input.reference !== undefined) {
    invalidations.push({ family: 'public_page', scopeId: input.reference });
  }
  for (const family of input.families) {
    if (family === 'public_page') continue;
    invalidations.push({ family });
  }
  for (const invalidation of invalidations) {
    try {
      await deps.cache.invalidate(invalidation);
    } catch {
      // The page is stale for one more TTL; the write stands (`C-075`).
    }
  }
}

/** The refusal for an unauthenticated caller on a staff surface (`C-001`). */
export function staffSessionRequired(): LegalFailure {
  return legalFailure(
    'UNAUTHENTICATED',
    'STAFF_SESSION_REQUIRED',
    'Sign in with a staff account to reach this surface.',
    {},
    { recoveryPath: '/admin/sign-in' },
  );
}

/** Refuses a caller who is not the legal reviewer (`C-053`, `C-054`). */
export function requireLegalReviewer(caller: LegalCaller): LegalFailure | null {
  if (caller.kind === 'public') return staffSessionRequired();
  if (caller.kind !== 'staff' || caller.role !== 'legal_reviewer') {
    return legalFailure(
      'FORBIDDEN_ROLE',
      'ROLE_NOT_PERMITTED',
      'This surface needs the legal reviewer session.',
    );
  }
  return null;
}

/** Refuses a caller who is not the reporting member (`C-022`). */
export function requireMemberSession(caller: LegalCaller): LegalFailure | null {
  if (caller.kind === 'public') {
    return legalFailure(
      'UNAUTHENTICATED',
      'MEMBER_SESSION_REQUIRED',
      'Sign in to report content.',
      {},
      { recoveryPath: '/sign-in' },
    );
  }
  if (caller.kind !== 'member') {
    return legalFailure(
      'FORBIDDEN_ROLE',
      'MEMBER_SESSION_REQUIRED',
      'A staff or system session cannot report content as a member.',
    );
  }
  return null;
}
