/**
 * The media a member's data export copies (`FEAT-015`, `C-067`).
 *
 * An export carries a copy of every image and video the member attached to their own submissions, with
 * the alt text and captions they wrote. Media a legal duty removed is omitted and counted, and the export
 * is still complete. Draft media never enters an export: it is discarded with the draft, because it was
 * never published.
 */
import {
  attachmentFailure,
  type AttachmentCaller,
  type AttachmentExportItem,
  type AttachmentExportSelection,
  type AttachmentFailure,
} from '../entities.ts';
import { dataDispositionOf } from '../policies.ts';
import type { AttachmentPorts } from '../ports.ts';

/** The export read's result, or the refusal that stopped it. */
export type CollectAttachmentExportResult = AttachmentExportSelection | AttachmentFailure;

/**
 * Collects one member's published media for an export (`C-067`).
 *
 * @param caller - The member's own session, or an operator resolving the data request.
 * @param deps - The attachment store.
 * @param input - The member whose export is being built.
 */
export async function collectAttachmentExport(
  caller: AttachmentCaller,
  deps: Pick<AttachmentPorts, 'attachments'>,
  input: { readonly memberId: string },
): Promise<CollectAttachmentExportResult> {
  if (caller.kind === 'public') {
    return attachmentFailure(
      'UNAUTHENTICATED',
      'MEMBER_SESSION_REQUIRED',
      'Sign in to export your data.',
      {},
      { recoveryPath: '/sign-in' },
    );
  }
  const permitted =
    (caller.kind === 'member' && caller.memberId === input.memberId) ||
    (caller.kind === 'staff' && caller.role === 'operator');
  if (!permitted) {
    return attachmentFailure(
      'FORBIDDEN_ROLE',
      'MEMBER_DATA_NOT_PERMITTED',
      'That member’s data is not available to this session.',
    );
  }

  let records: Awaited<ReturnType<AttachmentPorts['attachments']['listForMember']>>;
  try {
    records = await deps.attachments.listForMember(input.memberId);
  } catch {
    return attachmentFailure(
      'SERVICE_DEGRADED',
      'MEDIA_STORE_UNAVAILABLE',
      'The media could not be read, so the export is not complete.',
    );
  }

  const items: AttachmentExportItem[] = [];
  let unavailableCount = 0;
  for (const record of records) {
    switch (dataDispositionOf(record)) {
      case 'discarded':
        break;
      case 'omitted':
        unavailableCount += 1;
        break;
      case 'copy':
        items.push({ attachment: record.attachment, mediaAvailable: true });
        break;
    }
  }

  return { items, unavailableCount };
}
