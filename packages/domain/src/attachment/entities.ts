/**
 * The evidence-attachment domain types (`schema.md` Attachment; `FEAT-015`, `C-014`, `C-023`, `C-054`,
 * `C-067`, `C-094`).
 *
 * Field names and enum spellings mirror `schema.md` verbatim, so a projection to `packages/db` and to the
 * wire stays a rename-free mapping. Two facts the contracts define are carried beside the entity rather
 * than as entity properties, because `schema.md` gives the entity no column for them:
 *
 * - `processingState` and `failureCode` are the `C-094` upload lifecycle, not entity data;
 * - `mediaDeletedAt` is the legal-duty removal `C-054` records on `LegalReview`, reflected here so a read
 *   can answer without the review and without confirming that media once existed (`C-094`).
 *
 * An attachment carries no moderation or publication status of its own. Its visibility is its parent's
 * visibility, and `mediaVisibilityOf` in `policies.ts` is the only place that derivation is written.
 */
import type {
  SubmissionCaller,
  SubmissionDraftStatus,
  SubmissionStatus,
} from '../submissions/entities.ts';

/** `Attachment.kind` - an image, or the one short video a submission may carry. */
export const ATTACHMENT_KINDS = ['image', 'video'] as const;
export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number];

/** `Attachment.contentType` - the accepted formats, after processing (`FEAT-015`, `C-094`). */
export const ATTACHMENT_CONTENT_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'video/mp4',
] as const;
export type AttachmentContentType = (typeof ATTACHMENT_CONTENT_TYPES)[number];

/** `Attachment.scanState` - the only pre-publication gate (`FEAT-015`). */
export const ATTACHMENT_SCAN_STATES = ['pending', 'clean', 'held'] as const;
export type AttachmentScanState = (typeof ATTACHMENT_SCAN_STATES)[number];

/**
 * The `C-094` processing lifecycle.
 *
 * A contract field rather than an entity property: `schema.md` records the scan result but leaves
 * processing to the queue, and the upload answer reports this state so the form can show progress.
 */
export const ATTACHMENT_PROCESSING_STATES = [
  'queued',
  'processing',
  'processed',
  'failed',
] as const;
export type AttachmentProcessingState = (typeof ATTACHMENT_PROCESSING_STATES)[number];

/** The `C-094` reason a failed attachment cannot publish. */
export const ATTACHMENT_PROCESSING_FAILURE_CODES = [
  'TRANSCODE_FAILED',
  'SCAN_UNAVAILABLE',
  'STORAGE_UNAVAILABLE',
  'CORRUPT_MEDIA',
] as const;
export type AttachmentProcessingFailureCode =
  (typeof ATTACHMENT_PROCESSING_FAILURE_CODES)[number];

/** `C-094`: the variants the authorised media route serves. */
export const MEDIA_VARIANTS = ['media', 'thumbnail', 'poster'] as const;
export type MediaVariant = (typeof MEDIA_VARIANTS)[number];

/** `C-054`: media visibility is the submission's visibility, or the legal-duty deletion. */
export const MEDIA_VISIBILITIES = ['public', 'private', 'deleted'] as const;
export type MediaVisibility = (typeof MEDIA_VISIBILITIES)[number];

/** `C-001` form of an attachment identifier; never a storage address. */
export const ATTACHMENT_ID_PATTERN = /^att_[0-9A-Z]{4,26}$/;

/** `schema.md` Attachment, exactly as the entity declares it. */
export interface Attachment {
  readonly id: string;
  /** Present once the attachment belongs to a published submission. */
  readonly submissionId?: string;
  /** Present while the attachment is held by an unpublished draft. */
  readonly draftId?: string;
  readonly kind: AttachmentKind;
  /** Opaque; never published, logged, cached or sent to a model (`C-001`, `C-094`). */
  readonly storageReference: string;
  readonly contentType: AttachmentContentType;
  readonly byteSize: number;
  readonly width: number;
  readonly height: number;
  /** A video's length; absent for an image (`schema.md`). */
  readonly durationSeconds?: number;
  readonly checksum: string;
  readonly scanState: AttachmentScanState;
  readonly altText?: string;
  readonly caption?: string;
  readonly position: number;
  readonly createdAt: string;
}

/** The entity plus the processing lifecycle `C-094` reports. */
export interface AttachmentState {
  readonly attachment: Attachment;
  readonly processingState: AttachmentProcessingState;
  /** Present only when `processingState` is `failed` (`C-094`). */
  readonly failureCode?: AttachmentProcessingFailureCode;
}

/** Which parent holds an attachment, and the facts a visibility decision turns on. */
export type AttachmentParent =
  | {
      readonly kind: 'draft';
      readonly draftId: string;
      readonly authorId: string;
      readonly wardId?: string;
      readonly status: SubmissionDraftStatus;
    }
  | {
      readonly kind: 'submission';
      readonly submissionId: string;
      readonly reference: string;
      readonly authorId: string;
      readonly status: SubmissionStatus;
      /** The open legal case, when the submission was held for a scan match or a declaration. */
      readonly legalReviewId?: string;
    };

/**
 * One attachment as a read sees it.
 *
 * `mediaDeletedAt` is set after a legal-duty deletion. The row remains, because that removal is the
 * record; the bytes and every derived variant are gone (`C-054`, `FEAT-015`).
 */
export interface AttachmentRecord extends AttachmentState {
  readonly parent: AttachmentParent;
  readonly mediaDeletedAt?: string;
}

/**
 * The staff caller, carrying the ward a ward organiser holds (`C-094`).
 *
 * Assisted intake is scoped to the organiser's ward, and the submission caller carries no ward, so the
 * ward travels with this module's caller form rather than being inferred from the draft.
 */
type AttachmentStaffCaller = Extract<SubmissionCaller, { kind: 'staff' }> & {
  /** The ward the organiser holds; the draft's ward is the ownership check. */
  readonly wardId?: string;
};

/** Who is asking; the submission module's caller form, extended for the organiser's held ward. */
export type AttachmentCaller =
  | Exclude<SubmissionCaller, { kind: 'staff' }>
  | AttachmentStaffCaller;

/** The `C-001` failure codes an attachment operation can return. */
export type AttachmentFailureCode =
  | 'VALIDATION_FAILED'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN_ROLE'
  | 'NOT_FOUND'
  | 'POLICY_VIOLATION'
  | 'RATE_LIMITED'
  | 'SERVICE_DEGRADED';

/** A field-level reason token from the frozen `C-001` set. */
export type AttachmentFieldReason =
  | 'REQUIRED'
  | 'PATTERN_MISMATCH'
  | 'OUT_OF_BAND'
  | 'TOO_SHORT'
  | 'TOO_LONG'
  | 'ENUM_MISMATCH'
  | 'UNKNOWN_FIELD'
  | 'NOT_FOUND'
  | 'REUSED_WITH_DIFFERENT_PAYLOAD';

/** Recovery metadata a refusal carries where its contract defines one (`C-001`). */
export interface AttachmentFailureMeta {
  /** `C-001`: the request's retry window, in seconds. */
  readonly retryAfterSeconds?: number;
  /** `C-001`: the page a refused caller is sent to. */
  readonly recoveryPath?: string;
}

/** A refused attachment operation, in the `C-001` shape the route handler wraps. */
export interface AttachmentFailure {
  readonly ok: false;
  readonly code: AttachmentFailureCode;
  /** Stable upper-snake token naming the specific reason. */
  readonly cause: string;
  /** One sentence for the operator; never echoes the refused value back. */
  readonly message: string;
  readonly fields: Readonly<Record<string, AttachmentFieldReason>>;
  readonly meta?: AttachmentFailureMeta;
}

/** Builds a refusal. Kept beside the shapes so every use case reports the same parts. */
export function attachmentFailure(
  code: AttachmentFailureCode,
  cause: string,
  message: string,
  fields: Readonly<Record<string, AttachmentFieldReason>> = {},
  meta?: AttachmentFailureMeta,
): AttachmentFailure {
  return meta === undefined
    ? { ok: false, code, cause, message, fields }
    : { ok: false, code, cause, message, fields, meta };
}

/** Whether a value is an attachment refusal. */
export function isAttachmentFailure(value: unknown): value is AttachmentFailure {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    record['ok'] === false &&
    typeof record['code'] === 'string' &&
    typeof record['cause'] === 'string' &&
    typeof record['message'] === 'string'
  );
}

/** One accepted upload: the position the server assigned (`C-094`). */
export interface AttachmentAdmission {
  readonly ok: true;
  readonly kind: AttachmentKind;
  readonly contentType: AttachmentContentType;
  readonly byteSize: number;
  /** Images take the next free place from 1 to 5; the video takes 6. */
  readonly position: number;
}

/** The upload admission, or the refusal that stopped it. */
export type AttachmentAdmissionResult = AttachmentAdmission | AttachmentFailure;

/** The `C-094` description write answer. */
export interface AttachmentDescribed {
  readonly ok: true;
  readonly attachment: Attachment;
}

/** The description result, or the refusal that stopped it. */
export type DescribeAttachmentResult = AttachmentDescribed | AttachmentFailure;

/**
 * The authorisation answer for `C-094`'s media read.
 *
 * The route handler streams the bytes; this result states which variant the caller may read and the
 * parent visibility it was authorised against. Deleted and invisible media are one `NOT_FOUND`, so an
 * identifier never confirms that something once existed.
 */
export interface AttachmentMediaAuthorized {
  readonly ok: true;
  readonly attachmentId: string;
  readonly variant: MediaVariant;
  readonly visibility: Exclude<MediaVisibility, 'deleted'>;
  readonly contentType: AttachmentContentType;
}

/** The media read, or the refusal that stopped it. */
export type ReadAttachmentMediaResult = AttachmentMediaAuthorized | AttachmentFailure;

/** One attachment as a member's data export copies it (`C-067`). */
export interface AttachmentExportItem {
  readonly attachment: Attachment;
  /** False when the media was deleted under a legal duty and cannot be copied. */
  readonly mediaAvailable: boolean;
}

/** The data-export selection (`C-067`): what may be copied and what the export must count. */
export interface AttachmentExportSelection {
  readonly items: readonly AttachmentExportItem[];
  /** Attachments omitted because a legal duty removed their media. */
  readonly unavailableCount: number;
}

/** The `C-094` removal answer (`204` carries no body). */
export interface AttachmentRemoved {
  readonly ok: true;
  readonly removed: true;
}

/** The removal result, or the refusal that stopped it. */
export type RemoveAttachmentResult = AttachmentRemoved | AttachmentFailure;
