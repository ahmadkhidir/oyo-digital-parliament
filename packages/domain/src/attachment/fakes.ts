/**
 * In-memory ports for the attachment tests. Test-only: nothing here is exported from the module barrel.
 *
 * The fakes keep the rules the adapters must keep - a description belongs to its kind, a draft's rows
 * leave together with their stored media, a member's export is its own submissions' media - so a
 * use-case test exercises the rule it names without a database or an object store.
 */
import type { AuditEventRecord } from '../audit/entities.ts';
import type { Attachment, AttachmentRecord, AttachmentState } from './entities.ts';
import type {
  AttachmentDraftState,
  AttachmentPorts,
  AttachmentSubmissionState,
} from './ports.ts';

/** The fixed instant every fake answers with (`C-001` form). */
export const FAKE_NOW = '2026-11-18T09:00:00Z';

/** Builds an attachment state with every field a test varies one at a time. */
export function fakeAttachment(
  overrides: Partial<AttachmentRecord> &
    Pick<AttachmentRecord, 'attachment'> & { readonly parent: AttachmentRecord['parent'] },
): AttachmentRecord {
  return { processingState: 'processed', ...overrides };
}

/** Builds one attachment record from the few facts a test cares about. */
export function fakeAttachmentRecord(input: {
  readonly id: string;
  readonly parent: AttachmentRecord['parent'];
  readonly kind?: Attachment['kind'];
  readonly position?: number;
  readonly altText?: string;
  readonly caption?: string;
  readonly processingState?: AttachmentRecord['processingState'];
  readonly scanState?: Attachment['scanState'];
  readonly mediaDeletedAt?: string;
}): AttachmentRecord {
  const kind = input.kind ?? 'image';
  const isVideo = kind === 'video';
  const attachment: Attachment = {
    id: input.id,
    ...(input.parent.kind === 'draft'
      ? { draftId: input.parent.draftId }
      : { submissionId: input.parent.submissionId }),
    kind,
    storageReference: `store_${input.id}`,
    contentType: isVideo ? 'video/mp4' : 'image/jpeg',
    byteSize: 1024,
    width: 2048,
    height: 1536,
    ...(isVideo ? { durationSeconds: 12 } : {}),
    checksum: `sum_${input.id}`,
    scanState: input.scanState ?? 'clean',
    ...(input.altText === undefined ? {} : { altText: input.altText }),
    ...(input.caption === undefined ? {} : { caption: input.caption }),
    position: input.position ?? 1,
    createdAt: FAKE_NOW,
  };
  return {
    attachment,
    processingState: input.processingState ?? 'processed',
    parent: input.parent,
    ...(input.mediaDeletedAt === undefined ? {} : { mediaDeletedAt: input.mediaDeletedAt }),
  };
}

/** A draft fact with every field the attachment module reads. */
export function fakeAttachmentDraft(
  overrides: Partial<AttachmentDraftState> & Pick<AttachmentDraftState, 'id' | 'authorId'>,
): AttachmentDraftState {
  return {
    status: 'draft',
    expiresAt: '2026-12-18T09:00:00Z',
    ...overrides,
  };
}

/** A submission fact with every field the attachment module reads. */
export function fakeAttachmentSubmission(
  overrides: Partial<AttachmentSubmissionState> &
    Pick<AttachmentSubmissionState, 'id' | 'reference' | 'authorId'>,
): AttachmentSubmissionState {
  return { status: 'awaiting_decision', ...overrides };
}

/** What a test passes in. */
export interface AttachmentHarnessOptions {
  readonly drafts?: readonly AttachmentDraftState[];
  readonly submissions?: readonly AttachmentSubmissionState[];
  readonly attachments?: readonly AttachmentRecord[];
  /** Makes the draft store throw. */
  readonly draftStoreUnavailable?: boolean;
  /** Makes the attachment store throw. */
  readonly attachmentStoreUnavailable?: boolean;
  /** Makes the media store refuse a delete. */
  readonly mediaStoreUnavailable?: boolean;
  /** Makes the audit append throw, for the failed-append rule (`C-090`, `NFR-028`). */
  readonly auditUnavailable?: boolean;
  /** The instant the fake clock reads. */
  readonly now?: string;
}

/** The live state a test may inspect after a use case runs. */
export interface AttachmentHarness {
  readonly ports: AttachmentPorts;
  readonly audit: AuditEventRecord[];
  readonly attachments: AttachmentRecord[];
  readonly drafts: AttachmentDraftState[];
  readonly submissions: AttachmentSubmissionState[];
  readonly deletedStorageReferences: string[];
  readonly idempotency: Map<string, { fingerprint: string; result: unknown }>;
}

/** Builds the port bundle and the state a test can assert against. */
export function createAttachmentHarness(
  options: AttachmentHarnessOptions = {},
): AttachmentHarness {
  const drafts = (options.drafts ?? []).map((row) => ({ ...row }));
  const submissions = (options.submissions ?? []).map((row) => ({ ...row }));
  const attachments = (options.attachments ?? []).map((row) => ({ ...row }));
  const audit: AuditEventRecord[] = [];
  const deletedStorageReferences: string[] = [];
  const idempotency = new Map<string, { fingerprint: string; result: unknown }>();
  const clockNow = options.now ?? FAKE_NOW;
  let sequence = 0;
  let identifierCounter = 0;

  const guardDrafts = (): void => {
    if (options.draftStoreUnavailable === true) throw new Error('the draft store is unavailable');
  };
  const guardAttachments = (): void => {
    if (options.attachmentStoreUnavailable === true) {
      throw new Error('the attachment store is unavailable');
    }
  };

  const ports: AttachmentPorts = {
    drafts: {
      async findById(draftId) {
        guardDrafts();
        return drafts.find((row) => row.id === draftId) ?? null;
      },
    },

    submissions: {
      async findById(submissionId) {
        return submissions.find((row) => row.id === submissionId) ?? null;
      },
    },

    attachments: {
      async findById(attachmentId) {
        guardAttachments();
        return attachments.find((row) => row.attachment.id === attachmentId) ?? null;
      },

      async listForDraft(draftId) {
        guardAttachments();
        return attachments.filter((row) => row.attachment.draftId === draftId);
      },

      async listForSubmission(submissionId) {
        guardAttachments();
        return attachments.filter((row) => row.attachment.submissionId === submissionId);
      },

      async listForMember(memberId) {
        guardAttachments();
        return attachments.filter(
          (row) => row.parent.kind === 'submission' && row.parent.authorId === memberId,
        );
      },

      async updateDescription(input) {
        guardAttachments();
        const index = attachments.findIndex((row) => row.attachment.id === input.attachmentId);
        const existing = attachments[index];
        if (existing === undefined) throw new Error('the attachment is missing');
        let attachment: Attachment = existing.attachment;
        if (input.altText !== undefined) {
          attachment =
            input.altText === null
              ? omit(attachment, 'altText')
              : { ...attachment, altText: input.altText };
        }
        if (input.caption !== undefined) {
          attachment =
            input.caption === null
              ? omit(attachment, 'caption')
              : { ...attachment, caption: input.caption };
        }
        attachments[index] = { ...existing, attachment };
        return attachment;
      },

      async removeDraftAttachment(attachmentId) {
        guardAttachments();
        const index = attachments.findIndex((row) => row.attachment.id === attachmentId);
        if (index < 0) return false;
        attachments.splice(index, 1);
        return true;
      },
    },

    media: {
      async deleteStoredMedia(storageReference) {
        if (options.mediaStoreUnavailable === true) throw new Error('the media store is unavailable');
        deletedStorageReferences.push(storageReference);
      },
    },

    idempotency: {
      async read(key) {
        return idempotency.get(key) ?? null;
      },
      async record(key, answer) {
        idempotency.set(key, { ...answer });
      },
    },

    audit: {
      async append(event) {
        if (options.auditUnavailable === true) throw new Error('the audit log is unavailable');
        sequence += 1;
        audit.push({ ...event });
        return { sequence };
      },
    },

    clock: {
      now: () => new Date(Date.parse(clockNow)),
    },

    identifiers: {
      next: (prefix) => {
        identifierCounter += 1;
        return `${prefix}_${identifierCounter.toString(36).toUpperCase().padStart(4, '0')}`;
      },
    },
  };

  return {
    ports,
    audit,
    attachments,
    drafts,
    submissions,
    deletedStorageReferences,
    idempotency,
  };
}

/** The processing state a test starts from when it does not vary it. */
export function processed(state: AttachmentState): AttachmentState {
  return { ...state, processingState: 'processed' };
}

/** Removes an optional property under `exactOptionalPropertyTypes`, for the clear-description case. */
function omit<T extends object, K extends keyof T>(value: T, key: K): Omit<T, K> {
  return Object.fromEntries(
    Object.entries(value).filter(([entryKey]) => entryKey !== key),
  ) as Omit<T, K>;
}
