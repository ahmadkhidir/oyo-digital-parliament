/**
 * The attachment invariants (`FEAT-015`, `C-014`, `C-023`, `C-054`, `C-067`, `C-094`).
 *
 * Everything here is pure and total: no I/O, no clock read, no mutation. The limits the upload route
 * refuses before a transfer, the description each kind requires, the publication gate `C-014` applies,
 * the visibility rule that makes media leave and return with its submission, and the one legal-duty
 * deletion are written once so the upload route, the publication use case, the media read and the legal
 * decision cannot disagree about them (`packages/domain/AGENTS.md` Discipline).
 */
import type { SubmissionFieldReason, SubmissionStatus } from '../submissions/entities.ts';
import type {
  Attachment,
  AttachmentContentType,
  AttachmentFieldReason,
  AttachmentKind,
  AttachmentParent,
  AttachmentProcessingState,
  AttachmentScanState,
  AttachmentState,
  MediaVariant,
  MediaVisibility,
} from './entities.ts';
import {
  ATTACHMENT_CONTENT_TYPES,
  ATTACHMENT_ID_PATTERN,
  ATTACHMENT_KINDS,
} from './entities.ts';

/** Five images and one video, in that order (`FEAT-015`, `C-014`, `C-094`). */
export const MAX_IMAGES = 5;
export const MAX_VIDEOS = 1;
export const MAX_ATTACHMENTS = MAX_IMAGES + MAX_VIDEOS;

/** The position a submission's one video occupies (`C-094`). */
export const VIDEO_POSITION = 6;

/** An accepted image is at most 5 MB; a video at most 25 MB and 30 seconds (`FEAT-015`). */
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const VIDEO_MAX_BYTES = 25 * 1024 * 1024;
export const VIDEO_MAX_DURATION_SECONDS = 30;

/** An image is reduced to a 2048-pixel longest edge; a video to 1280 pixels wide (`FEAT-015`). */
export const IMAGE_LONGEST_EDGE = 2048;
export const VIDEO_WIDTH = 1280;

/** `schema.md` `Attachment.altText` and `Attachment.caption` maximum. */
export const DESCRIPTION_MAX_LENGTH = 300;

/** The next free image position from 1 to 5, or 6 for a video (`C-094`). */
export function positionFor(kind: AttachmentKind, held: readonly Pick<Attachment, 'kind' | 'position'>[]): number {
  if (kind === 'video') return VIDEO_POSITION;
  const taken = new Set(
    held.filter((row) => row.kind === 'image').map((row) => row.position),
  );
  for (let position = 1; position <= MAX_IMAGES; position += 1) {
    if (!taken.has(position)) return position;
  }
  return MAX_IMAGES;
}

/** The kind an accepted content type belongs to, or `null` outside the four accepted formats. */
export function attachmentKindFor(contentType: unknown): AttachmentKind | null {
  if (contentType === 'video/mp4') return 'video';
  if (
    contentType === 'image/jpeg' ||
    contentType === 'image/png' ||
    contentType === 'image/webp'
  ) {
    return 'image';
  }
  return null;
}

/** Whether a value is a `C-001` attachment identifier. */
export function isAttachmentId(value: unknown): value is string {
  return typeof value === 'string' && ATTACHMENT_ID_PATTERN.test(value);
}

/** Whether a content type is one of the four accepted formats. */
export function isAcceptedContentType(value: unknown): value is AttachmentContentType {
  return typeof value === 'string' && (ATTACHMENT_CONTENT_TYPES as readonly string[]).includes(value);
}

/** Whether a value is one of the two attachment kinds. */
export function isAttachmentKind(value: unknown): value is AttachmentKind {
  return typeof value === 'string' && (ATTACHMENT_KINDS as readonly string[]).includes(value);
}

/** The description field an attachment of this kind requires (`FEAT-015`). */
export function descriptionFieldFor(kind: AttachmentKind): 'altText' | 'caption' {
  return kind === 'image' ? 'altText' : 'caption';
}

/** The variants a kind can serve; a poster frame belongs to a video alone (`C-094`). */
export function mediaVariantsFor(kind: AttachmentKind): readonly MediaVariant[] {
  return kind === 'video' ? ['media', 'thumbnail', 'poster'] : ['media', 'thumbnail'];
}

/** Whether a variant is available for this kind (`C-094` `VARIANT_NOT_AVAILABLE`). */
export function isVariantAvailable(kind: AttachmentKind, variant: MediaVariant): boolean {
  return mediaVariantsFor(kind).includes(variant);
}

/** The description the author wrote for this attachment, or `undefined` (`FEAT-015`). */
export function descriptionOf(
  attachment: Pick<Attachment, 'kind' | 'altText' | 'caption'>,
): string | undefined {
  return attachment.kind === 'image' ? attachment.altText : attachment.caption;
}

/** Whether an attachment carries the description its kind requires (`C-014`). */
export function hasRequiredDescription(
  attachment: Pick<Attachment, 'kind' | 'altText' | 'caption'>,
): boolean {
  const description = descriptionOf(attachment);
  return description !== undefined && description.trim().length > 0;
}

/**
 * The publication state an attachment set produces (`C-014`).
 *
 * A scan match holds the whole submission; a clean set publishes. The gate is the scan alone: no
 * person reviews media before publication (`FEAT-015`).
 */
export type AttachmentGateRelease =
  | { readonly publication: 'published' }
  | { readonly publication: 'withheld'; readonly heldAttachmentIds: readonly string[] };

/** One attachment as the publication gate needs it. */
export interface GateAttachment {
  readonly id: string;
  readonly kind: AttachmentKind;
  readonly position: number;
  /** The draft the attachment belongs to; compared with the draft being published (`C-014`). */
  readonly draftId?: string;
  readonly processingState: AttachmentProcessingState;
  readonly scanState: AttachmentScanState;
  readonly altText?: string;
  readonly caption?: string;
}

/** One stable policy cause the gate reports with the attachment it names. */
export interface GateCause {
  readonly cause:
    | 'ATTACHMENT_NOT_OWNED'
    | 'ATTACHMENT_OMITTED'
    | 'ATTACHMENT_PROCESSING'
    | 'ATTACHMENT_PROCESSING_FAILED'
    | 'ATTACHMENT_SCAN_PENDING'
    | 'ATTACHMENT_LIMIT_EXCEEDED';
  readonly attachmentId?: string;
}

/** A refused gate: every field and every cause, not merely the first (`C-014`). */
export interface AttachmentGateRefused {
  readonly ok: false;
  readonly fields: Readonly<Record<string, SubmissionFieldReason>>;
  readonly causes: readonly GateCause[];
}

/** An accepted gate: the submission may publish, or is created withheld by a scan match. */
export interface AttachmentGateAccepted {
  readonly ok: true;
  readonly release: AttachmentGateRelease;
}

/** The publication gate's answer (`C-014`). */
export type AttachmentPublicationGate = AttachmentGateAccepted | AttachmentGateRefused;

/**
 * Applies the publication gate (`C-014`, `FEAT-015`).
 *
 * The request names every attachment the draft holds. The gate refuses when one is owned by another
 * draft, omitted by the request, still queued or processing, failed, or awaiting its scan. When nothing
 * else stops publication and any scan matched, the answer is `withheld` with the identifiers the legal
 * reviewer must see: the whole submission and every one of its media stay private until that decision.
 *
 * @param input - The draft, every attachment it holds, the named attachments in request order, and the
 *   identifiers the request named.
 */
export function attachmentPublicationGate(input: {
  readonly draftId?: string | null;
  readonly heldByDraft: readonly GateAttachment[];
  readonly named: readonly GateAttachment[];
  /** The identifiers the request named, in order; undefined when the draft holds none. */
  readonly requestedIds?: readonly string[] | null;
}): AttachmentPublicationGate {
  const fields: Record<string, SubmissionFieldReason> = {};
  const causes: GateCause[] = [];
  const requested = input.requestedIds ?? [];
  const heldIds = new Set(input.heldByDraft.map((row) => row.id));
  const namedIds = new Set(input.named.map((row) => row.id));

  if (requested.length > MAX_ATTACHMENTS) fields['attachmentIds'] = 'OUT_OF_BAND';
  const requestedImages = input.named.filter((row) => row.kind === 'image').length;
  const requestedVideos = input.named.filter((row) => row.kind === 'video').length;
  if (requestedImages > MAX_IMAGES || requestedVideos > MAX_VIDEOS) {
    fields['attachmentIds'] = 'OUT_OF_BAND';
    causes.push({ cause: 'ATTACHMENT_LIMIT_EXCEEDED' });
  }

  for (const id of requested) {
    if (!namedIds.has(id)) causes.push({ cause: 'ATTACHMENT_NOT_OWNED', attachmentId: id });
  }

  for (const id of heldIds) {
    if (!requested.includes(id)) causes.push({ cause: 'ATTACHMENT_OMITTED', attachmentId: id });
  }

  const heldAttachmentIds: string[] = [];
  input.named.forEach((attachment, index) => {
    if (
      attachment.draftId === undefined ||
      input.draftId === undefined ||
      input.draftId === null ||
      attachment.draftId !== input.draftId
    ) {
      causes.push({ cause: 'ATTACHMENT_NOT_OWNED', attachmentId: attachment.id });
    }

    switch (attachment.processingState) {
      case 'queued':
      case 'processing':
        causes.push({ cause: 'ATTACHMENT_PROCESSING', attachmentId: attachment.id });
        break;
      case 'failed':
        causes.push({ cause: 'ATTACHMENT_PROCESSING_FAILED', attachmentId: attachment.id });
        break;
      case 'processed':
        break;
    }

    if (attachment.scanState === 'pending') {
      causes.push({ cause: 'ATTACHMENT_SCAN_PENDING', attachmentId: attachment.id });
    }
    if (attachment.scanState === 'held') heldAttachmentIds.push(attachment.id);

    if (!hasRequiredDescription(attachment)) {
      fields[`attachments[${String(index)}].${descriptionFieldFor(attachment.kind)}`] = 'REQUIRED';
    }
  });

  if (Object.keys(fields).length > 0 || causes.length > 0) {
    return { ok: false, fields, causes };
  }
  if (heldAttachmentIds.length > 0) {
    return { ok: true, release: { publication: 'withheld', heldAttachmentIds } };
  }
  return { ok: true, release: { publication: 'published' } };
}

/**
 * Whether the draft may attach one more file of this kind (`C-094`).
 *
 * Counted against what the draft holds, including an upload still queued: a sixth image is refused
 * before the transfer, not after it.
 */
export function canAcceptAnother(input: {
  readonly kind: AttachmentKind;
  readonly held: readonly Pick<Attachment, 'kind'>[];
}): boolean {
  const images = input.held.filter((row) => row.kind === 'image').length;
  const videos = input.held.filter((row) => row.kind === 'video').length;
  return input.kind === 'image' ? images < MAX_IMAGES : videos < MAX_VIDEOS;
}

/** A value read from an untrusted upload request, or the fields that stopped it. */
export type UploadReading =
  | {
      readonly ok: true;
      readonly kind: AttachmentKind;
      readonly contentType: AttachmentContentType;
      readonly byteSize: number;
      readonly durationSeconds?: number;
    }
  | { readonly ok: false; readonly fields: Readonly<Record<string, AttachmentFieldReason>> };

/** Reads an uploaded file against the accepted formats and limits (`FEAT-015`, `C-094`). */
export function readAttachmentFile(input: {
  readonly contentType: unknown;
  readonly byteSize: unknown;
  readonly durationSeconds?: unknown;
}): UploadReading {
  const fields: Record<string, AttachmentFieldReason> = {};
  const kind = attachmentKindFor(input.contentType);
  if (typeof input.contentType !== 'string' || input.contentType === '') {
    fields['file'] = 'REQUIRED';
  } else if (kind === null) {
    fields['file'] = 'ENUM_MISMATCH';
  }

  if (typeof input.byteSize !== 'number' || !Number.isFinite(input.byteSize)) {
    fields['file'] = fields['file'] ?? 'REQUIRED';
  } else if (!Number.isInteger(input.byteSize) || input.byteSize < 1) {
    fields['file'] = 'OUT_OF_BAND';
  }

  if (kind === 'image' && typeof input.byteSize === 'number' && input.byteSize > IMAGE_MAX_BYTES) {
    fields['file'] = 'OUT_OF_BAND';
  }
  if (kind === 'video' && typeof input.byteSize === 'number' && input.byteSize > VIDEO_MAX_BYTES) {
    fields['file'] = 'OUT_OF_BAND';
  }
  if (
    kind === 'video' &&
    input.durationSeconds !== undefined &&
    input.durationSeconds !== null &&
    (typeof input.durationSeconds !== 'number' ||
      !Number.isInteger(input.durationSeconds) ||
      input.durationSeconds < 1 ||
      input.durationSeconds > VIDEO_MAX_DURATION_SECONDS)
  ) {
    fields['file'] = 'OUT_OF_BAND';
  }

  if (Object.keys(fields).length > 0 || kind === null) return { ok: false, fields };
  return {
    ok: true,
    kind,
    contentType: input.contentType as AttachmentContentType,
    byteSize: input.byteSize as number,
    ...(typeof input.durationSeconds === 'number'
      ? { durationSeconds: input.durationSeconds }
      : {}),
  };
}

/** The description write's validated value, or the fields that stopped it (`C-094`). */
export type DescriptionReading =
  | {
      readonly ok: true;
      readonly field: 'altText' | 'caption';
      /** `null` clears the description; otherwise the author's text with its edges trimmed. */
      readonly value: string | null;
    }
  | { readonly ok: false; readonly fields: Readonly<Record<string, AttachmentFieldReason>> };

/**
 * Reads one description write for an attachment of a known kind (`C-094`).
 *
 * Exactly one of `altText` and `caption` may be present, and it must match the kind: an image takes alt
 * text, a video a caption. A `null` or whitespace-only value clears it. The kind's own field may be
 * absent only when the caller is clearing; the route always sends one.
 */
export function readAttachmentDescription(input: {
  readonly kind: AttachmentKind;
  readonly altText?: unknown;
  readonly caption?: unknown;
}): DescriptionReading {
  const fields: Record<string, AttachmentFieldReason> = {};
  const expected = descriptionFieldFor(input.kind);
  const other = expected === 'altText' ? 'caption' : 'altText';
  const present = input[expected];
  const otherPresent = input[other];

  if (otherPresent !== undefined && otherPresent !== null && otherPresent !== '') {
    fields[other] = 'ENUM_MISMATCH';
  }
  if (present === undefined) {
    fields[expected] = 'REQUIRED';
  } else if (present !== null && typeof present !== 'string') {
    fields[expected] = 'PATTERN_MISMATCH';
  } else if (typeof present === 'string' && present.trim().length > DESCRIPTION_MAX_LENGTH) {
    fields[expected] = 'TOO_LONG';
  }

  if (Object.keys(fields).length > 0) return { ok: false, fields };
  const value = typeof present === 'string' && present.trim().length > 0 ? present.trim() : null;
  return { ok: true, field: expected, value };
}

/**
 * The visibility of a parent's media (`FEAT-015`, `C-023`, `C-054`).
 *
 * Media has no visibility of its own. It is public exactly while its submission is readable, private
 * while a submission is withheld or out of area (and always for a draft), and gone once the law required
 * its removal. A restore is this same derivation: the submission becomes readable and the media returns
 * with it, no separate media state to flip.
 */
export function mediaVisibilityOf(
  parent: AttachmentParent,
  mediaDeletedAt?: string,
): MediaVisibility {
  if (mediaDeletedAt !== undefined) return 'deleted';
  if (parent.kind === 'draft') return 'private';
  return mediaVisibilityForSubmissionStatus(parent.status);
}

/** The visibility a submission status gives its media (`C-023`, `C-054`). */
export function mediaVisibilityForSubmissionStatus(status: SubmissionStatus): MediaVisibility {
  switch (status) {
    case 'awaiting_decision':
    case 'decided':
    case 'withdrawn':
      return 'public';
    case 'withheld':
    case 'out_of_area':
      return 'private';
  }
}

/**
 * Whether a legal-duty deletion is permitted (`C-054`).
 *
 * The one path that deletes media. It needs a takedown, the `illegal_content` category and a submission
 * case; anything else is refused rather than reinterpreted.
 */
export function mediaDeletionIsPermitted(input: {
  readonly status: string;
  readonly reasonCategory: string;
  readonly caseType: 'submission' | 'comment' | null;
}): boolean {
  return (
    input.status === 'takedown' &&
    input.reasonCategory === 'illegal_content' &&
    input.caseType === 'submission'
  );
}

/** How a member's data request treats one attachment (`C-067`, `FEAT-015`). */
export type AttachmentDataDisposition = 'copy' | 'omitted' | 'discarded';

/**
 * Reads what a data request does with one attachment (`C-067`).
 *
 * A draft's media is discarded because it was never published; a published, withheld or taken-down
 * submission keeps its media with the submission when the author is anonymised; media a legal duty
 * removed is omitted and counted.
 */
export function dataDispositionOf(
  record: Pick<AttachmentRecordLike, 'parent' | 'mediaDeletedAt'>,
): AttachmentDataDisposition {
  if (record.parent.kind === 'draft') return 'discarded';
  if (record.mediaDeletedAt !== undefined) return 'omitted';
  return 'copy';
}

/** The smallest parent shape the data-rights rule reads. */
interface AttachmentRecordLike {
  readonly parent: AttachmentParent;
  readonly mediaDeletedAt?: string;
}

/** The byte-size band `EVT-049` may carry; never the exact size or a filename (`analytics.md`). */
export function byteSizeBandOf(byteSize: number): 'under_1mb' | '1mb_to_5mb' | 'over_5mb' {
  if (byteSize < 1024 * 1024) return 'under_1mb';
  if (byteSize <= IMAGE_MAX_BYTES) return '1mb_to_5mb';
  return 'over_5mb';
}

/** A stable token for the scan outcome, for the audit reason (`C-090`). */
export function scanReasonOf(scanState: AttachmentScanState): string {
  switch (scanState) {
    case 'clean':
      return 'MEDIA_SCAN_CLEAN';
    case 'held':
      return 'MEDIA_SCAN_HELD';
    case 'pending':
      return 'MEDIA_SCAN_PENDING';
  }
}

/** The attachment rows a draft holds, in position order (`C-014`, `C-094`). */
export function byPosition<T extends { readonly position: number }>(rows: readonly T[]): T[] {
  return [...rows].sort((left, right) => left.position - right.position);
}

/** The `AttachmentState` rows a parent holds, projected for the gate. */
export function gateItemsOf(
  rows: readonly (AttachmentState & { readonly draftId?: string | null })[],
): GateAttachment[] {
  return rows.map((row) => ({
    id: row.attachment.id,
    kind: row.attachment.kind,
    position: row.attachment.position,
    ...(row.draftId === undefined || row.draftId === null ? {} : { draftId: row.draftId }),
    processingState: row.processingState,
    scanState: row.attachment.scanState,
    ...(row.attachment.altText === undefined ? {} : { altText: row.attachment.altText }),
    ...(row.attachment.caption === undefined ? {} : { caption: row.attachment.caption }),
  }));
}
