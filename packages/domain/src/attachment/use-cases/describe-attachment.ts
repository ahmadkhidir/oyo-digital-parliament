/**
 * Writing the author's description for one attachment (`FEAT-015`, `C-094`).
 *
 * Every image needs alt text and every video a caption; the description belongs to the kind, so an
 * image refuses a caption and a video refuses alt text. The write is allowed only while the draft is
 * unpublished, because a published attachment's description is part of the record and leaves public view
 * with its submission rather than being edited behind a reader (`C-054`).
 */
import {
  attachmentFailure,
  type AttachmentCaller,
  type AttachmentDescribed,
  type AttachmentRecord,
  type DescribeAttachmentResult,
} from '../entities.ts';
import { isAttachmentId, readAttachmentDescription } from '../policies.ts';
import type { AttachmentPorts } from '../ports.ts';
import {
  appendAttachmentAudit,
  callerOwnsDraft,
  fingerprintOf,
  lookupReplay,
  nowIso,
  recordAnswer,
  requireDraftWriter,
  reusedKeyFailure,
} from '../support.ts';

/** The `C-094` description write. */
export interface DescribeAttachmentInput {
  readonly draftId: string;
  readonly attachmentId: string;
  readonly altText?: unknown;
  readonly caption?: unknown;
  /** The transport's `Idempotency-Key` (`C-001`). */
  readonly idempotencyKey?: string;
}

/** Whether a value is the recorded answer this use case produces (`C-001` replay narrowing). */
function isAttachmentDescribed(value: unknown): value is AttachmentDescribed {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  const attachment = record['attachment'];
  return (
    record['ok'] === true &&
    typeof attachment === 'object' &&
    attachment !== null &&
    typeof (attachment as Record<string, unknown>)['id'] === 'string'
  );
}

/**
 * Sets or clears one attachment's description.
 *
 * @param caller - The member or ward organiser holding the draft.
 * @param deps - The draft, attachment, idempotency, audit, clock and identifier ports.
 * @param input - The attachment and the description field for its kind.
 */
export async function describeAttachment(
  caller: AttachmentCaller,
  deps: AttachmentPorts,
  input: DescribeAttachmentInput,
): Promise<DescribeAttachmentResult> {
  const refused = requireDraftWriter(caller);
  if (refused !== null) return refused;

  if (!isAttachmentId(input.attachmentId)) {
    return attachmentFailure(
      'NOT_FOUND',
      'ATTACHMENT_NOT_FOUND',
      'That attachment does not exist.',
    );
  }

  const fingerprint = fingerprintOf([
    caller.kind === 'member' ? caller.memberId : caller.kind === 'staff' ? caller.staffId : 'public',
    input.draftId,
    input.attachmentId,
    input.altText === undefined || input.altText === null ? null : String(input.altText),
    input.caption === undefined || input.caption === null ? null : String(input.caption),
  ]);
  if (input.idempotencyKey !== undefined) {
    const replay = await lookupReplay(
      deps,
      input.idempotencyKey,
      fingerprint,
      isAttachmentDescribed,
    );
    if (replay.kind === 'mismatch') return reusedKeyFailure();
    if (replay.kind === 'replay') return replay.result;
  }

  const draft = await readDraft(deps, input.draftId);
  if (draft === 'degraded') {
    return attachmentFailure(
      'SERVICE_DEGRADED',
      'DRAFT_STORE_UNAVAILABLE',
      'Your draft could not be read, so the description was not saved.',
    );
  }
  if (draft === null) {
    return attachmentFailure('NOT_FOUND', 'DRAFT_NOT_FOUND', 'That draft is no longer available.');
  }
  if (!callerOwnsDraft(caller, draft)) {
    return attachmentFailure('NOT_FOUND', 'DRAFT_NOT_FOUND', 'That draft is no longer available.');
  }

  const record = await readAttachment(deps, input.attachmentId);
  if (record === 'degraded') {
    return attachmentFailure(
      'SERVICE_DEGRADED',
      'ATTACHMENT_STORE_UNAVAILABLE',
      'The attachment could not be read, so the description was not saved.',
    );
  }
  if (record === null || record.attachment.draftId !== input.draftId) {
    return attachmentFailure(
      'NOT_FOUND',
      'ATTACHMENT_NOT_FOUND',
      'That attachment does not exist on this draft.',
    );
  }
  if (record.parent.kind !== 'draft') {
    return attachmentFailure(
      'POLICY_VIOLATION',
      'DRAFT_ALREADY_PUBLISHED',
      'This attachment belongs to a published submission and cannot be described here.',
    );
  }

  const description = readAttachmentDescription({
    kind: record.attachment.kind,
    altText: input.altText,
    caption: input.caption,
  });
  if (!description.ok) {
    return attachmentFailure(
      'VALIDATION_FAILED',
      'ATTACHMENT_DESCRIPTION_INVALID',
      'Check the description before saving it.',
      description.fields,
    );
  }

  let updated: Awaited<ReturnType<AttachmentPorts['attachments']['updateDescription']>>;
  try {
    updated = await deps.attachments.updateDescription({
      attachmentId: input.attachmentId,
      ...(description.field === 'altText'
        ? { altText: description.value }
        : { caption: description.value }),
    });
  } catch {
    return attachmentFailure(
      'SERVICE_DEGRADED',
      'ATTACHMENT_STORE_UNAVAILABLE',
      'The description could not be saved. Try again in a moment.',
    );
  }

  const now = nowIso(deps);
  const refusedAudit = await appendAttachmentAudit(deps, {
    actorId: actorIdOf(caller),
    actorRole: caller.kind === 'staff' ? 'ward_organiser' : 'member',
    action: 'media.described',
    entityType: 'Attachment',
    entityId: input.attachmentId,
    reason: 'ATTACHMENT_DESCRIBED',
    occurredAt: now,
    ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
  });
  if (refusedAudit !== null) return refusedAudit;

  const answer: AttachmentDescribed = { ok: true, attachment: updated };
  if (input.idempotencyKey !== undefined) {
    await recordAnswer(deps, input.idempotencyKey, fingerprint, answer, now);
  }
  return answer;
}

/** Reads the draft, separating an absent row from a store that did not answer. */
async function readDraft(
  deps: AttachmentPorts,
  draftId: string,
): Promise<Awaited<ReturnType<AttachmentPorts['drafts']['findById']>> | 'degraded'> {
  try {
    return await deps.drafts.findById(draftId);
  } catch {
    return 'degraded';
  }
}

/** Reads one attachment row, separating an absent row from a store that did not answer. */
async function readAttachment(
  deps: AttachmentPorts,
  attachmentId: string,
): Promise<AttachmentRecord | null | 'degraded'> {
  try {
    return await deps.attachments.findById(attachmentId);
  } catch {
    return 'degraded';
  }
}

/** The actor identifier the audit row names, never a display name or a telephone number (`C-090`). */
function actorIdOf(caller: AttachmentCaller): string {
  if (caller.kind === 'member') return caller.memberId;
  if (caller.kind === 'staff') return caller.staffId;
  return 'sys_unauthenticated';
}
