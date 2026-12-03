/**
 * The held case's media panel (`screens/18-legal-review.md`, `C-053`, `C-054`, `FEAT-015`).
 *
 * The legal reviewer sees a submission's attached images and video with the author's descriptions, so
 * the decision can be made on what is actually there, beside the reason the case was raised. The
 * projection is deliberately narrow: identifier, kind, the member's own description, scan state and
 * whether a legal-duty deletion has removed the stored media. No storage reference, filename,
 * checksum or byte count ever leaves the server, and no member name or number is here.
 *
 * `reported` names the items a report named (`C-022`, `LegalReview.reportedAttachmentIds`); a report
 * about the text alone names none. `scanHeld` states the case reached the queue from the safety scan
 * rather than from a report (`C-094`, `LEGAL_SCAN_HELD_REASON`).
 */
import { createAttachmentRepository, type Executor } from '@odp/db';
import { LEGAL_SCAN_HELD_REASON } from '@odp/domain';
import type { AttachmentKind, AttachmentScanState } from '@odp/domain';
import type { LegalRuntime } from './runtime';

/** One attachment on the held case, for the legal reviewer only; no path, no storage reference. */
export interface LegalMediaItem {
  readonly id: string;
  readonly kind: AttachmentKind;
  /** The author's own description; `null` when none was written. */
  readonly description: string | null;
  readonly scanState: AttachmentScanState;
  /** True when a report named this item (`C-022`). */
  readonly reported: boolean;
  /** True when the law required this media removed; the row stays, the bytes are gone (`C-054`). */
  readonly mediaDeleted: boolean;
  /** `media` variant path for a processed, servable attachment; `null` when it cannot be shown. */
  readonly mediaPath: string | null;
  /** A video's poster variant; `null` otherwise. */
  readonly posterPath: string | null;
}

/** The case's media, and whether the case reached the queue from the safety scan. */
export interface LegalMediaView {
  readonly items: readonly LegalMediaItem[];
  readonly scanHeld: boolean;
  /** The reported items named (`C-022`); `[]` when a report was about the text alone. */
  readonly reportedAttachmentIds: readonly string[];
}

/** Reads the held submission's attachments for the legal panel; never fails the case. */
export async function readCaseMedia(
  runtime: LegalRuntime,
  legalReviewId: string,
  submissionId: string | null,
): Promise<LegalMediaView> {
  const empty: LegalMediaView = { items: [], scanHeld: false, reportedAttachmentIds: [] };
  if (submissionId === null) return empty;
  try {
    const executor: Executor = runtime.database.db;
    const review = await runtime.legal.legalReviews.findById(legalReviewId);
    const reportedAttachmentIds = review?.reportedAttachmentIds ?? [];
    const scanHeldFromReview = review?.reason === LEGAL_SCAN_HELD_REASON;
    const rows = await createAttachmentRepository(executor).listByParent({ submissionId });
    const reported = new Set(reportedAttachmentIds);
    const items: LegalMediaItem[] = [...rows]
      .sort((left, right) => left.position - right.position)
      .map((row) => {
        const servable =
          row.processingState === 'processed' && row.deletedAt === undefined;
        const description =
          row.kind === 'image' ? (row.altText ?? null) : (row.caption ?? null);
        return {
          id: row.id,
          kind: row.kind,
          description,
          scanState: row.scanState,
          reported: reported.has(row.id),
          mediaDeleted: row.deletedAt !== undefined,
          // Same-origin media route the `C-094` contract names; a scan-held or not-yet-processed
          // attachment has no processed variant to serve. No storage address is exposed.
          mediaPath: servable ? `/api/attachments/${row.id}?variant=media` : null,
          posterPath:
            servable && row.kind === 'video' ? `/api/attachments/${row.id}?variant=poster` : null,
        };
      });
    return {
      items,
      scanHeld: scanHeldFromReview || rows.some((row) => row.scanState === 'held'),
      reportedAttachmentIds,
    };
  } catch {
    return empty;
  }
}
