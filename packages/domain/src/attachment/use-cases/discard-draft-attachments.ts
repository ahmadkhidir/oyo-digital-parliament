/**
 * Discarding the media held with an abandoned draft (`FEAT-015`, `C-094`, `C-067`).
 *
 * A draft's media was never published, so discarding the draft discards it: the stored object and every
 * derived variant go, then the row, and no partial media remains. This is the one other deletion the
 * record permits besides the legal duty `C-054` records. Published media is never reached here.
 */
import {
  attachmentFailure,
  type AttachmentCaller,
  type AttachmentFailure,
} from '../entities.ts';
import type { AttachmentPorts } from '../ports.ts';
import {
  appendAttachmentAudit,
  draftOwnershipRefusal,
  nowIso,
  requireDraftWriter,
} from '../support.ts';

/** The discard result: how many attachments were removed. */
export interface DraftAttachmentsDiscarded {
  readonly ok: true;
  readonly removedCount: number;
}

/** The discard result, or the refusal that stopped it. */
export type DiscardDraftAttachmentsResult = DraftAttachmentsDiscarded | AttachmentFailure;

/**
 * Discards every attachment held by one unpublished draft.
 *
 * The media store is called before the row, so a store that refuses leaves the row for a retry rather
 * than a record of media that is still there. The discard is idempotent: a draft with no attachments
 * answers `removedCount: 0`.
 *
 * @param caller - The member or ward organiser holding the draft.
 * @param deps - The draft, attachment, media, audit, clock and identifier ports.
 * @param input - The draft being abandoned.
 */
export async function discardDraftAttachments(
  caller: AttachmentCaller,
  deps: AttachmentPorts,
  input: { readonly draftId: string },
): Promise<DiscardDraftAttachmentsResult> {
  const refused = requireDraftWriter(caller);
  if (refused !== null) return refused;

  const draft = await readDraft(deps, input.draftId);
  if (draft === 'degraded') {
    return attachmentFailure(
      'SERVICE_DEGRADED',
      'DRAFT_STORE_UNAVAILABLE',
      'The draft could not be read, so no media was discarded.',
    );
  }
  if (draft === null) {
    return attachmentFailure('NOT_FOUND', 'DRAFT_NOT_FOUND', 'That draft is no longer available.');
  }
  const ownershipRefusal = draftOwnershipRefusal(caller, draft);
  if (ownershipRefusal !== null) return ownershipRefusal;

  let held: Awaited<ReturnType<AttachmentPorts['attachments']['listForDraft']>>;
  try {
    held = await deps.attachments.listForDraft(input.draftId);
  } catch {
    return attachmentFailure(
      'SERVICE_DEGRADED',
      'ATTACHMENT_STORE_UNAVAILABLE',
      'The draft’s media could not be read, so nothing was discarded.',
    );
  }

  let removedCount = 0;
  for (const record of held) {
    if (record.parent.kind !== 'draft') continue;
    try {
      await deps.media.deleteStoredMedia(record.attachment.storageReference);
    } catch {
      return attachmentFailure(
        'SERVICE_DEGRADED',
        'MEDIA_STORE_UNAVAILABLE',
        'The media could not be discarded. Try again in a moment.',
      );
    }
    try {
      if (await deps.attachments.removeDraftAttachment(record.attachment.id)) removedCount += 1;
    } catch {
      return attachmentFailure(
        'SERVICE_DEGRADED',
        'ATTACHMENT_STORE_UNAVAILABLE',
        'The media was discarded but its record could not be removed. Try again in a moment.',
      );
    }
  }

  if (removedCount > 0) {
    const now = nowIso(deps);
    const refusedAudit = await appendAttachmentAudit(deps, {
      actorId: caller.kind === 'member' ? caller.memberId : caller.kind === 'staff' ? caller.staffId : 'sys_unauthenticated',
      actorRole: caller.kind === 'staff' ? 'ward_organiser' : 'member',
      action: 'media.draft_discarded',
      entityType: 'SubmissionDraft',
      entityId: input.draftId,
      reason: 'DRAFT_MEDIA_DISCARDED',
      occurredAt: now,
      ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
    });
    if (refusedAudit !== null) return refusedAudit;
  }

  return { ok: true, removedCount };
}

/** Reads the draft, separating an absent row from a store that did not answer. */
async function readDraft(
  deps: Pick<AttachmentPorts, 'drafts'>,
  draftId: string,
): Promise<Awaited<ReturnType<AttachmentPorts['drafts']['findById']>> | 'degraded'> {
  try {
    return await deps.drafts.findById(draftId);
  } catch {
    return 'degraded';
  }
}
