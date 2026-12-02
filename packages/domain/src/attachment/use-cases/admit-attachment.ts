/**
 * Admitting one upload against the draft's limits (`FEAT-015`, `C-094`).
 *
 * The route asks this before it reads the bytes, so a sixth image, a second video, a format outside the
 * four accepted ones or a file above its band is refused before a transfer begins. Nothing is stored
 * here: the answer names the kind and the position the server assigned, and the platform stores what it
 * received under the idempotency key.
 */
import {
  attachmentFailure,
  type AttachmentAdmissionResult,
  type AttachmentCaller,
  type AttachmentFailure,
} from '../entities.ts';
import {
  canAcceptAnother,
  positionFor,
  readAttachmentFile,
} from '../policies.ts';
import type { AttachmentDraftState, AttachmentPorts } from '../ports.ts';
import { callerOwnsDraft, nowIso, requireDraftWriter } from '../support.ts';

/** The `C-094` upload request, as far as the domain can judge it before the transfer. */
export interface AdmitAttachmentInput {
  readonly draftId: string;
  readonly contentType: unknown;
  readonly byteSize: unknown;
  /** A video's length when the browser or the probe already knows it. */
  readonly durationSeconds?: unknown;
}

/**
 * Decides whether one upload may proceed.
 *
 * @param caller - The member or ward organiser holding the draft.
 * @param deps - The draft and attachment ports.
 * @param input - The draft and the file's declared type, size and duration.
 */
export async function admitAttachment(
  caller: AttachmentCaller,
  deps: Pick<AttachmentPorts, 'drafts' | 'attachments' | 'clock'>,
  input: AdmitAttachmentInput,
): Promise<AttachmentAdmissionResult> {
  const refused = requireDraftWriter(caller);
  if (refused !== null) return refused;

  const draft = await readDraft(deps, input.draftId);
  if (!draft.ok) return draft.failure;
  if (draft.value === null) {
    return attachmentFailure('NOT_FOUND', 'DRAFT_NOT_FOUND', 'That draft is no longer available.');
  }
  if (!callerOwnsDraft(caller, draft.value)) {
    return attachmentFailure('NOT_FOUND', 'DRAFT_NOT_FOUND', 'That draft is no longer available.');
  }
  if (Date.parse(draft.value.expiresAt) <= Date.parse(nowIso(deps))) {
    return attachmentFailure('NOT_FOUND', 'DRAFT_EXPIRED', 'That draft is no longer available.');
  }

  const file = readAttachmentFile(input);
  if (!file.ok) {
    return attachmentFailure(
      'VALIDATION_FAILED',
      'ATTACHMENT_FILE_INVALID',
      'Check the file before uploading it.',
      file.fields,
    );
  }

  let held: Awaited<ReturnType<AttachmentPorts['attachments']['listForDraft']>>;
  try {
    held = await deps.attachments.listForDraft(input.draftId);
  } catch {
    return attachmentFailure(
      'SERVICE_DEGRADED',
      'ATTACHMENT_STORE_UNAVAILABLE',
      'The draft could not be read, so nothing was uploaded.',
    );
  }

  if (!canAcceptAnother({ kind: file.kind, held: held.map((row) => row.attachment) })) {
    return attachmentFailure(
      'POLICY_VIOLATION',
      'ATTACHMENT_LIMIT_EXCEEDED',
      file.kind === 'image'
        ? 'A submission may carry at most five images.'
        : 'A submission may carry at most one video.',
    );
  }

  return {
    ok: true,
    kind: file.kind,
    contentType: file.contentType,
    byteSize: file.byteSize,
    position: positionFor(
      file.kind,
      held.map((row) => row.attachment),
    ),
  };
}

/** Reads the draft, separating an absent row from a store that did not answer. */
async function readDraft(
  deps: Pick<AttachmentPorts, 'drafts'>,
  draftId: string,
): Promise<
  | { readonly ok: true; readonly value: AttachmentDraftState | null }
  | { readonly ok: false; readonly failure: AttachmentFailure }
> {
  try {
    return { ok: true, value: await deps.drafts.findById(draftId) };
  } catch {
    return {
      ok: false,
      failure: attachmentFailure(
        'SERVICE_DEGRADED',
        'DRAFT_STORE_UNAVAILABLE',
        'Your draft could not be read, so nothing was uploaded.',
      ),
    };
  }
}
