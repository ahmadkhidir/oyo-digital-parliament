/**
 * The attachment half of publication (`C-014`, `FEAT-015`).
 *
 * `packages/domain` owns the publication gate. This module only hands it the draft's rows, applies
 * the accepted release to the submission that follows, and moves a published draft's media into the
 * submission the draft becomes. The draft is discarded only after its attachments are adopted,
 * because an attachment's parent never moves except through that one transition (`C-014`, `C-058`).
 *
 * The web layer composes this because the domain's publication use case does not yet reach the
 * attachment port; the gap is reported to the coordinator rather than papered over by restating a
 * rule.
 *
 * @module media/publication
 */
import {
  createAttachmentRepository,
  createSubmissionDraftRepository,
  type Executor,
} from '@odp/db';
import {
  attachmentPublicationGate,
  gateItemsOf,
  type AttachmentGateRelease,
  type SubmissionFieldReason,
} from '@odp/domain';
import type { Platform } from '@odp/platform';
import { createAttachmentPorts } from './ports';

/** The gate's answer, in the shape the publication action reads. */
export type PublicationAttachmentGate =
  | {
      readonly ok: true;
      readonly release: AttachmentGateRelease;
      readonly attachmentIds: readonly string[];
      readonly draftId: string;
    }
  | {
      readonly ok: false;
      readonly fields: Readonly<Record<string, SubmissionFieldReason>>;
      readonly causes: readonly { readonly cause: string; readonly attachmentId?: string }[];
    };

/** Reads the draft's attachments and applies the `C-014` gate. */
export async function readPublicationGate(
  executor: Executor,
  platform: Platform,
  draftId: string,
): Promise<PublicationAttachmentGate> {
  const ports = createAttachmentPorts(executor, platform);
  let held;
  try {
    held = await ports.attachments.listForDraft(draftId);
  } catch {
    return {
      ok: false,
      fields: {},
      causes: [{ cause: 'ATTACHMENT_STORE_UNAVAILABLE' }],
    };
  }
  const gate = attachmentPublicationGate({
    draftId,
    heldByDraft: gateItemsOf(held.map((row) => ({ ...row, draftId: row.attachment.draftId ?? null }))),
    named: gateItemsOf(held.map((row) => ({ ...row, draftId: row.attachment.draftId ?? null }))),
    requestedIds: held.map((row) => row.attachment.id),
  });
  if (!gate.ok) return { ok: false, fields: gate.fields, causes: gate.causes };
  return {
    ok: true,
    release: gate.release,
    attachmentIds: held.map((row) => row.attachment.id),
    draftId,
  };
}

/**
 * Adopts a published draft's attachments into its submission and discards the draft.
 *
 * Runs inside the publication's transaction, after the submission exists. The order is the
 * contract's: media belongs to exactly one parent, and the one permitted parent change is
 * publication adopting the draft's rows.
 *
 * @returns The number of attachments adopted.
 */
export async function adoptPublishedAttachments(
  executor: Executor,
  draftId: string,
  submissionId: string,
): Promise<number> {
  const attachments = createAttachmentRepository(executor);
  const adopted = await attachments.adoptForSubmission(draftId, submissionId);
  await createSubmissionDraftRepository(executor).discard(draftId);
  return adopted.length;
}
