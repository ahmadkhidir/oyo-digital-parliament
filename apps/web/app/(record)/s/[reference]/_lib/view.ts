/**
 * The Submission Detail's view model (`screens/07-submission-detail.md`, `C-023`).
 *
 * The public read hands the page a `SubmissionRecord`; this module turns it into the parts the
 * screen renders, in the order the screen file names them: the status and its three badge variants,
 * the awaiting countdown, the decision in full, the commitment, the backing summary (the count, the
 * ward spread and the Checked share) and the discussion. Every sentence is composed here from the
 * catalogue, so no component assembles one and no raw enum token reaches a reader.
 *
 * Two rules are visible in the mapping and belong to the decisions this screen must make:
 *
 * - **The status is read from the datum, never stored.** `overdue` is the record's derived flag
 *   (`FEAT-007`, `C-083`); a decision names its own status; `out of area` has no status marker in
 *   the token family, so the badge carries the word and the neutral tint and no shape.
 * - **The backing number is never weighted.** The Checked share is stated beside the count with the
 *   percentage the two figures produce, so a reader judges the trust behind the number
 *   (`FEAT-005`).
 */
import type {
  CostBand,
  SubmissionPillar,
  SubmissionRecord,
  SubmissionRecordBacking,
  SubmissionRecordDecision,
} from '@odp/domain';
import { decisionDueAt } from '@odp/domain';
import type { StatusKey } from '@odp/ui';
import { interpolate } from '../../../../../lib/i18n/format';
import type { LaunchLocale, Messages } from '../../../../../messages';
import { formatRecordDate } from '../../../me/_lib/dates';

/** The catalogue slice this module words. */
export type DetailCopy = Messages['submissionDetail'];

/** The Status badge the screen renders: a token key, or `null` for the word-only badge. */
export interface DetailStatus {
  readonly key: StatusKey | null;
  readonly word: string;
}

/** One decision, live or superseded, worded for the block. */
export interface DecisionView {
  readonly title: string;
  readonly signatory: string;
  readonly reason: string;
  /** The refer decision's plain statement that the campaign cannot act; absent otherwise. */
  readonly note: string | null;
}

/** The commitment created by an accepted decision. */
export interface CommitmentView {
  readonly href: string;
  readonly reference: string;
  readonly pillarLabel: string;
  readonly owner: string;
  readonly costBand: string;
  readonly target: string;
  readonly flag: string | null;
  readonly statusKey: StatusKey;
  readonly statusWord: string;
}

/** One ward in the backing spread, with its number. */
export interface BackingSpreadRow {
  readonly wardId: string;
  readonly name: string;
  readonly line: string;
}

/** The backing summary: the count, the ward spread and the Checked share (`FEAT-005`). */
export interface BackingView {
  readonly countLine: string;
  readonly wardLine: string | null;
  readonly checkedLine: string | null;
  readonly underReview: boolean;
  readonly spread: readonly BackingSpreadRow[];
}

/** One published comment as the discussion list renders it. */
export interface CommentView {
  readonly id: string;
  readonly body: string;
  readonly byline: string;
  /** The comment's instant in `C-001` form; the list is ordered by it and it is not rendered twice. */
  readonly createdAt: string;
  /**
   * The comment's state (`C-073`, `FEAT-006`).
   *
   * `published` and `restored` are the public states; `removed`, `held` and `withdrawn` are the
   * author's own view of a comment the public thread omits.
   */
  readonly state: CommentState;
  /** Whether the viewer wrote it; only then are withdrawal and appeal offered. */
  readonly own: boolean;
  /** The rule a removal cited, in full; absent for every other state. */
  readonly removal: RemovalView | null;
  /** The state's own note: restored, withdrawn or held; absent for published and removed comments. */
  readonly note: string | null;
  readonly withdrawable: boolean;
  readonly appealable: boolean;
  readonly reportable: boolean;
}

/** The five states one comment can be shown in (`FEAT-006`, `FEAT-014`). */
export type CommentState = 'published' | 'restored' | 'removed' | 'held' | 'withdrawn';

/** The rule and reason a removal cites, exactly as the moderation log records them (`C-073`). */
export interface RemovalView {
  /** The rule code the removal cited, or `null` when it cited none. */
  readonly code: string | null;
  /** The rule's full text, or `null` when it cited none. */
  readonly text: string | null;
  /** The moderator's stated reason, in full. */
  readonly reason: string;
}

/** One comment the viewer wrote that the public read omits (`FEAT-006`, `FEAT-014`). */
export interface OwnComment {
  readonly id: string;
  readonly body: string;
  readonly createdAt: string;
  readonly status: 'removed' | 'held_for_legal' | 'withdrawn';
  readonly removal: RemovalView | null;
}

/** The viewer's own relation to the discussion, read beside the public record. */
export interface DiscussionRelation {
  /** The ids of the public comments the viewer wrote. */
  readonly own: ReadonlySet<string>;
  /** The viewer's own comments the public read omits. */
  readonly hidden: readonly OwnComment[];
}

/** The discussion, including the states a datum decides: empty, locked and the author's own view. */
export interface DiscussionView {
  readonly locked: boolean;
  readonly empty: boolean;
  readonly comments: readonly CommentView[];
  readonly moreHref: string | null;
  /** The viewer's own relation could not be read; the public thread still renders. */
  readonly relationFailed: boolean;
}

/** One attachment as the public gallery renders it (`C-023`, `FEAT-015`). */
export interface MediaView {
  readonly id: string;
  readonly kind: 'image' | 'video';
  readonly contentType: string;
  readonly width: number;
  readonly height: number;
  readonly durationSeconds: number | null;
  readonly position: number;
  /** The author's description: alt text for an image, a caption for a video. */
  readonly description: string;
  readonly thumbnailPath: string;
  readonly mediaPath: string;
  readonly posterPath: string | null;
}

/** Everything the page renders from the record, already translated. */
export interface DetailView {
  readonly reference: string;
  /** The submission's internal identifier; the report and appeal forms carry it, never the URL. */
  readonly submissionId: string;
  /** The h1: the submission's own words, or the withheld heading when they cannot be shown. */
  readonly heading: string;
  readonly body: string | null;
  readonly typeLabel: string;
  readonly byline: string;
  readonly pillar: SubmissionPillar;
  readonly pillarLabel: string;
  readonly wardName: string | null;
  readonly wardLocalGovernmentArea: string | null;
  readonly costBand: string | null;
  readonly responsibleAuthority: string | null;
  readonly status: DetailStatus;
  readonly overdue: boolean;
  readonly dueDate: string | null;
  readonly withdrawnDate: string | null;
  readonly legalNote: string | null;
  readonly media: readonly MediaView[];
  readonly decision: DecisionView | null;
  readonly superseded: readonly DecisionView[];
  readonly commitment: CommitmentView | null;
  readonly backing: BackingView;
  readonly discussion: DiscussionView;
  readonly withheld: boolean;
  readonly withdrawn: boolean;
  readonly outOfArea: boolean;
}

/** The plural form the catalogue offers for a count. */
function oneOrOther(locale: LaunchLocale, count: number): 'one' | 'other' {
  try {
    return new Intl.PluralRules(locale).select(count) === 'one' ? 'one' : 'other';
  } catch {
    return count === 1 ? 'one' : 'other';
  }
}

/** The locale's own digits and grouping. */
function formatCount(locale: LaunchLocale, count: number): string {
  return new Intl.NumberFormat(locale).format(count);
}

/** The Checked share as a whole percentage; the two counts are the only inputs. */
function formatShare(locale: LaunchLocale, part: number, whole: number): string {
  return new Intl.NumberFormat(locale, {
    style: 'percent',
    maximumFractionDigits: 0,
  }).format(whole === 0 ? 0 : part / whole);
}

/**
 * The badge state for one record (`screens/07` Status).
 *
 * A decision names its status, the derived overdue flag precedes the awaiting label, and an
 * out-of-area record carries its word without a marker because the branding token family declares
 * no out-of-area shape. That gap is reported rather than invented here.
 */
export function statusOf(copy: DetailCopy, record: SubmissionRecord): DetailStatus {
  const submission = record.submission;
  if (submission.status === 'withheld') return { key: 'withheld', word: copy.status.withheld };
  if (submission.status === 'withdrawn') return { key: 'withdrawn', word: copy.status.withdrawn };
  if (submission.status === 'out_of_area') return { key: null, word: copy.status.outOfArea };
  if (submission.overdue) return { key: 'overdue', word: copy.status.overdue };
  switch (record.decision?.type) {
    case 'commit':
      return { key: 'committed', word: copy.status.committed };
    case 'decline':
      return { key: 'declined', word: copy.status.declined };
    case 'refer':
      return { key: 'referred', word: copy.status.referred };
    default:
      return { key: 'awaiting-decision', word: copy.status.awaiting };
  }
}

/** One decision block, in full; nothing is collapsed or truncated (`screens/07` Edge Cases). */
export function decisionView(
  copy: DetailCopy,
  locale: LaunchLocale,
  decision: SubmissionRecordDecision,
): DecisionView {
  const authority = decision.authority?.trim() ?? '';
  const title =
    decision.type === 'commit'
      ? copy.decision.commit
      : decision.type === 'decline'
        ? copy.decision.decline
        : authority.length > 0
          ? interpolate(copy.decision.refer, { authority })
          : copy.decision.referUnknown;
  const note =
    decision.type === 'refer'
      ? authority.length > 0
        ? interpolate(copy.decision.referNote, { authority })
        : copy.decision.referNoteUnknown
      : null;
  return {
    title,
    signatory: interpolate(copy.decision.signatory, {
      name: decision.signatoryDisplayName,
      date: formatRecordDate(locale, decision.publishedAt),
    }),
    reason: decision.reason,
    note,
  };
}

/** The commitment row's slots, resolved (`screens/07` Commitment row). */
export function commitmentView(
  copy: DetailCopy,
  messages: Messages,
  locale: LaunchLocale,
  reference: string,
  commitment: NonNullable<SubmissionRecord['commitment']>,
): CommitmentView {
  return {
    href: `/s/${reference}`,
    reference,
    pillarLabel: messages.submit.pillar.options[commitment.pillar],
    owner: interpolate(copy.commitment.owner, { owner: commitment.owner }),
    costBand: interpolate(copy.commitment.costBand, {
      band: messages.submit.costBand.options[commitment.costBand],
    }),
    target: interpolate(copy.commitment.target, {
      date: formatRecordDate(locale, `${commitment.targetDate}T00:00:00Z`),
    }),
    flag: commitment.withdrawnByAuthor ? copy.commitment.withdrawnFlag : null,
    statusKey: commitment.status,
    statusWord: copy.commitment.statuses[commitment.status],
  };
}

/**
 * The backing summary (`FEAT-005`): distinct members, their ward spread and the Checked share.
 *
 * The count is stated exactly as recorded; the ward spread is the number of wards the active
 * backings were given from, with each ward's own line where the reference resolves its name. A count
 * the concentration rule holds states that it is under review instead of pretending to be settled.
 */
export function backingView(
  copy: DetailCopy,
  locale: LaunchLocale,
  backing: SubmissionRecordBacking,
  wardNames: ReadonlyMap<string, string>,
): BackingView {
  const total = backing.backingCount;
  const countLine =
    total === 0
      ? copy.backing.countNone
      : interpolate(
          oneOrOther(locale, total) === 'one' ? copy.backing.countOne : copy.backing.countOther,
          { count: formatCount(locale, total) },
        );

  const wards = backing.wardSpread.filter((row) => row.count > 0);
  const wardLine =
    total === 0 || wards.length === 0
      ? null
      : interpolate(
          oneOrOther(locale, wards.length) === 'one'
            ? copy.backing.wardsOne
            : copy.backing.wardsOther,
          { count: formatCount(locale, wards.length) },
        );

  const checkedLine =
    total === 0
      ? null
      : backing.checkedBackingCount === 0
        ? copy.backing.checkedNone
        : interpolate(copy.backing.checked, {
            checked: formatCount(locale, backing.checkedBackingCount),
            total: formatCount(locale, total),
            percent: formatShare(locale, backing.checkedBackingCount, total),
          });

  const spread: BackingSpreadRow[] = [];
  for (const row of wards) {
    const name = wardNames.get(row.wardId);
    if (name === undefined) continue;
    spread.push({
      wardId: row.wardId,
      name,
      line: interpolate(copy.backing.wardRow, {
        ward: name,
        count: formatCount(locale, row.count),
      }),
    });
  }

  return {
    countLine,
    wardLine,
    checkedLine,
    underReview: backing.countState === 'under_review',
    spread,
  };
}

/** The note a comment's own state carries, or `null` when its body speaks for itself. */
function commentNote(copy: DetailCopy, state: CommentState): string | null {
  switch (state) {
    case 'restored':
      return copy.discussion.notes.restored;
    case 'held':
      return copy.discussion.notes.held;
    case 'withdrawn':
      return copy.discussion.notes.withdrawn;
    case 'removed':
    case 'published':
      return null;
  }
}

/** One public comment as the author-aware list renders it. */
function publicCommentView(
  copy: DetailCopy,
  locale: LaunchLocale,
  comment: SubmissionRecord['discussion']['comments'][number],
  own: ReadonlySet<string>,
): CommentView {
  const state: CommentState = comment.status === 'restored' ? 'restored' : 'published';
  const isOwn = own.has(comment.id);
  return {
    id: comment.id,
    body: comment.body,
    byline: interpolate(copy.discussion.byline, {
      name: comment.authorDisplayName,
      date: formatRecordDate(locale, comment.createdAt),
    }),
    createdAt: comment.createdAt,
    state,
    own: isOwn,
    removal: null,
    note: commentNote(copy, state),
    withdrawable: isOwn && (state === 'published' || state === 'restored'),
    appealable: false,
    reportable: true,
  };
}

/** One of the viewer's own comments the public thread omits. */
function ownCommentView(copy: DetailCopy, locale: LaunchLocale, comment: OwnComment): CommentView {
  const state: CommentState =
    comment.status === 'removed'
      ? 'removed'
      : comment.status === 'held_for_legal'
        ? 'held'
        : 'withdrawn';
  return {
    id: comment.id,
    body: comment.body,
    byline: interpolate(copy.discussion.bylineSelf, {
      date: formatRecordDate(locale, comment.createdAt),
    }),
    createdAt: comment.createdAt,
    state,
    own: true,
    removal: comment.removal,
    note: commentNote(copy, state),
    withdrawable: false,
    appealable: state === 'removed',
    reportable: false,
  };
}

/**
 * The discussion list, with the empty and locked states and the author's own view.
 *
 * `C-023` returns only published and restored comments. `FEAT-006` requires a removal to be visible
 * in the author's view and `FEAT-014` keeps a held comment there too, so the viewer's own hidden
 * comments are merged in by their instant. A relation that could not be read leaves the public
 * thread intact and says so, rather than pretending the viewer wrote nothing.
 */
export function discussionView(
  copy: DetailCopy,
  locale: LaunchLocale,
  record: SubmissionRecord,
  moreHref: string | null,
  relation?: DiscussionRelation | null,
): DiscussionView {
  const own = relation?.own ?? new Set<string>();
  const publicIds = new Set(record.discussion.comments.map((comment) => comment.id));
  const comments: CommentView[] = [
    ...record.discussion.comments.map((comment) =>
      publicCommentView(copy, locale, comment, own),
    ),
    ...(relation?.hidden ?? [])
      .filter((comment) => !publicIds.has(comment.id))
      .map((comment) => ownCommentView(copy, locale, comment)),
  ].sort((left, right) => right.createdAt.localeCompare(left.createdAt));

  return {
    locked: record.discussion.locked,
    empty: comments.length === 0,
    comments,
    moreHref,
    relationFailed: relation === null,
  };
}

/** Reads a cost band label, or `null` when the submission carries none. */
function costBandLabel(messages: Messages, costBand: CostBand | undefined): string | null {
  return costBand === undefined ? null : messages.submit.costBand.options[costBand];
}

/**
 * Builds the whole screen view from one record.
 *
 * @param messages - The locale's catalogue.
 * @param locale - The locale in force.
 * @param record - The `C-023` record.
 * @param wardNames - The resolved names of the wards in the backing spread.
 * @param moreHref - The next page of comments, when the record has one.
 * @param relation - The viewer's own relation to the discussion; `null` when the read failed and
 *   absent when there is no session.
 */
export function buildDetailView(
  messages: Messages,
  locale: LaunchLocale,
  record: SubmissionRecord,
  wardNames: ReadonlyMap<string, string>,
  moreHref: string | null,
  relation?: DiscussionRelation | null,
  attachments: readonly MediaView[] = [],
): DetailView {
  const copy = messages.submissionDetail;
  const submission = record.submission;
  const typeLabel = copy.types[submission.type];
  const awaitingInState =
    submission.status === 'awaiting_decision' && submission.locationScope === 'in_state';

  return {
    reference: submission.reference,
    submissionId: submission.id,
    heading: submission.body.length > 0 ? submission.body : copy.withheld.heading,
    body: submission.body.length > 0 ? submission.body : null,
    typeLabel,
    byline: interpolate(copy.byline, {
      type: typeLabel,
      name: submission.authorDisplayName,
      date: formatRecordDate(locale, submission.submittedAt),
    }),
    pillar: submission.pillar,
    pillarLabel: messages.submit.pillar.options[submission.pillar],
    wardName: submission.ward?.name ?? null,
    wardLocalGovernmentArea: submission.ward?.localGovernmentArea ?? null,
    costBand: costBandLabel(messages, submission.costBand),
    responsibleAuthority: submission.responsibleAuthority ?? null,
    status: statusOf(copy, record),
    overdue: submission.overdue,
    dueDate: awaitingInState
      ? formatRecordDate(locale, decisionDueAt(submission.submittedAt))
      : null,
    withdrawnDate:
      submission.withdrawnAt === undefined
        ? null
        : formatRecordDate(locale, submission.withdrawnAt),
    legalNote: record.legalNote,
    media: attachments.map((attachment) => ({
      id: attachment.id,
      kind: attachment.kind,
      contentType: attachment.contentType,
      width: attachment.width,
      height: attachment.height,
      durationSeconds: attachment.durationSeconds,
      position: attachment.position,
      description: attachment.description,
      thumbnailPath: attachment.thumbnailPath,
      mediaPath: attachment.mediaPath,
      posterPath: attachment.posterPath,
    })),
    decision: record.decision === null ? null : decisionView(copy, locale, record.decision),
    superseded: record.supersededDecisions.map((decision) => decisionView(copy, locale, decision)),
    commitment:
      record.commitment === null
        ? null
        : commitmentView(copy, messages, locale, submission.reference, record.commitment),
    backing: backingView(copy, locale, submission.backing, wardNames),
    discussion: discussionView(copy, locale, record, moreHref, relation),
    withheld: submission.status === 'withheld',
    withdrawn: submission.status === 'withdrawn',
    outOfArea: submission.status === 'out_of_area',
  };
}
