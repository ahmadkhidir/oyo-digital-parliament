/**
 * Removing one attachment before publication (`C-094`, `FEAT-015`).
 *
 * A draft's attachment was never published, so removal deletes its stored media and every derived
 * variant and then its row: an abandoned upload leaves nothing behind. The write is idempotent on
 * the request key, so a repeated removal answers `204` and deletes nothing further.
 *
 * The attachment identifier is not a capability: the row is read through the owner check, so a
 * member reaches only their own draft and a ward organiser only a draft in a ward they hold.
 *
 * @module media/removal
 */
import {
  claimIdempotencyKey,
  completeIdempotencyClaim,
  createAttachmentRepository,
  createAuditEventRepository,
  withTransaction,
  type AttachmentOwner,
  type Database,
} from '@odp/db';
import {
  appendAuditEvent,
  attachmentFailure,
  isAttachmentId,
  toIsoSeconds,
  type AttachmentCaller,
  type AttachmentFailure,
  type RemoveAttachmentResult,
} from '@odp/domain';
import type { Platform } from '@odp/platform';
import { createAttachmentPorts } from './ports';

/** Carries a refusal out of a transaction so PostgreSQL rolls the partial write back. */
class Refused<T> {
  readonly failure: T;

  constructor(failure: T) {
    this.failure = failure;
  }
}

/** The owner check one caller performs on a stored attachment row. */
function ownerOf(caller: AttachmentCaller): AttachmentOwner | null {
  if (caller.kind === 'member') return { memberId: caller.memberId };
  if (caller.kind === 'staff' && caller.role === 'ward_organiser') return { staffId: caller.staffId };
  return null;
}

/** The actor the audit row names, never a display name or a telephone number (`C-090`). */
function actorOf(caller: AttachmentCaller): string {
  if (caller.kind === 'member') return caller.memberId;
  if (caller.kind === 'staff') return caller.staffId;
  return 'sys_unauthenticated';
}

/**
 * Removes one attachment held by the caller's unpublished draft.
 *
 * @param platform - The composition root's media storage.
 * @param database - The primary database handle the transaction opens on.
 * @param caller - The member or ward organiser holding the draft.
 * @param input - The draft, attachment and request key.
 */
export async function removeAttachment(
  platform: Platform,
  database: Database,
  caller: AttachmentCaller,
  input: {
    readonly draftId: string;
    readonly attachmentId: string;
    readonly idempotencyKey: string;
  },
): Promise<RemoveAttachmentResult> {
  if (caller.kind === 'public') {
    return attachmentFailure(
      'UNAUTHENTICATED',
      'MEMBER_SESSION_REQUIRED',
      'Sign in to change this attachment.',
      {},
      { recoveryPath: '/sign-in' },
    );
  }
  if (caller.kind === 'staff' && caller.role !== 'ward_organiser') {
    return attachmentFailure(
      'FORBIDDEN_ROLE',
      'ROLE_NOT_PERMITTED',
      'This attachment belongs to a draft you may not change.',
    );
  }
  if (!isAttachmentId(input.attachmentId)) {
    return attachmentFailure('NOT_FOUND', 'ATTACHMENT_NOT_FOUND', 'That attachment does not exist.');
  }
  const owner = ownerOf(caller);
  if (owner === null) {
    return attachmentFailure('FORBIDDEN_ROLE', 'ROLE_NOT_PERMITTED', 'This role may not remove media.');
  }

  const now = toIsoSeconds(platform.clock.now());
  const expiresAt = toIsoSeconds(new Date(platform.clock.now().getTime() + 24 * 60 * 60 * 1000));
  const fingerprint = JSON.stringify(['attachment.remove', input.draftId, input.attachmentId]);

  try {
    return await withTransaction(async (transaction) => {
      const claim = await claimIdempotencyKey(transaction, {
        scope: 'attachment',
        key: input.idempotencyKey,
        fingerprint,
        now,
        expiresAt,
      });
      if (claim.kind === 'conflict') {
        throw new Refused(
          attachmentFailure(
            'VALIDATION_FAILED',
            'IDEMPOTENCY_KEY_REUSED',
            'That idempotency key was already used for a different request.',
            { 'Idempotency-Key': 'REUSED_WITH_DIFFERENT_PAYLOAD' },
          ),
        );
      }
      if (claim.kind === 'replay') return { ok: true, removed: true };

      const rows = createAttachmentRepository(transaction);
      const owned = await rows.findByIdForOwner(input.attachmentId, owner);
      if (owned === null || owned.draftId !== input.draftId) {
        throw new Refused(
          attachmentFailure('NOT_FOUND', 'ATTACHMENT_NOT_FOUND', 'That attachment does not exist.'),
        );
      }
      if (owned.submissionId !== undefined) {
        throw new Refused(
          attachmentFailure(
            'POLICY_VIOLATION',
            'DRAFT_ALREADY_PUBLISHED',
            'This attachment belongs to a published submission and cannot be removed here.',
          ),
        );
      }

      // The audit row is appended before any removal, so a refused append leaves both the row and
      // its media in place rather than a half-removed attachment.
      const appended = await appendAuditEvent(
        { store: createAuditEventRepository(transaction), identifiers: platform.ids },
        {
          actorId: actorOf(caller),
          actorRole: caller.kind === 'staff' ? 'ward_organiser' : 'member',
          action: 'media.removed',
          entityType: 'Attachment',
          entityId: input.attachmentId,
          reason: 'ATTACHMENT_REMOVED_BEFORE_PUBLICATION',
          occurredAt: now,
          ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
        },
      );
      if (!appended.ok) {
        throw new Refused(
          attachmentFailure(appended.code, appended.cause, appended.message, appended.fields),
        );
      }

      const deleted = await rows.deleteDraftMedia(input.attachmentId, input.draftId);
      if (deleted === null) {
        throw new Refused(
          attachmentFailure('NOT_FOUND', 'ATTACHMENT_NOT_FOUND', 'That attachment does not exist.'),
        );
      }
      try {
        await createAttachmentPorts(transaction, platform).media.deleteStoredMedia(
          deleted.storageReference,
        );
      } catch {
        throw new Refused(
          attachmentFailure(
            'SERVICE_DEGRADED',
            'MEDIA_STORAGE_UNAVAILABLE',
            'The media could not be discarded just now. Try again in a moment.',
          ),
        );
      }

      await completeIdempotencyClaim(transaction, {
        scope: 'attachment',
        key: input.idempotencyKey,
        fingerprint,
        response: { ok: true, removed: true },
      });
      return { ok: true, removed: true };
    }, database);
  } catch (error) {
    if (error instanceof Refused) return error.failure as AttachmentFailure;
    throw error;
  }
}
