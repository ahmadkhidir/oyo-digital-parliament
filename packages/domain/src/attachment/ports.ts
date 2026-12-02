/**
 * The effects the attachment use cases cannot perform themselves (`C-014`, `C-054`, `C-067`, `C-094`).
 *
 * One interface per aggregate the module reads or writes: the draft and submission a media row hangs
 * from, the attachment rows themselves, the object store's delete, the audit append, the clock, the
 * identifier generator and the idempotency store. A repository adapter can satisfy these structurally
 * without importing this file; the domain never reaches for an ambient dependency
 * (`packages/domain/AGENTS.md` Discipline).
 */
import type { AuditAppendPort } from '../audit/index.ts';
import type { ClockPort } from '../ports/clock.ts';
import type { IdentifierPort } from '../ports/identifiers.ts';
import type { SubmissionDraftStatus, SubmissionStatus } from '../submissions/entities.ts';
import type { Attachment, AttachmentRecord } from './entities.ts';

/** The draft facts an attachment operation checks (`C-094`). */
export interface AttachmentDraftState {
  readonly id: string;
  readonly authorId: string;
  readonly wardId?: string;
  readonly status: SubmissionDraftStatus;
  readonly expiresAt: string;
}

/** Reads and writes the draft an attachment hangs from (`C-012`, `C-094`). */
export interface AttachmentDraftPort {
  findById(draftId: string): Promise<AttachmentDraftState | null>;
}

/** The submission facts a visibility decision checks (`C-023`, `C-054`). */
export interface AttachmentSubmissionState {
  readonly id: string;
  readonly reference: string;
  readonly authorId: string;
  readonly status: SubmissionStatus;
  readonly legalReviewId?: string;
}

/** Reads the submission an attachment hangs from. */
export interface AttachmentSubmissionPort {
  findById(submissionId: string): Promise<AttachmentSubmissionState | null>;
}

/** The attachment rows, as the publication gate, the media read and the data rights read them. */
export interface AttachmentStorePort {
  /** One attachment with its parent and processing state; `null` when unknown (`C-094`). */
  findById(attachmentId: string): Promise<AttachmentRecord | null>;

  /** Every attachment a draft holds, in position order (`C-014`, `C-094`). */
  listForDraft(draftId: string): Promise<readonly AttachmentRecord[]>;

  /** Every attachment a submission carries, in position order (`C-023`, `C-054`). */
  listForSubmission(submissionId: string): Promise<readonly AttachmentRecord[]>;

  /** Every attachment on a member's own submissions, for a data export (`C-067`). */
  listForMember(memberId: string): Promise<readonly AttachmentRecord[]>;

  /**
   * Sets or clears the author's description on one attachment (`C-094`).
   *
   * A `null` clears the field; an absent field is left as it was. The write is refused by the use case
   * before this method is reached when the attachment is published.
   */
  updateDescription(input: {
    readonly attachmentId: string;
    readonly altText?: string | null;
    readonly caption?: string | null;
  }): Promise<Attachment>;

  /**
   * Removes one attachment row held by an unpublished draft (`C-094` remove, `C-067` discard).
   *
   * This is the one row removal the record allows: the media was never published, and the removal
   * leaves nothing behind. Published media leaves view by a state change, never by this method.
   *
   * @returns `false` when the row was no longer there.
   */
  removeDraftAttachment(attachmentId: string): Promise<boolean>;
}

/**
 * The object store's delete, used only where the record permits it (`FEAT-015`).
 *
 * Draft media is discarded with its draft (`C-094`, `C-067`). Published media is deleted only by the
 * legal duty `C-054` records; that path belongs to the legal module's own port, not this one.
 */
export interface AttachmentMediaStorePort {
  /** Deletes one stored object and every derived variant by its opaque reference. */
  deleteStoredMedia(storageReference: string): Promise<void>;
}

/** One previously answered attachment request (`C-001` idempotency). */
export interface RecordedAttachmentAnswer {
  readonly fingerprint: string;
  readonly result: unknown;
}

/** The durable idempotency store, as this module uses it (`C-001`). */
export interface AttachmentIdempotencyPort {
  read(key: string): Promise<RecordedAttachmentAnswer | null>;
  /** Stores the answer, stamped with the caller's clock so the 24-hour window is the record's own. */
  record(key: string, answer: RecordedAttachmentAnswer, at: string): Promise<void>;
}

/** The port bundle every attachment use case receives. */
export interface AttachmentPorts {
  readonly drafts: AttachmentDraftPort;
  readonly submissions: AttachmentSubmissionPort;
  readonly attachments: AttachmentStorePort;
  readonly media: AttachmentMediaStorePort;
  readonly idempotency: AttachmentIdempotencyPort;
  readonly audit: AuditAppendPort;
  readonly clock: ClockPort;
  readonly identifiers: IdentifierPort;
}
