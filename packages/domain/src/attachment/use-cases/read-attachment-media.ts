/**
 * Authorising one media read (`FEAT-015`, `C-023`, `C-094`).
 *
 * The read is authorised against the parent's visibility, never against the `att_` identifier: a public
 * submission's media is public, a withheld or taken-down submission's media is served only to its author
 * and to a legal reviewer holding the case, and a draft's media only to the draft's author and the
 * ward organiser who holds the draft's ward. A submission
 * whose media was deleted under a legal duty answers `NOT_FOUND` to everyone, including its author,
 * because the deletion is the record. Deleted, invisible and unknown are one answer, so an identifier
 * never confirms that something existed.
 */
import {
  attachmentFailure,
  type AttachmentCaller,
  type AttachmentMediaAuthorized,
  type AttachmentRecord,
  type MediaVariant,
  type ReadAttachmentMediaResult,
} from '../entities.ts';
import {
  isAttachmentId,
  isVariantAvailable,
  mediaVisibilityOf,
  mediaVisibilityForSubmissionStatus,
} from '../policies.ts';
import type { AttachmentPorts } from '../ports.ts';
import { organiserHoldsWard } from '../support.ts';

/** The `C-094` media read request. */
export interface ReadAttachmentMediaInput {
  readonly attachmentId: string;
  /** `media` (default), `thumbnail`, or a video's `poster`. */
  readonly variant?: unknown;
}

/** Reads a variant of one attachment, or refuses without confirming it existed. */
export async function readAttachmentMedia(
  caller: AttachmentCaller,
  deps: Pick<AttachmentPorts, 'attachments'>,
  input: ReadAttachmentMediaInput,
): Promise<ReadAttachmentMediaResult> {
  const variant = readVariant(input.variant);
  if (variant === null) {
    return attachmentFailure(
      'VALIDATION_FAILED',
      'ATTACHMENT_VARIANT_INVALID',
      'Choose one of the media, thumbnail or poster variants.',
      { variant: 'ENUM_MISMATCH' },
    );
  }

  if (!isAttachmentId(input.attachmentId)) {
    return attachmentFailure(
      'NOT_FOUND',
      'ATTACHMENT_NOT_FOUND',
      'That media is not available.',
    );
  }

  let record: AttachmentRecord | null;
  try {
    record = await deps.attachments.findById(input.attachmentId);
  } catch {
    return attachmentFailure(
      'SERVICE_DEGRADED',
      'MEDIA_STORAGE_UNAVAILABLE',
      'The media could not be reached. Try again in a moment.',
    );
  }
  if (record === null || record.mediaDeletedAt !== undefined) {
    return attachmentFailure(
      'NOT_FOUND',
      'ATTACHMENT_NOT_FOUND',
      'That media is not available.',
    );
  }
  if (record.processingState !== 'processed') {
    // A queued, processing or failed attachment has no processed variant to serve yet (`C-094`).
    return attachmentFailure(
      'NOT_FOUND',
      'ATTACHMENT_NOT_FOUND',
      'That media is not available.',
    );
  }

  if (!isVariantAvailable(record.attachment.kind, variant)) {
    return attachmentFailure(
      'VALIDATION_FAILED',
      'ATTACHMENT_VARIANT_NOT_AVAILABLE',
      'That variant does not exist for this attachment.',
      { variant: 'ENUM_MISMATCH' },
    );
  }

  const visibility = mediaVisibilityOf(record.parent, record.mediaDeletedAt);
  if (visibility === 'deleted') {
    return attachmentFailure(
      'NOT_FOUND',
      'ATTACHMENT_NOT_FOUND',
      'That media is not available.',
    );
  }
  if (!mayRead(caller, record, visibility)) {
    return attachmentFailure(
      'NOT_FOUND',
      'ATTACHMENT_NOT_FOUND',
      'That media is not available.',
    );
  }

  const answer: AttachmentMediaAuthorized = {
    ok: true,
    attachmentId: record.attachment.id,
    variant,
    visibility,
    contentType: record.attachment.contentType,
  };
  return answer;
}

/** Reads the variant filter; absent means `media`, anything outside the three is refused. */
function readVariant(value: unknown): MediaVariant | null {
  if (value === undefined || value === null || value === '') return 'media';
  return value === 'media' || value === 'thumbnail' || value === 'poster' ? value : null;
}

/**
 * Whether this caller may read the variant at this visibility.
 *
 * A public attachment is public to every caller. A private one is served to its author and to a legal
 * reviewer holding a submission case; a draft's private media is the author's and the ward organiser
 * who holds its ward. Other staff and other members receive the same `NOT_FOUND` as an unknown
 * identifier.
 */
function mayRead(
  caller: AttachmentCaller,
  record: AttachmentRecord,
  visibility: Exclude<ReturnType<typeof mediaVisibilityOf>, 'deleted'>,
): boolean {
  if (visibility === 'public') return true;
  if (record.parent.kind === 'draft') {
    if (caller.kind === 'member') return caller.memberId === record.parent.authorId;
    return organiserHoldsWard(caller, record.parent.wardId);
  }
  if (caller.kind === 'member') return caller.memberId === record.parent.authorId;
  if (caller.kind === 'staff' && caller.role === 'legal_reviewer') return true;
  return false;
}

/** Whether a status keeps its media in the public record (`C-023`), exported for the record read. */
export function submissionStatusShowsMedia(status: Parameters<typeof mediaVisibilityForSubmissionStatus>[0]): boolean {
  return mediaVisibilityForSubmissionStatus(status) === 'public';
}
