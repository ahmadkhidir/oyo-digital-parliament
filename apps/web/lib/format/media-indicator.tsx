/**
 * The media indicator shared by screens 08, 09, 13 and 18 (`screens/08`, `screens/09`, `screens/13`,
 * `screens/18`; `C-023`, `C-024`, `C-025`, `C-032`, `C-054`, `FEAT-015`).
 *
 * An entry that carries media says so with its kinds — `image`, `video`, or both. It says nothing
 * else: no filename, no byte count, no storage reference, no personal data, and no path to the
 * stored media. A withheld, taken-down or out-of-area submission carries no indicator, because its
 * media is private with the record and the screen serves none. A scan-held attachment never raises
 * an indicator on a public screen; it is counted only on the member's own record (`screens/13`) and
 * on the legal reviewer's case (`screens/18`).
 *
 * `C-024`, `C-025` and `C-032` place this `media` object on every entry; the domain read shapes do
 * not carry it, so the web layer computes it here from the `@odp/db` attachment rows. Computing it
 * is read-only and adds no rule: which attachments count is the same filter screen 07 applies
 * (`C-023`) — processed, scan-clean and not removed — and visibility follows the submission's own
 * status through `mediaVisibilityForSubmissionStatus`.
 */
import type { ReactNode } from 'react';
import { createAttachmentRepository, type Executor } from '@odp/db';
import {
  mediaVisibilityForSubmissionStatus,
  type AttachmentKind,
  type AttachmentScanState,
  type SubmissionStatus,
} from '@odp/domain';
import type { Messages } from '../../messages';

/** The contract's `media` object: whether an entry carries images or video, and which. */
export interface MediaIndicator {
  /** True when the submission carries at least one image or a video. */
  readonly present: boolean;
  /** The kinds carried, `image`, `video`, or both; empty when it carries none. */
  readonly kinds: readonly AttachmentKind[];
}

/** The indicator for an entry that carries no public media. */
export const NO_MEDIA_INDICATOR: MediaIndicator = { present: false, kinds: [] };

/** One attachment row as the indicator reads it: kind and state only, never a path. */
export interface IndicatorAttachment {
  readonly kind: AttachmentKind;
  /** `C-094` processing lifecycle; only `processed` can show. */
  readonly processingState: 'queued' | 'processing' | 'processed' | 'failed';
  /** The machine safety scan result; only `clean` shows on a public entry. */
  readonly scanState: AttachmentScanState;
  /** Set when media was deleted under a legal duty (`C-054`); such an attachment never counts. */
  readonly deletedAt?: string | undefined;
}

/**
 * Builds the indicator from attachment rows. Only a processed, scan-clean, not-removed attachment
 * counts, and its kind is `image` or `video`. Nothing about the row's content or address is read.
 */
export function mediaIndicatorFromAttachments(
  attachments: readonly IndicatorAttachment[],
): MediaIndicator {
  const kinds = new Set<AttachmentKind>();
  for (const attachment of attachments) {
    if (attachment.processingState !== 'processed') continue;
    if (attachment.scanState !== 'clean') continue;
    if (attachment.deletedAt !== undefined) continue;
    kinds.add(attachment.kind);
  }
  return kinds.size === 0 ? NO_MEDIA_INDICATOR : { present: true, kinds: [...kinds].sort() };
}

/**
 * Applies the submission's visibility. A withheld, taken-down or out-of-area submission carries no
 * public indicator whatever its attachments are; `mediaVisibilityForSubmissionStatus` is the single
 * source of that derivation (`C-023`, `C-054`).
 */
export function mediaIndicatorForSubmission(
  status: SubmissionStatus,
  attachments: readonly IndicatorAttachment[],
): MediaIndicator {
  if (mediaVisibilityForSubmissionStatus(status) !== 'public') return NO_MEDIA_INDICATOR;
  return mediaIndicatorFromAttachments(attachments);
}

/**
 * Reads a submission's attachment rows for the indicator. A store that cannot answer yields no
 * indicator rather than failing the public read: the indicator is an extra fact, never the record.
 */
export async function readSubmissionAttachments(
  executor: Executor,
  submissionId: string,
): Promise<readonly IndicatorAttachment[]> {
  try {
    const rows = await createAttachmentRepository(executor).listByParent({ submissionId });
    return rows.map((row) => ({
      kind: row.kind,
      processingState: row.processingState,
      scanState: row.scanState,
      ...(row.deletedAt === undefined ? {} : { deletedAt: row.deletedAt }),
    }));
  } catch {
    return [];
  }
}

/** The catalogue slice the indicator words. */
export type MediaIndicatorCopy = Messages['mediaIndicator'];

/** The translated badge word for an indicator, or `null` when it carries none. */
export function mediaIndicatorWord(
  copy: MediaIndicatorCopy,
  indicator: MediaIndicator,
): string | null {
  if (!indicator.present) return null;
  const hasImage = indicator.kinds.includes('image');
  const hasVideo = indicator.kinds.includes('video');
  if (hasImage && hasVideo) return copy.both;
  if (hasVideo) return copy.video;
  return copy.images;
}

/** What the badge receives. */
export interface MediaIndicatorBadgeProps {
  readonly copy: MediaIndicatorCopy;
  readonly indicator: MediaIndicator;
}

/** The badge, or nothing when the entry carries no public media. */
export function MediaIndicatorBadge({ copy, indicator }: MediaIndicatorBadgeProps): ReactNode {
  const word = mediaIndicatorWord(copy, indicator);
  if (word === null) return null;
  return (
    <span className="inline-flex w-fit items-center rounded-sm bg-neutral-100 px-sm py-xs text-caption text-neutral-900">
      {word}
    </span>
  );
}
