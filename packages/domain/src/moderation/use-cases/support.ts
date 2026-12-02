/**
 * The effects every state-changing moderation use case shares.
 *
 * None of these is a use case. They exist so the action, the appeal and the decision tell the same story
 * to the log and the taxonomy: one audit event per state change, awaited and fatal to the write
 * (`C-090`, `NFR-028`), analytics that cannot fail it (`C-089`), an idempotent replay that returns the
 * recorded answer instead of a second action (`C-001`), and the one cache clear a changed comment needs
 * (`C-075`).
 */
import type { ActorRole } from '../../audit/index.ts';
import { appendAuditEvent } from '../../audit/index.ts';
import type { CacheInvalidationPort } from '../../ports/cache.ts';
import { moderationFailure, type ModerationCaller, type ModerationFailure } from '../entities.ts';
import type { ModerationAnalyticsEvent } from '../entities.ts';
import { toIsoSeconds } from '../policies.ts';
import type { ModerationPorts } from '../ports.ts';

/** The audit fields a moderation action supplies about itself. */
export interface ModerationAuditInput {
  readonly actorId: string;
  readonly actorRole: ActorRole;
  /** A stable dotted verb, for example `comment.removed`. */
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string;
  /** A short statement of fact or a stable token, never a person's data (`C-090`). */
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
export async function appendModerationAudit(
  deps: Pick<ModerationPorts, 'audit' | 'identifiers'>,
  input: ModerationAuditInput,
): Promise<ModerationFailure | null> {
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
  return moderationFailure(appended.code, appended.cause, appended.message, appended.fields);
}

/**
 * Emits product events one at a time, without letting a failure reach the caller.
 *
 * `C-089` makes a lost event the emitter's to buffer, not a reason to undo a removal the moderator has
 * just recorded, so a rejected emit is dropped here and reported nowhere in the result.
 */
export async function emitModerationAnalytics(
  deps: Pick<ModerationPorts, 'analytics'>,
  events: readonly ModerationAnalyticsEvent[],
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
  deps: Pick<ModerationPorts, 'idempotency'>,
  key: string,
  fingerprint: string,
  isResult: (value: unknown) => value is T,
): Promise<ReplayLookup<T>> {
  let recorded: Awaited<ReturnType<ModerationPorts['idempotency']['read']>>;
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
  deps: Pick<ModerationPorts, 'idempotency'>,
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
export function reusedKeyFailure(): ModerationFailure {
  return moderationFailure(
    'VALIDATION_FAILED',
    'IDEMPOTENCY_KEY_REUSED',
    'That idempotency key was already used for a different request.',
    { 'Idempotency-Key': 'REUSED_WITH_DIFFERENT_PAYLOAD' },
  );
}

/** The instant the injected clock reads, in `C-001` form. */
export function nowIso(deps: Pick<ModerationPorts, 'clock'>): string {
  return toIsoSeconds(deps.clock.now());
}

/**
 * Clears the cached public record a comment state change makes stale (`C-075`).
 *
 * A cache that refuses is not a reason to fail a change that has already been recorded: the pre-warmer
 * clears the page on its next pass, so the refusal is swallowed.
 */
export async function invalidateSubmissionPage(
  deps: Pick<ModerationPorts, 'submissions'> & { readonly cache?: CacheInvalidationPort },
  submissionId: string,
): Promise<void> {
  if (deps.cache === undefined) return;
  let reference: string | null;
  try {
    const submission = await deps.submissions.findById(submissionId);
    reference = submission === null ? null : submission.reference;
  } catch {
    // The page is stale for one more TTL; the write stands (`C-075`).
    return;
  }
  if (reference === null) return;
  try {
    await deps.cache.invalidate({ family: 'public_page', scopeId: reference });
  } catch {
    // The page is stale for one more TTL; the write stands (`C-075`).
  }
}

/** The refusal for an unauthenticated caller on a staff surface (`C-001`). */
function staffSessionRequired(): ModerationFailure {
  return moderationFailure(
    'UNAUTHENTICATED',
    'STAFF_SESSION_REQUIRED',
    'Sign in with a staff account to reach this surface.',
    {},
    { recoveryPath: '/admin/sign-in' },
  );
}

/** Refuses a caller who cannot moderate (`C-050`). */
export function requireModerator(caller: ModerationCaller): ModerationFailure | null {
  if (caller.kind === 'public') return staffSessionRequired();
  if (caller.kind !== 'staff' || caller.role !== 'moderator') {
    return moderationFailure(
      'FORBIDDEN_ROLE',
      'ROLE_NOT_PERMITTED',
      'This action needs a moderator session.',
    );
  }
  return null;
}

/** Refuses a caller who is not the external reviewer (`C-051`, `C-052`). */
export function requireReviewer(caller: ModerationCaller): ModerationFailure | null {
  if (caller.kind === 'public') return staffSessionRequired();
  if (caller.kind !== 'staff' || caller.role !== 'external_reviewer') {
    return moderationFailure(
      'FORBIDDEN_ROLE',
      'ROLE_NOT_PERMITTED',
      'This surface needs the external reviewer session.',
    );
  }
  return null;
}

/** Refuses a caller who may read neither the reviewer's queue nor a moderator's own removal log (`C-049`). */
export function requireModerationReader(caller: ModerationCaller): ModerationFailure | null {
  if (caller.kind === 'public') return staffSessionRequired();
  if (
    caller.kind !== 'staff' ||
    (caller.role !== 'moderator' && caller.role !== 'external_reviewer')
  ) {
    return moderationFailure(
      'FORBIDDEN_ROLE',
      'ROLE_NOT_PERMITTED',
      'The moderation log needs a moderator or external reviewer session.',
    );
  }
  return null;
}

/** Refuses a caller who is not the member who wrote the comment (`C-021`). */
export function requireMemberSession(caller: ModerationCaller): ModerationFailure | null {
  if (caller.kind === 'public') {
    return moderationFailure(
      'UNAUTHENTICATED',
      'MEMBER_SESSION_REQUIRED',
      'Sign in to appeal a removal.',
      {},
      { recoveryPath: '/sign-in' },
    );
  }
  if (caller.kind !== 'member') {
    return moderationFailure(
      'FORBIDDEN_ROLE',
      'MEMBER_SESSION_REQUIRED',
      'A staff or system session cannot appeal as a member.',
    );
  }
  return null;
}
