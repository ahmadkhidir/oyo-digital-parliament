/**
 * Attachment persistence (`schema.md` Attachment; `C-013`, `C-014`, `C-023`, `C-032`, `C-054`,
 * `C-058`, `C-094`, `C-096`).
 *
 * One repository owns every write to the table. The row is the storage record the media route
 * resolves: its object keys are read here and never leave the server, so `storageReference` and the
 * two variant references are returned only to the calling service and are never part of a public
 * projection.
 *
 * Idempotency is by the parent and the received bytes' checksum (`C-094`): the same bytes for the
 * same draft return the recorded attachment and store nothing twice. The position is assigned by the
 * caller, and the unique position per parent is the database half of the at-most-five-images-and-one-
 * video rule, so two concurrent uploads cannot both take the same place.
 *
 * `listAwaitingProcessing` and `listInFlightProcessing` are the worker's queue read (`C-096`): they
 * return only the identifiers and processing state a job needs, never a description, a checksum or a
 * filename, and they order by the `attachment_processing_idx` the schema documents. `requeueProcessing`
 * is the one transition back to `queued` - a transient failure returns the item for its next attempt -
 * and a terminal row is never moved by it.
 *
 * The parent is set once. `adoptForSubmission` is the one transition the record permits - publication
 * moving a draft's attachments into the submission that draft becomes (`C-014`, `C-058`) - and the
 * trigger in the migration refuses every other parent change.
 */
import { and, asc, eq, gt, isNull, or, sql } from 'drizzle-orm';
import { executorOf, type Executor } from '../../client.ts';
import { attachment } from '../../schema/attachment.ts';
import { submission } from '../../schema/submission.ts';
import { submissionDraft } from '../../schema/submission-draft.ts';
import { staffUser } from '../../schema/staff-user.ts';

/** The attachment kind (`schema.md` Attachment). */
export type AttachmentKind = 'image' | 'video';

/** The stored format after processing (`schema.md` Attachment). */
export type AttachmentContentType = 'image/jpeg' | 'image/png' | 'image/webp' | 'video/mp4';

/** The processing lifecycle `C-094` defines. */
export type AttachmentProcessingState = 'queued' | 'processing' | 'processed' | 'failed';

/** The machine safety scan result (`schema.md` Attachment, `C-094`). */
export type AttachmentScanState = 'pending' | 'clean' | 'held';

/** Why processing failed; present only on a failed row (`C-094`). */
export type AttachmentFailureCode =
  'TRANSCODE_FAILED' | 'SCAN_UNAVAILABLE' | 'STORAGE_UNAVAILABLE' | 'CORRUPT_MEDIA';

/** The parent an attachment belongs to: a draft before publication, a submission afterwards. */
export type AttachmentParent =
  | { readonly draftId: string; readonly submissionId?: undefined }
  | { readonly submissionId: string; readonly draftId?: undefined };

/** Who is asking for an attachment: its author, or the organiser who holds its ward (`C-094`). */
export type AttachmentOwner =
  | { readonly memberId: string; readonly staffId?: undefined }
  | { readonly staffId: string; readonly memberId?: undefined };

/** One attachment as the repository returns it, with absent values left absent. */
export interface AttachmentRecord {
  readonly id: string;
  readonly submissionId?: string;
  readonly draftId?: string;
  readonly kind: AttachmentKind;
  readonly storageReference: string;
  readonly thumbnailStorageReference?: string;
  readonly posterStorageReference?: string;
  readonly contentType: AttachmentContentType;
  readonly byteSize: number;
  readonly width: number;
  readonly height: number;
  readonly durationSeconds?: number;
  readonly checksum: string;
  readonly processingState: AttachmentProcessingState;
  readonly scanState: AttachmentScanState;
  readonly failureCode?: AttachmentFailureCode;
  readonly altText?: string;
  readonly caption?: string;
  readonly position: number;
  readonly createdAt: string;
  readonly processedAt?: string;
  readonly deletedAt?: string;
}

/** A new attachment, before its processing state exists. */
export interface NewAttachment {
  readonly id: string;
  readonly parent: AttachmentParent;
  readonly kind: AttachmentKind;
  readonly contentType: AttachmentContentType;
  readonly byteSize: number;
  readonly width: number;
  readonly height: number;
  readonly durationSeconds?: number;
  readonly position: number;
  readonly storageReference: string;
  readonly thumbnailStorageReference?: string;
  readonly posterStorageReference?: string;
  readonly checksum: string;
  readonly altText?: string;
  readonly caption?: string;
  readonly createdAt: string;
}

/** The result of a create: the row, and whether this call stored it. */
export interface CreatedAttachment {
  readonly attachment: AttachmentRecord;
  /** False when the same bytes were already recorded for the same parent (`C-094`). */
  readonly created: boolean;
}

/** The metadata processing produces for an accepted upload. */
export interface ProcessedMedia {
  readonly contentType?: AttachmentContentType;
  readonly byteSize?: number;
  readonly width?: number;
  readonly height?: number;
  readonly durationSeconds?: number;
  readonly storageReference?: string;
  readonly thumbnailStorageReference?: string;
  readonly posterStorageReference?: string;
}

/** One processing or scan transition: the row as it stands, and whether this call wrote it. */
export interface AttachmentAdvance {
  readonly attachment: AttachmentRecord;
  /** False when the call was a replay or a refused transition, so nothing changed. */
  readonly applied: boolean;
}

/** The stored media a draft deletion must remove from the object store (`C-013`, `C-094`). */
export interface DeletedAttachmentMedia {
  readonly storageReference: string;
  readonly thumbnailStorageReference?: string;
  readonly posterStorageReference?: string;
}

/** How many of each kind a parent already holds. */
export interface AttachmentCount {
  readonly images: number;
  readonly videos: number;
}

/** The processing states the media queue still has work for (`C-096`). */
export type AttachmentQueueState = 'queued' | 'processing';

/** How many queue items one read returns. */
export interface AttachmentQueueRead {
  readonly limit: number;
}

/**
 * One attachment the media-processing queue still has work for (`C-096`).
 *
 * The projection is deliberately narrow: the job receives the identifier, the parent, the kind and
 * format, the staged object's opaque reference, the state it is in and when it entered the queue. It
 * carries no alt text, caption, checksum or filename, so a queue read cannot leak the author's words
 * or the browser's filename into a log, a key or an event.
 */
export interface AttachmentQueueItem {
  readonly attachmentId: string;
  readonly parent: AttachmentParent;
  readonly kind: AttachmentKind;
  readonly contentType: AttachmentContentType;
  readonly storageReference: string;
  readonly processingState: AttachmentQueueState;
  readonly createdAt: string;
}

/** The result of a requeue: whether this call returned the row to the queue (`C-096`). */
export interface AttachmentRequeue {
  readonly attachmentId: string;
  readonly processingState: AttachmentProcessingState;
  /** False when the row was already queued, was terminal, or a concurrent attempt had moved it. */
  readonly applied: boolean;
}

/** What the repository offers the upload, publication, media, queue and legal paths. */
export interface AttachmentRepository {
  /** Stores one accepted upload, or returns the row a replay refers to. */
  create(input: NewAttachment): Promise<CreatedAttachment>;
  /** Reads one attachment by identifier; the media route authorises on the parent it returns. */
  findById(id: string): Promise<AttachmentRecord | null>;
  /** Reads one attachment only when the caller is its author or holds its ward. */
  findByIdForOwner(id: string, owner: AttachmentOwner): Promise<AttachmentRecord | null>;
  /** A parent's attachments in position order (`C-023`, `C-032`). */
  listByParent(parent: AttachmentParent): Promise<AttachmentRecord[]>;
  /** Advances processing to the requested state, with the stored media it produced. */
  advanceProcessing(
    id: string,
    state: 'processing' | 'processed' | 'failed',
    media: ProcessedMedia & {
      readonly processedAt?: string;
      readonly failureCode?: AttachmentFailureCode;
    },
  ): Promise<AttachmentAdvance | null>;
  /** Records the machine safety scan result (`C-094`). */
  recordScan(id: string, scanState: AttachmentScanState): Promise<AttachmentAdvance | null>;
  /** Sets or clears the author's description for the attachment's kind (`C-094`). */
  describe(
    id: string,
    description: { readonly altText?: string | null; readonly caption?: string | null },
  ): Promise<AttachmentRecord | null>;
  /** Deletes one attachment held by a draft, returning the media the caller must remove. */
  deleteDraftMedia(id: string, draftId: string): Promise<DeletedAttachmentMedia | null>;
  /** Records media removed because the law required it; the row itself stays (`C-054`). */
  recordLegalDutyDeletion(id: string, at: string): Promise<AttachmentRecord | null>;
  /** Counts a parent's images and videos, for the limit rule (`FEAT-015`). */
  countByParent(parent: AttachmentParent): Promise<AttachmentCount>;
  /** Reads the queued items oldest first, for the processing queue (`C-096`). */
  listAwaitingProcessing(read: AttachmentQueueRead): Promise<AttachmentQueueItem[]>;
  /** Reads the in-flight items, so the sweep can compare each claim against its window (`C-096`). */
  listInFlightProcessing(read: AttachmentQueueRead): Promise<AttachmentQueueItem[]>;
  /** Returns a transiently failed item to `queued`, clearing the variants it wrote (`C-096`). */
  requeueProcessing(id: string, at: string): Promise<AttachmentRequeue | null>;
  /** Adopts a published draft's attachments into its submission (`C-014`, `C-058`). */
  adoptForSubmission(draftId: string, submissionId: string): Promise<AttachmentRecord[]>;
}

/** Maps a stored row to the repository record, leaving nullable columns absent. */
function toRecord(row: typeof attachment.$inferSelect): AttachmentRecord {
  return {
    id: row.id,
    ...(row.submissionId === null ? {} : { submissionId: row.submissionId }),
    ...(row.draftId === null ? {} : { draftId: row.draftId }),
    kind: row.kind,
    storageReference: row.storageReference,
    ...(row.thumbnailStorageReference === null
      ? {}
      : { thumbnailStorageReference: row.thumbnailStorageReference }),
    ...(row.posterStorageReference === null
      ? {}
      : { posterStorageReference: row.posterStorageReference }),
    contentType: row.contentType,
    byteSize: row.byteSize,
    width: row.width,
    height: row.height,
    ...(row.durationSeconds === null ? {} : { durationSeconds: row.durationSeconds }),
    checksum: row.checksum,
    processingState: row.processingState,
    scanState: row.scanState,
    ...(row.failureCode === null ? {} : { failureCode: row.failureCode }),
    ...(row.altText === null ? {} : { altText: row.altText }),
    ...(row.caption === null ? {} : { caption: row.caption }),
    position: row.position,
    createdAt: row.createdAt,
    ...(row.processedAt === null ? {} : { processedAt: row.processedAt }),
    ...(row.deletedAt === null ? {} : { deletedAt: row.deletedAt }),
  };
}

/** The parent predicate a read or a count uses. */
function parentWhere(parent: AttachmentParent) {
  return 'draftId' in parent && parent.draftId !== undefined
    ? eq(attachment.draftId, parent.draftId)
    : eq(attachment.submissionId, parent.submissionId as string);
}

/** The columns a queue read returns: the identifiers and state the job needs, nothing more. */
const queueColumns = {
  id: attachment.id,
  draftId: attachment.draftId,
  submissionId: attachment.submissionId,
  kind: attachment.kind,
  contentType: attachment.contentType,
  storageReference: attachment.storageReference,
  createdAt: attachment.createdAt,
};

/** One row as a queue read selects it. */
type QueueRow = {
  readonly id: string;
  readonly draftId: string | null;
  readonly submissionId: string | null;
  readonly kind: AttachmentKind;
  readonly contentType: AttachmentContentType;
  readonly storageReference: string;
  readonly createdAt: string;
};

/**
 * Maps a queue row to the item the job receives (`C-096`).
 *
 * The state is passed in rather than read from the row: the query's predicate fixes it, and the
 * projection therefore states the narrow `queued`/`processing` type instead of the full lifecycle.
 */
function toQueueItem(row: QueueRow, processingState: AttachmentQueueState): AttachmentQueueItem {
  return {
    attachmentId: row.id,
    parent:
      row.draftId === null
        ? { submissionId: row.submissionId as string }
        : { draftId: row.draftId },
    kind: row.kind,
    contentType: row.contentType,
    storageReference: row.storageReference,
    processingState,
    createdAt: row.createdAt,
  };
}

/** Rejects a page size that would silently read nothing or everything (`C-096`). */
function queueLimit(read: AttachmentQueueRead): number {
  if (!Number.isInteger(read.limit) || read.limit < 1) {
    throw new Error('a media queue read needs a positive whole page size (C-096).');
  }
  return read.limit;
}

/** The columns a new attachment writes, with the state every accepted upload starts in. */
function columnsFor(input: NewAttachment) {
  const draftId = 'draftId' in input.parent ? (input.parent.draftId ?? null) : null;
  const submissionId = 'submissionId' in input.parent ? (input.parent.submissionId ?? null) : null;
  return {
    id: input.id,
    submissionId,
    draftId,
    kind: input.kind,
    storageReference: input.storageReference,
    thumbnailStorageReference: input.thumbnailStorageReference ?? null,
    posterStorageReference: input.posterStorageReference ?? null,
    contentType: input.contentType,
    byteSize: input.byteSize,
    width: input.width,
    height: input.height,
    durationSeconds: input.durationSeconds ?? null,
    checksum: input.checksum,
    processingState: 'queued' as const,
    scanState: 'pending' as const,
    failureCode: null,
    altText: input.altText ?? null,
    caption: input.caption ?? null,
    position: input.position,
    createdAt: input.createdAt,
    processedAt: null,
    deletedAt: null,
  };
}

/**
 * Builds the attachment repository bound to an executor.
 *
 * @param executor - The shared client, or the transaction the calling write already holds, so a
 *   publication and the adoption of its media commit together.
 */
export function createAttachmentRepository(executor: Executor): AttachmentRepository {
  const db = executorOf(executor);

  /** Reads the row the idempotency key names: one parent, one checksum (`C-094`). */
  const findByChecksum = async (parent: AttachmentParent, checksum: string) => {
    const rows = await db
      .select()
      .from(attachment)
      .where(and(parentWhere(parent), eq(attachment.checksum, checksum)))
      .limit(1);
    const row = rows[0];
    return row === undefined ? null : row;
  };

  /** Reads one row by identifier. */
  const readById = async (id: string) => {
    const rows = await db.select().from(attachment).where(eq(attachment.id, id)).limit(1);
    const row = rows[0];
    return row === undefined ? null : row;
  };

  return {
    async create(input) {
      const existing = await findByChecksum(input.parent, input.checksum);
      if (existing !== null) {
        return { attachment: toRecord(existing), created: false };
      }

      const conflictTarget =
        'draftId' in input.parent && input.parent.draftId !== undefined
          ? [attachment.draftId, attachment.checksum]
          : [attachment.submissionId, attachment.checksum];
      const parentColumn =
        'draftId' in input.parent && input.parent.draftId !== undefined
          ? attachment.draftId
          : attachment.submissionId;

      const inserted = await db
        .insert(attachment)
        .values(columnsFor(input))
        .onConflictDoNothing({ target: conflictTarget, where: sql`${parentColumn} is not null` })
        .returning();
      const row = inserted[0];
      if (row !== undefined) {
        return { attachment: toRecord(row), created: true };
      }

      // The insert conflicted: either a concurrent call recorded the same bytes, which is the replay
      // this create promises, or the identifier, position or storage key belongs to another row and
      // the caller has a genuine conflict to answer.
      const raced = await findByChecksum(input.parent, input.checksum);
      if (raced !== null) {
        return { attachment: toRecord(raced), created: false };
      }
      throw new Error(
        'attachment create conflicted without a stored row for its parent and checksum: a concurrent call holds the same bytes, or the identifier, position or storage key already belongs to another attachment (C-094).',
      );
    },

    async findById(id) {
      const row = await readById(id);
      return row === null ? null : toRecord(row);
    },

    async findByIdForOwner(id, owner) {
      const row = await readById(id);
      if (row === null) return null;

      const parent =
        row.draftId !== null
          ? await db
              .select({ authorId: submissionDraft.authorId, wardId: submissionDraft.wardId })
              .from(submissionDraft)
              .where(eq(submissionDraft.id, row.draftId))
              .limit(1)
          : await db
              .select({ authorId: submission.authorId, wardId: submission.wardId })
              .from(submission)
              .where(eq(submission.id, row.submissionId as string))
              .limit(1);
      const held = parent[0];
      if (held === undefined) return null;

      if (owner.memberId !== undefined) {
        return held.authorId === owner.memberId ? toRecord(row) : null;
      }

      // `C-094`: the organiser reaches a draft only through a ward they hold. A draft with no ward is
      // reached by its author alone.
      if (held.wardId === null || owner.staffId === undefined) return null;
      const staff = await db
        .select({ wardIds: staffUser.authorisedWardIds })
        .from(staffUser)
        .where(eq(staffUser.id, owner.staffId))
        .limit(1);
      const wards = staff[0]?.wardIds ?? null;
      return wards !== null && wards.includes(held.wardId) ? toRecord(row) : null;
    },

    async listByParent(parent) {
      const rows = await db
        .select()
        .from(attachment)
        .where(parentWhere(parent))
        .orderBy(asc(attachment.position), asc(attachment.id));
      return rows.map(toRecord);
    },

    async advanceProcessing(id, state, media) {
      const current = await readById(id);
      if (current === null) return null;

      // A terminal row is final: processing that already finished, or failed and is awaiting the
      // retry that discards it, is never rewritten by a duplicate queue message (`C-094`, `C-096`).
      if (current.processingState === state) {
        return { attachment: toRecord(current), applied: false };
      }
      if (current.processingState === 'processed' || current.processingState === 'failed') {
        return { attachment: toRecord(current), applied: false };
      }

      const terminal = state === 'processed' || state === 'failed';
      if (terminal && media.processedAt === undefined) {
        throw new Error(
          'advancing an attachment to a terminal processing state needs the instant it reached that state (C-094).',
        );
      }
      if (state === 'failed' && media.failureCode === undefined) {
        throw new Error('a failed attachment needs its failure code (C-094).');
      }
      const updated = await db
        .update(attachment)
        .set({
          processingState: state,
          failureCode: media.failureCode ?? null,
          processedAt: terminal ? (media.processedAt ?? null) : null,
          ...(media.contentType === undefined ? {} : { contentType: media.contentType }),
          ...(media.byteSize === undefined ? {} : { byteSize: media.byteSize }),
          ...(media.width === undefined ? {} : { width: media.width }),
          ...(media.height === undefined ? {} : { height: media.height }),
          ...(media.durationSeconds === undefined
            ? {}
            : { durationSeconds: media.durationSeconds }),
          ...(media.storageReference === undefined
            ? {}
            : { storageReference: media.storageReference }),
          ...(media.thumbnailStorageReference === undefined
            ? {}
            : { thumbnailStorageReference: media.thumbnailStorageReference }),
          ...(media.posterStorageReference === undefined
            ? {}
            : { posterStorageReference: media.posterStorageReference }),
        })
        .where(and(eq(attachment.id, id), eq(attachment.processingState, current.processingState)))
        .returning();
      const row = updated[0];
      return row === undefined
        ? { attachment: toRecord(current), applied: false }
        : { attachment: toRecord(row), applied: true };
    },

    async recordScan(id, scanState) {
      const current = await readById(id);
      if (current === null) return null;
      if (current.scanState === scanState) {
        return { attachment: toRecord(current), applied: false };
      }

      const updated = await db
        .update(attachment)
        .set({ scanState })
        .where(and(eq(attachment.id, id), eq(attachment.scanState, current.scanState)))
        .returning();
      const row = updated[0];
      return row === undefined
        ? { attachment: toRecord(current), applied: false }
        : { attachment: toRecord(row), applied: true };
    },

    async describe(id, description) {
      // Only the description the request names is written, so clearing one never clears the other.
      const patch = {
        ...('altText' in description ? { altText: description.altText ?? null } : {}),
        ...('caption' in description ? { caption: description.caption ?? null } : {}),
      };
      if (Object.keys(patch).length === 0) {
        const unchanged = await readById(id);
        return unchanged === null ? null : toRecord(unchanged);
      }
      const updated = await db
        .update(attachment)
        .set(patch)
        .where(eq(attachment.id, id))
        .returning();
      const row = updated[0];
      return row === undefined ? null : toRecord(row);
    },

    async deleteDraftMedia(id, draftId) {
      const removed = await db
        .delete(attachment)
        .where(and(eq(attachment.id, id), eq(attachment.draftId, draftId)))
        .returning({
          storageReference: attachment.storageReference,
          thumbnailStorageReference: attachment.thumbnailStorageReference,
          posterStorageReference: attachment.posterStorageReference,
        });
      const row = removed[0];
      return row === undefined
        ? null
        : {
            storageReference: row.storageReference,
            ...(row.thumbnailStorageReference === null
              ? {}
              : { thumbnailStorageReference: row.thumbnailStorageReference }),
            ...(row.posterStorageReference === null
              ? {}
              : { posterStorageReference: row.posterStorageReference }),
          };
    },

    async recordLegalDutyDeletion(id, at) {
      // `C-054`: the row, the submission and the ledger marker remain; only the media is gone. The
      // stored object is removed by the caller, and the media route answers NOT_FOUND once this is set.
      const updated = await db
        .update(attachment)
        .set({ deletedAt: at })
        .where(and(eq(attachment.id, id), isNull(attachment.deletedAt)))
        .returning();
      const row = updated[0];
      if (row !== undefined) return toRecord(row);
      // A replay of the same legal decision returns the already-marked row rather than failing.
      const existing = await readById(id);
      return existing === null ? null : toRecord(existing);
    },

    async countByParent(parent) {
      const rows = await db
        .select({ kind: attachment.kind, count: sql<number>`count(*)::int` })
        .from(attachment)
        .where(parentWhere(parent))
        .groupBy(attachment.kind);
      let images = 0;
      let videos = 0;
      for (const row of rows) {
        if (row.kind === 'image') images = row.count;
        else videos = row.count;
      }
      return { images, videos };
    },

    async listAwaitingProcessing(read) {
      // Read path: `attachment_processing_idx` (processing state, creation time), oldest first, so
      // the worker drains the queue in the order uploads were accepted (`C-096`). The identifier
      // breaks a tie between two rows accepted in the same second, so a page is deterministic.
      const rows = await db
        .select(queueColumns)
        .from(attachment)
        .where(eq(attachment.processingState, 'queued'))
        .orderBy(asc(attachment.createdAt), asc(attachment.id))
        .limit(queueLimit(read));
      return rows.map((row) => toQueueItem(row, 'queued'));
    },

    async listInFlightProcessing(read) {
      // Read path: the same index, restricted to claimed rows. The sweep compares each row against
      // the latest claim the run ledger holds, not against a column here (`C-096`).
      const rows = await db
        .select(queueColumns)
        .from(attachment)
        .where(eq(attachment.processingState, 'processing'))
        .orderBy(asc(attachment.createdAt), asc(attachment.id))
        .limit(queueLimit(read));
      return rows.map((row) => toQueueItem(row, 'processing'));
    },

    async requeueProcessing(id, at) {
      // `C-096`: a transient failure returns the item to `queued` under a new run key, so the next
      // attempt starts from the staged upload. The variants a failed attempt wrote are cleared and
      // the staged `storageReference` is left untouched; the guard on `processed_at` means a row
      // that reached a terminal state at or before this instant is never moved back.
      const updated = await db
        .update(attachment)
        .set({
          processingState: 'queued',
          scanState: 'pending',
          failureCode: null,
          processedAt: null,
          thumbnailStorageReference: null,
          posterStorageReference: null,
        })
        .where(
          and(
            eq(attachment.id, id),
            eq(attachment.processingState, 'processing'),
            or(isNull(attachment.processedAt), gt(attachment.processedAt, at)),
          ),
        )
        .returning({ processingState: attachment.processingState });
      const row = updated[0];
      if (row !== undefined) {
        return { attachmentId: id, processingState: row.processingState, applied: true };
      }

      // Nothing moved: the row is gone, already queued from an earlier attempt, or terminal. The
      // caller reads the returned state rather than assuming the transition happened.
      const current = await readById(id);
      if (current === null) return null;
      return { attachmentId: id, processingState: current.processingState, applied: false };
    },

    async adoptForSubmission(draftId, submissionId) {
      // `C-014` / `C-058`: publication moves the draft's media into the submission it becomes. The
      // trigger permits exactly this transition and refuses every other parent change.
      const updated = await db
        .update(attachment)
        .set({ submissionId, draftId: null })
        .where(eq(attachment.draftId, draftId))
        .returning();
      return updated.map(toRecord);
    },
  };
}
