/**
 * The member's own attachments on My Record (`screens/13-my-record.md`, `C-032`, `FEAT-015`).
 *
 * `C-032` places `media` on every submission entry: the member's own attachments in `position`
 * order, with the descriptions they wrote and the scan state, `scanHeld` when the safety scan holds
 * any, and no path to the stored media and no storage reference — this read serves no image or
 * video. The domain read shape does not carry it, so the web layer computes it from `@odp/db`,
 * read-only, adding no rule. A held submission's media is never shown through it.
 */
import { createAttachmentRepository, createSubmissionRepository, type Executor } from '@odp/db';
import type { AttachmentKind, AttachmentScanState, MyRecordSubmission } from '@odp/domain';
import type { MediaIndicator } from '../../../../lib/format/media-indicator';

/** One of the member's attachments, as their own record reports it; no path, no storage reference. */
export interface MyRecordAttachmentView {
  readonly id: string;
  readonly kind: AttachmentKind;
  readonly position: number;
  /** The member's own words for an image. */
  readonly altText?: string;
  /** The member's own caption for a video. */
  readonly caption?: string;
  /** The machine safety scan result. */
  readonly scanState: AttachmentScanState;
}

/** `C-032` `media`. */
export interface MyRecordMedia {
  /** True when the safety scan holds any of the submission's attachments; marks it held. */
  readonly scanHeld: boolean;
  /** The member's attachments in `position` order; empty when the submission carries none. */
  readonly attachments: readonly MyRecordAttachmentView[];
}

/** One of the member's submissions, with its `C-032` `media`. */
export type MyRecordSubmissionWithMedia = MyRecordSubmission & { readonly media: MyRecordMedia };

/** Reads a submission's own attachments. A store that cannot answer yields none, never a failed read. */
async function readOwnAttachments(
  executor: Executor,
  submissionId: string,
  heldSubmission: boolean,
): Promise<MyRecordMedia> {
  try {
    const rows = await createAttachmentRepository(executor).listByParent({ submissionId });
    // `scanHeld` marks the submission held to its own author whatever its publication state.
    const scanHeld = rows.some((row) => row.scanState === 'held');
    // A held submission's media is never shown through this read (`C-032`).
    if (heldSubmission || scanHeld) return { scanHeld, attachments: [] };
    const attachments: MyRecordAttachmentView[] = [...rows]
      .sort((left, right) => left.position - right.position)
      .map((row) => ({
        id: row.id,
        kind: row.kind,
        position: row.position,
        ...(row.altText === undefined ? {} : { altText: row.altText }),
        ...(row.caption === undefined ? {} : { caption: row.caption }),
        scanState: row.scanState,
      }));
    return { scanHeld, attachments };
  } catch {
    return { scanHeld: false, attachments: [] };
  }
}

/**
 * Adds `C-032` `media` to each of the member's submissions. The member reads their own attachments;
 * a withheld submission's media is never served. Nothing here exposes a path or a storage reference.
 */
export async function withSubmissionMedia(
  executor: Executor,
  submissions: readonly MyRecordSubmission[],
): Promise<readonly MyRecordSubmissionWithMedia[]> {
  const submissionsRepo = createSubmissionRepository(executor);
  return Promise.all(
    submissions.map(async (submission): Promise<MyRecordSubmissionWithMedia> => {
      let media: MyRecordMedia = { scanHeld: false, attachments: [] };
      try {
        const found = await submissionsRepo.findByReference(submission.reference);
        if (found !== null) {
          media = await readOwnAttachments(executor, found.id, found.status === 'withheld');
        }
      } catch {
        media = { scanHeld: false, attachments: [] };
      }
      return { ...submission, media };
    }),
  );
}

/** The shared `MediaIndicator` for one submission's own record; no scan-held attachment counts. */
export function submissionMediaIndicator(media: MyRecordMedia): MediaIndicator {
  // Only a scan-clean attachment counts towards the indicator (`C-023`, `C-032`).
  const kinds = [
    ...new Set(
      media.attachments
        .filter((attachment) => attachment.scanState === 'clean')
        .map((attachment) => attachment.kind),
    ),
  ].sort();
  return kinds.length === 0 ? { present: false, kinds: [] } : { present: true, kinds };
}
