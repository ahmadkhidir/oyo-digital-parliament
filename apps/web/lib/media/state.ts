/**
 * One attachment's processing and scan state (`C-094`, `screens/06-submission-form.md`).
 *
 * The form polls this while a capture is queued, processing or awaiting its scan, and uses the same
 * answer to show a thumbnail and to offer a retry. The answer names the `att_` identifier and a
 * same-origin path only once the variant exists; the storage reference, filename and checksum never
 * leave the server.
 *
 * @module media/state
 */
import { createAttachmentRepository, type AttachmentOwner, type Executor } from '@odp/db';
import {
  attachmentFailure,
  isAttachmentId,
  type AttachmentCaller,
  type AttachmentFailure,
} from '@odp/domain';
import type { Platform } from '@odp/platform';

/** The state read's contract fields, as `C-094` prints them. */
export interface AttachmentStateAnswer {
  readonly id: string;
  readonly kind: 'image' | 'video';
  readonly contentType: string;
  readonly byteSize: number;
  readonly width: number;
  readonly height: number;
  readonly durationSeconds: number | null;
  readonly position: number;
  readonly processingState: 'queued' | 'processing' | 'processed' | 'failed';
  readonly scanState: 'pending' | 'clean' | 'held';
  readonly failureCode: string | null;
  readonly thumbnailPath: string | null;
  readonly mediaPath: string | null;
  readonly posterPath: string | null;
  readonly createdAt: string;
}

/** The owner check a draft writer performs. */
function ownerOf(caller: AttachmentCaller): AttachmentOwner | null {
  if (caller.kind === 'member') return { memberId: caller.memberId };
  if (caller.kind === 'staff' && caller.role === 'ward_organiser') return { staffId: caller.staffId };
  return null;
}

/**
 * Reads one attachment's state for the caller, or refuses without confirming it existed.
 *
 * @param executor - The shared client.
 * @param platform - The composition root's media storage, for the same-origin paths.
 * @param caller - The member or ward organiser holding the draft.
 * @param draftId - The draft the attachment must belong to.
 * @param attachmentId - The `att_` identifier.
 */
export async function readAttachmentState(
  executor: Executor,
  platform: Platform,
  caller: AttachmentCaller,
  draftId: string,
  attachmentId: string,
): Promise<AttachmentStateAnswer | AttachmentFailure> {
  if (!isAttachmentId(attachmentId)) {
    return attachmentFailure('NOT_FOUND', 'ATTACHMENT_NOT_FOUND', 'That attachment does not exist.');
  }
  const owner = ownerOf(caller);
  if (owner === null) {
    return attachmentFailure(
      'FORBIDDEN_ROLE',
      'ROLE_NOT_PERMITTED',
      'This attachment belongs to a draft you may not read.',
    );
  }
  const row = await createAttachmentRepository(executor).findByIdForOwner(attachmentId, owner);
  if (row === null || row.draftId !== draftId) {
    return attachmentFailure('NOT_FOUND', 'ATTACHMENT_NOT_FOUND', 'That attachment does not exist.');
  }

  const processed = row.processingState === 'processed';
  return {
    id: row.id,
    kind: row.kind,
    contentType: row.contentType,
    byteSize: row.byteSize,
    width: row.width,
    height: row.height,
    durationSeconds: row.durationSeconds ?? null,
    position: row.position,
    processingState: row.processingState,
    scanState: row.scanState,
    failureCode: row.failureCode ?? null,
    thumbnailPath: processed ? platform.mediaStorage.readPath(row.id, 'thumbnail') : null,
    mediaPath: processed ? platform.mediaStorage.readPath(row.id, 'media') : null,
    posterPath: processed && row.kind === 'video' ? platform.mediaStorage.readPath(row.id, 'poster') : null,
    createdAt: row.createdAt,
  };
}
