/**
 * The descriptions a submission form posts beside its captures (`C-014`, `C-094`, `FEAT-015`).
 *
 * One description belongs to one attachment: an image takes alt text, a video takes a caption. The
 * form posts each as its own field, so the publish action can write a description the resident typed
 * without the client's save having reached the route handler first. The parser only recognises the
 * `att_` form; anything else is ignored, the same way the route refuses it.
 *
 * @module media/descriptions
 */
import { randomUUID } from 'node:crypto';
import type { Executor } from '@odp/db';
import { describeAttachment, isAttachmentId } from '@odp/domain';
import type { AttachmentCaller } from '@odp/domain';
import type { Platform } from '@odp/platform';
import { createAttachmentPorts } from './ports';

/** One description the form posted. */
export interface PostedDescription {
  readonly attachmentId: string;
  readonly altText?: string;
  readonly caption?: string;
}

/** Reads every `altText_<id>` and `caption_<id>` field the form posted. */
export function readPostedDescriptions(formData: FormData): readonly PostedDescription[] {
  const descriptions = new Map<string, { altText?: string; caption?: string }>();
  for (const [name, value] of formData.entries()) {
    if (typeof value !== 'string') continue;
    const match = /^(altText|caption)_(att_[0-9A-Z]{4,26})$/.exec(name);
    if (match === null) continue;
    const [, field, attachmentId] = match;
    if (field === undefined || attachmentId === undefined || !isAttachmentId(attachmentId)) continue;
    const current = descriptions.get(attachmentId) ?? {};
    if (field === 'altText') current.altText = value;
    else current.caption = value;
    descriptions.set(attachmentId, current);
  }
  return [...descriptions.entries()].map(([attachmentId, fields]) => ({
    attachmentId,
    ...fields,
  }));
}

/**
 * Writes every posted description that differs from what the row already holds.
 *
 * A description that did not change is left alone, so publishing a form whose descriptions were
 * already saved does not append a second audit entry for the same words. A failure is returned in
 * the domain's `C-001` shape, with the field token the form maps back onto the control.
 */
export async function savePostedDescriptions(
  executor: Executor,
  platform: Platform,
  caller: AttachmentCaller,
  draftId: string,
  descriptions: readonly PostedDescription[],
): Promise<{ readonly ok: false; readonly fields: Readonly<Record<string, string>>; readonly failure: unknown } | null> {
  if (descriptions.length === 0) return null;
  const ports = createAttachmentPorts(executor, platform);
  const held = await ports.attachments.listForDraft(draftId);
  const byId = new Map(held.map((row) => [row.attachment.id, row]));

  for (const description of descriptions) {
    const row = byId.get(description.attachmentId);
    if (row === undefined) continue;
    const field = row.attachment.kind === 'image' ? 'altText' : 'caption';
    const posted = field === 'altText' ? description.altText : description.caption;
    if (posted === undefined) continue;
    const current = field === 'altText' ? (row.attachment.altText ?? '') : (row.attachment.caption ?? '');
    if (posted.trim() === current.trim()) continue;

    const result = await describeAttachment(caller, ports, {
      draftId,
      attachmentId: description.attachmentId,
      ...(field === 'altText' ? { altText: posted } : { caption: posted }),
      idempotencyKey: randomUUID(),
    });
    if (!result.ok) return { ok: false, fields: result.fields as Readonly<Record<string, string>>, failure: result };
  }
  return null;
}
