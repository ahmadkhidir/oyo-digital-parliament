/**
 * The effects the attachment use cases share (`C-090`, `C-001`).
 *
 * One audit event per state change, awaited and fatal to the write (`NFR-028`); an idempotent replay
 * that returns the recorded answer instead of a second write; and the caller checks every attachment
 * write performs itself rather than trusting a route handler (`packages/domain/AGENTS.md` Discipline).
 */
import type { ActorRole } from '../audit/index.ts';
import { appendAuditEvent } from '../audit/index.ts';
import {
  attachmentFailure,
  type AttachmentCaller,
  type AttachmentFailure,
} from './entities.ts';
import type { AttachmentDraftState, AttachmentPorts } from './ports.ts';

/** The audit fields an attachment action supplies about itself (`C-090`). */
export interface AttachmentAuditInput {
  readonly actorId: string;
  readonly actorRole: ActorRole;
  /** A stable dotted verb, for example `media.described`. */
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string;
  /** A stable token, never a filename, a description, a checksum or a storage reference. */
  readonly reason?: string;
  readonly occurredAt: string;
  readonly correlationId?: string;
}

/** Appends the one audit record for a state change; a refused append refuses the write. */
export async function appendAttachmentAudit(
  deps: Pick<AttachmentPorts, 'audit' | 'identifiers'>,
  input: AttachmentAuditInput,
): Promise<AttachmentFailure | null> {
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
  return attachmentFailure(appended.code, appended.cause, appended.message, appended.fields);
}

/** A stable fingerprint of a validated request (`C-001`). */
export function fingerprintOf(
  parts: readonly (string | number | boolean | null | undefined)[],
): string {
  return JSON.stringify(parts.map((part) => (part === undefined ? null : part)));
}

/** The outcome of looking a key up before a write (`C-001`). */
export type AttachmentReplayLookup<T> =
  | { readonly kind: 'none' }
  | { readonly kind: 'replay'; readonly result: T }
  | { readonly kind: 'mismatch' };

/** Looks up a previous answer for this idempotency key (`C-001`). */
export async function lookupReplay<T>(
  deps: Pick<AttachmentPorts, 'idempotency'>,
  key: string,
  fingerprint: string,
  isResult: (value: unknown) => value is T,
): Promise<AttachmentReplayLookup<T>> {
  let recorded: Awaited<ReturnType<AttachmentPorts['idempotency']['read']>>;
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
  deps: Pick<AttachmentPorts, 'idempotency'>,
  key: string,
  fingerprint: string,
  result: unknown,
  at: string,
): Promise<void> {
  try {
    await deps.idempotency.record(key, { fingerprint, result }, at);
  } catch {
    // The write succeeded; a replay store that refuses is the emitter's to repair (`C-001`).
  }
}

/** The refusal `C-001` requires when one key is reused for a different payload. */
export function reusedKeyFailure(): AttachmentFailure {
  return attachmentFailure(
    'VALIDATION_FAILED',
    'IDEMPOTENCY_KEY_REUSED',
    'That idempotency key was already used for a different request.',
    { 'Idempotency-Key': 'REUSED_WITH_DIFFERENT_PAYLOAD' },
  );
}

/** The `C-001` instant form, from an injected clock. */
export function toIsoSeconds(at: Date): string {
  return at.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** The instant the injected clock reads, in `C-001` form. */
export function nowIso(deps: Pick<AttachmentPorts, 'clock'>): string {
  return toIsoSeconds(deps.clock.now());
}

/** The refusal for an unauthenticated caller on a media write (`C-094`). */
export function memberSessionRequired(): AttachmentFailure {
  return attachmentFailure(
    'UNAUTHENTICATED',
    'MEMBER_SESSION_REQUIRED',
    'Sign in to change this attachment.',
    {},
    { recoveryPath: '/sign-in' },
  );
}

/**
 * Refuses a caller who may not hold a draft's attachment (`C-094`).
 *
 * A member writes their own draft; a ward organiser writes an assisted-intake draft. Every other role
 * and the unauthenticated reader are refused here, not by a rendered control.
 */
export function requireDraftWriter(caller: AttachmentCaller): AttachmentFailure | null {
  if (caller.kind === 'public') return memberSessionRequired();
  if (caller.kind === 'member') return null;
  if (caller.role === 'ward_organiser') return null;
  return attachmentFailure(
    'FORBIDDEN_ROLE',
    'ROLE_NOT_PERMITTED',
    'This attachment belongs to a member draft you may not change.',
  );
}

/**
 * Whether a ward organiser holds the ward a draft belongs to (`C-094`).
 *
 * Both wards must be known: a staff caller without one holds no ward, so it never owns assisted intake
 * for a draft. The media read authorises the same organiser against the draft's parent with this rule.
 */
export function organiserHoldsWard(
  caller: AttachmentCaller,
  wardId: string | undefined,
): boolean {
  return (
    caller.kind === 'staff' &&
    caller.role === 'ward_organiser' &&
    caller.wardId !== undefined &&
    wardId !== undefined &&
    caller.wardId === wardId
  );
}

/** Whether this caller may act on the named draft, by author or by an organiser's assisted intake. */
export function callerOwnsDraft(
  caller: AttachmentCaller,
  draft: Pick<AttachmentDraftState, 'authorId' | 'wardId'>,
): boolean {
  if (caller.kind === 'member') return draft.authorId === caller.memberId;
  if (caller.kind === 'staff') return organiserHoldsWard(caller, draft.wardId);
  return false;
}

/**
 * The refusal for a caller who does not hold the draft (`C-094`).
 *
 * An organiser reaching a ward they do not hold receives the contract's `DRAFT_NOT_OWNED`; a member
 * reaching another member's draft keeps the non-disclosing `DRAFT_NOT_FOUND` answer.
 */
export function draftOwnershipRefusal(
  caller: AttachmentCaller,
  draft: Pick<AttachmentDraftState, 'authorId' | 'wardId'>,
): AttachmentFailure | null {
  if (callerOwnsDraft(caller, draft)) return null;
  if (caller.kind === 'staff' && caller.role === 'ward_organiser') {
    return attachmentFailure(
      'POLICY_VIOLATION',
      'DRAFT_NOT_OWNED',
      'That draft belongs to a ward you do not hold.',
    );
  }
  return attachmentFailure('NOT_FOUND', 'DRAFT_NOT_FOUND', 'That draft is no longer available.');
}
