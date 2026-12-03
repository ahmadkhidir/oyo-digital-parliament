/**
 * The attachment ports over the record's repositories (`C-094`, `C-014`, `C-023`).
 *
 * `packages/domain` owns the attachment rules and the `C-094` use cases; this module only adapts
 * the rows `@odp/db` returns into the narrow shapes those use cases read. A media row's visibility is
 * its parent's visibility, so a read loads the draft or submission the row hangs from and never
 * invents a second publication vocabulary.
 *
 * The storage reference is read here and never leaves the server: the wire answer carries the `att_`
 * identifier and the same-origin media path, never an object key, a file name or a checksum.
 *
 * @module media/ports
 */
import {
  createAttachmentRepository,
  createLegalReviewRepository,
  createSubmissionDraftRepository,
  createSubmissionIdempotencyRepository,
  createAuditEventRepository,
  type AttachmentRecord as StoredAttachment,
  type Executor,
} from '@odp/db';
import type {
  Attachment,
  AttachmentDraftState,
  AttachmentParent,
  AttachmentPorts,
  AttachmentRecord,
  AttachmentState,
} from '@odp/domain';
import type { Platform } from '@odp/platform';

/** Maps one stored row to the entity `schema.md` declares. */
function toAttachment(row: StoredAttachment): Attachment {
  return {
    id: row.id,
    ...(row.submissionId === undefined ? {} : { submissionId: row.submissionId }),
    ...(row.draftId === undefined ? {} : { draftId: row.draftId }),
    kind: row.kind,
    storageReference: row.storageReference,
    contentType: row.contentType,
    byteSize: row.byteSize,
    width: row.width,
    height: row.height,
    ...(row.durationSeconds === undefined ? {} : { durationSeconds: row.durationSeconds }),
    checksum: row.checksum,
    scanState: row.scanState,
    ...(row.altText === undefined ? {} : { altText: row.altText }),
    ...(row.caption === undefined ? {} : { caption: row.caption }),
    position: row.position,
    createdAt: row.createdAt,
  };
}

/** One row and the parent it hangs from, or `null` when the parent is gone. */
async function toRecord(executor: Executor, row: StoredAttachment): Promise<AttachmentRecord | null> {
  const parent = await readParent(executor, row);
  if (parent === null) return null;
  const state: AttachmentState = {
    attachment: toAttachment(row),
    processingState: row.processingState,
    ...(row.failureCode === undefined ? {} : { failureCode: row.failureCode }),
  };
  return {
    ...state,
    parent,
    ...(row.deletedAt === undefined ? {} : { mediaDeletedAt: row.deletedAt }),
  };
}

/** Reads the draft or submission one attachment hangs from. */
async function readParent(executor: Executor, row: StoredAttachment): Promise<AttachmentParent | null> {
  if (row.draftId !== undefined) {
    const draft = await createSubmissionDraftRepository(executor).findById(row.draftId);
    return draft === null
      ? null
      : {
          kind: 'draft',
          draftId: draft.id,
          // `schema.md`: a member-less assisted-intake draft has no author; `''` is never a member id.
          authorId: draft.authorId ?? '',
          ...(draft.wardId === undefined ? {} : { wardId: draft.wardId }),
          status: draft.status,
        };
  }
  if (row.submissionId === undefined) return null;
  // The legal boundary's narrow submission read is the record's own by-id projection: author,
  // reference and status, with no member object to leak (`C-022`, `C-054`).
  const submission = await createLegalReviewRepository(executor).submissions.findById(row.submissionId);
  return submission === null
    ? null
    : {
        kind: 'submission',
        submissionId: submission.id,
        reference: submission.reference,
        authorId: submission.authorId,
        status: submission.status,
      };
}

/** Reads every row of one parent in position order. */
async function listRecords(
  executor: Executor,
  parent: { readonly draftId: string } | { readonly submissionId: string },
): Promise<AttachmentRecord[]> {
  const rows = await createAttachmentRepository(executor).listByParent(parent);
  const records: AttachmentRecord[] = [];
  for (const row of rows) {
    const record = await toRecord(executor, row);
    if (record !== null) records.push(record);
  }
  return records;
}

/** Deletes every stored variant named by an attachment's storage reference. */
async function deleteStoredMedia(platform: Platform, storageReference: string): Promise<void> {
  const staged = /(att_[0-9A-Z]{4,26})/.exec(storageReference);
  if (staged !== null && staged[1] !== undefined) {
    // The reference may name the staged original (`media-staging/<att>/original`) or a processed
    // variant (`media/<att>/media`). Remove the stored object as well as every processed variant, so
    // a discarded draft leaves nothing behind (`C-094`, `C-096`).
    await platform.storage.delete(storageReference);
    await platform.mediaStorage.delete(staged[1]);
    return;
  }
  await platform.storage.delete(storageReference);
}

/**
 * Builds the attachment port bundle bound to one executor.
 *
 * @param executor - The shared client, or the transaction the calling write already holds, so a
 *   description or removal and its audit event commit together.
 * @param platform - The composition root's media storage.
 */
export function createAttachmentPorts(executor: Executor, platform: Platform): AttachmentPorts {
  const attachments = createAttachmentRepository(executor);
  return {
    drafts: createSubmissionDraftRepository(executor) as AttachmentPorts['drafts'],
    submissions: createLegalReviewRepository(executor).submissions as AttachmentPorts['submissions'],
    attachments: {
      async findById(attachmentId): Promise<AttachmentRecord | null> {
        const row = await attachments.findById(attachmentId);
        return row === null ? null : toRecord(executor, row);
      },
      async listForDraft(draftId): Promise<readonly AttachmentRecord[]> {
        return listRecords(executor, { draftId });
      },
      async listForSubmission(submissionId): Promise<readonly AttachmentRecord[]> {
        return listRecords(executor, { submissionId });
      },
      async listForMember(): Promise<readonly AttachmentRecord[]> {
        throw new Error('the attachment store has no member-wide read in this surface (C-067).');
      },
      async updateDescription(input) {
        const row = await attachments.describe(input.attachmentId, {
          ...('altText' in input ? { altText: input.altText ?? null } : {}),
          ...('caption' in input ? { caption: input.caption ?? null } : {}),
        });
        if (row === null) throw new Error('the described attachment no longer exists');
        return toAttachment(row);
      },
      async removeDraftAttachment(attachmentId): Promise<boolean> {
        const draftId = (await attachments.findById(attachmentId))?.draftId;
        if (draftId === undefined) return false;
        return (await attachments.deleteDraftMedia(attachmentId, draftId)) !== null;
      },
    },
    media: {
      async deleteStoredMedia(storageReference) {
        await deleteStoredMedia(platform, storageReference);
      },
    },
    idempotency: createSubmissionIdempotencyRepository(executor),
    audit: createAuditEventRepository(executor),
    clock: platform.clock,
    identifiers: platform.ids,
  };
}

/** Reads one draft as the attachment rules read it (`C-094`). */
export async function readDraftState(
  executor: Executor,
  draftId: string,
): Promise<AttachmentDraftState | null> {
  const draft = await createSubmissionDraftRepository(executor).findById(draftId);
  if (draft === null) return null;
  // `schema.md`: a member-less assisted-intake draft has no author; `''` is never a member id.
  return { ...draft, authorId: draft.authorId ?? '' };
}
