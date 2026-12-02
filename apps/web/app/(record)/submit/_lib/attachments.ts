/**
 * The captures a draft already holds (`screens/06-submission-form.md`, `C-094`).
 *
 * The page reads them so a restored draft shows its attachment rows, their processing and scan
 * state and their descriptions without asking the browser to remember anything. A path is present
 * only once processing produced the variant; a queued or failed row has none, so the form shows its
 * state rather than a broken image.
 *
 * @module submit/_lib/attachments
 */
import { createAttachmentRepository, type AttachmentRecord } from '@odp/db';
import type { Platform } from '@odp/platform';

/** One attachment as the form's upload list renders it. */
export interface DraftAttachmentView {
  readonly id: string;
  readonly kind: 'image' | 'video';
  readonly position: number;
  readonly processingState: 'queued' | 'processing' | 'processed' | 'failed';
  readonly scanState: 'pending' | 'clean' | 'held';
  readonly failureCode: string | null;
  readonly altText: string;
  readonly caption: string;
  readonly thumbnailPath: string | null;
  readonly mediaPath: string | null;
  readonly posterPath: string | null;
}

/** Maps one stored row to the form's view. */
export function draftAttachmentView(
  row: AttachmentRecord,
  platform: Platform,
): DraftAttachmentView {
  const processed = row.processingState === 'processed';
  return {
    id: row.id,
    kind: row.kind,
    position: row.position,
    processingState: row.processingState,
    scanState: row.scanState,
    failureCode: row.failureCode ?? null,
    altText: row.altText ?? '',
    caption: row.caption ?? '',
    thumbnailPath: processed ? platform.mediaStorage.readPath(row.id, 'thumbnail') : null,
    mediaPath: processed ? platform.mediaStorage.readPath(row.id, 'media') : null,
    posterPath: processed && row.kind === 'video' ? platform.mediaStorage.readPath(row.id, 'poster') : null,
  };
}

/**
 * Reads every attachment the draft holds, in position order.
 *
 * A store that cannot answer yields an empty list: the form still accepts text and a new upload,
 * and the publish action's own gate refuses a draft whose media it cannot read.
 */
export async function readDraftAttachments(
  executor: Parameters<typeof createAttachmentRepository>[0],
  draftId: string,
  platform: Platform,
): Promise<readonly DraftAttachmentView[]> {
  try {
    const rows = await createAttachmentRepository(executor).listByParent({ draftId });
    return rows.map((row) => draftAttachmentView(row, platform));
  } catch {
    return [];
  }
}
