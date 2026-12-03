/**
 * The legal invariants (`FEAT-014`, `C-022`, `C-053`, `C-054`).
 *
 * Everything here is pure and total: no I/O, no clock read, no mutation. The thirty-day review window,
 * the status a decision puts the item in, the public-note category rule and the shape of a brought-
 * forward review date are written once, so the queue, the decision and the date change cannot disagree
 * about them (`packages/domain/AGENTS.md` Discipline).
 */
import type { CommentStatus } from '../discourse/entities.ts';
import type { SubmissionStatus } from '../submissions/entities.ts';
import { mediaVisibilityForSubmissionStatus } from '../attachment/policies.ts';
import type {
  LegalCaseType,
  LegalDecisionStatus,
  LegalFieldReason,
  LegalReasonCategory,
  LegalReview,
  LegalReviewStatus,
} from './entities.ts';

/** The window an open legal case is next reviewed inside (`FEAT-014`, `schema.md` LegalReview.reviewAt). */
export const LEGAL_REVIEW_WINDOW_DAYS = 30;

/** `schema.md` `LegalReview.reason` maximum. */
export const LEGAL_REASON_MAX_LENGTH = 1000;
/** `schema.md` `LegalReview.outcomeReason` maximum. */
export const LEGAL_OUTCOME_REASON_MAX_LENGTH = 2000;
/** `schema.md` `LegalReview.publicNote` maximum. */
export const LEGAL_PUBLIC_NOTE_MAX_LENGTH = 500;

/** `C-053`: the queue page defaults to 20 and never exceeds 50 (`C-001` pagination). */
export const LEGAL_QUEUE_DEFAULT_LIMIT = 20;
export const LEGAL_QUEUE_MAX_LIMIT = 50;

/** The longest run of the held text a public note may share before it repeats the allegation. */
export const PUBLIC_NOTE_OVERLAP_WORDS = 6;

/**
 * The stable note a cleared item carries (`C-054`, `FEAT-014`).
 *
 * The sentence is a key resolved through the message catalogue at render time, not English stored in
 * the record, so both launch locales read the note and the ledger never publishes a string no
 * translator saw (`NFR-044`, `packages/domain/AGENTS.md` Task rules).
 */
export const LEGAL_REVIEWED_NOTE = 'legal.note.reviewed';
/** The stable note a restored item carries (`C-054`). */
export const LEGAL_RESTORED_NOTE = 'legal.note.removed_and_restored';

/**
 * `C-014` `LegalReview.reason` token for a scan match (`FEAT-015`).
 *
 * A scan-held publication opens its own case with this reason; it never claims an author declared a
 * named person or company, and no person opened the case by hand (`schema.md` LegalReview).
 */
export const LEGAL_SCAN_HELD_REASON = 'MEDIA_SCAN_HELD';
/** `C-014` `LegalReview.reason` token for an author-declared named person or company. */
export const LEGAL_NAMED_ENTITY_REASON = 'AUTHOR_DECLARED_NAMED_ENTITY';
/** The stable procedural note a held case publishes while undecided; never repeats the allegation (`C-023`). */
export const LEGAL_HELD_NOTE = 'This submission is held for legal review before it is published.';
/** The stable procedural note a scan-held case publishes while undecided (`C-014`, `C-023`, `FEAT-015`). */
export const LEGAL_SCAN_HELD_NOTE =
  'This submission is held for legal review after a safety scan match before it is published.';

/** `C-001` identifier forms for the records this module reads and writes. */
export const LEGAL_REVIEW_ID_PATTERN = /^lrv_[0-9A-Z]{4,26}$/;
export const SUBMISSION_ID_PATTERN = /^sub_[0-9A-Z]{4,26}$/;
export const COMMENT_ID_PATTERN = /^cmt_[0-9A-Z]{4,26}$/;

/** A value read from an untrusted payload, or the reason it could not be read. */
export type Reading<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly field: string; readonly reason: LegalFieldReason };

/** `C-001` timestamp formatting from an injected instant. */
export function toIsoSeconds(at: Date): string {
  return at.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** Whether a value is a legal review identifier. */
export function isLegalReviewId(value: unknown): value is string {
  return typeof value === 'string' && LEGAL_REVIEW_ID_PATTERN.test(value);
}

/** Whether a value is a submission identifier. */
export function isSubmissionId(value: unknown): value is string {
  return typeof value === 'string' && SUBMISSION_ID_PATTERN.test(value);
}

/** Whether a value is a comment identifier. */
export function isCommentId(value: unknown): value is string {
  return typeof value === 'string' && COMMENT_ID_PATTERN.test(value);
}

/** Whether a value is one of the four review states (`schema.md`). */
export function isLegalReviewStatus(value: unknown): value is LegalReviewStatus {
  return value === 'open' || value === 'cleared' || value === 'withheld' || value === 'takedown';
}

/** Whether a value is one of the three decisions a reviewer records (`C-054`). */
export function isLegalDecisionStatus(value: unknown): value is LegalDecisionStatus {
  return value === 'cleared' || value === 'withheld' || value === 'takedown';
}

/** Whether a value is one of the four reason categories a decision publishes (`C-054`). */
export function isLegalReasonCategory(value: unknown): value is LegalReasonCategory {
  return (
    value === 'named_allegation' ||
    value === 'content_standards' ||
    value === 'illegal_content' ||
    value === 'other'
  );
}

/**
 * The visibility a decision gives a submission's media (`C-054`, `FEAT-015`).
 *
 * Media leaves and returns with its submission: a withhold or takedown makes it private, a clear or
 * restore makes it public again, and a legal-duty deletion makes it gone. A comment carries no media, so
 * its answer is `public` with a zero count; the deletion flag is refused before this runs.
 */
export function mediaVisibilityForDecision(input: {
  readonly decision: LegalDecisionStatus;
  readonly current?: SubmissionStatus;
  readonly caseType: LegalCaseType | null;
  readonly mediaDeleted: boolean;
}): 'public' | 'private' | 'deleted' {
  if (input.caseType !== 'submission') return 'public';
  if (input.mediaDeleted) return 'deleted';
  return mediaVisibilityForSubmissionStatus(
    submissionStatusForDecision(input.decision, input.current),
  );
}

/** Whether a review is still open. */
export function isOpenLegalReview(review: Pick<LegalReview, 'status'>): boolean {
  return review.status === 'open';
}

/** The item a case concerns (`C-022`, `C-053`). */
export function caseTypeOf(
  review: Pick<LegalReview, 'submissionId' | 'commentId'>,
): LegalCaseType | null {
  if (review.submissionId !== undefined && review.commentId === undefined) return 'submission';
  if (review.commentId !== undefined && review.submissionId === undefined) return 'comment';
  return null;
}

/**
 * The instant an open case is next reviewed (`schema.md` LegalReview.reviewAt).
 *
 * Derived from the recorded instant and the fixed window: a case raised today is looked at within
 * thirty days, and the reviewer may bring that date forward (`FEAT-014`, `screens/18-legal-review.md`).
 */
export function legalReviewDateOf(requestedAt: string): string {
  return new Date(Date.parse(requestedAt) + LEGAL_REVIEW_WINDOW_DAYS * 24 * 60 * 60 * 1000)
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z');
}

/** Whole days between two `C-001` instants, never negative. */
export function daysBetween(from: string, to: string): number {
  const elapsed = Date.parse(to) - Date.parse(from);
  return elapsed <= 0 ? 0 : Math.floor(elapsed / 86_400_000);
}

/** The days a case has been open at the instant of the read or its decision (`C-053`). */
export function daysOpenOf(
  review: Pick<LegalReview, 'requestedAt' | 'decidedAt'>,
  at: string,
): number {
  return daysBetween(review.requestedAt, review.decidedAt ?? at);
}

/**
 * The days a submission's media stayed out of public view (`EVT-052`).
 *
 * A restore measures from the decision that withheld or took the item down - the review's
 * `decidedAt` - to the restore itself. A row with no recorded decision instant falls back to the
 * request time rather than reporting a restore that took no time at all.
 */
export function daysWithheldOf(
  review: Pick<LegalReview, 'requestedAt' | 'decidedAt'>,
  at: string,
): number {
  return daysBetween(review.decidedAt ?? review.requestedAt, at);
}

/**
 * The submission state a decision produces (`C-054`).
 *
 * Clearing publishes the item, so a withheld submission returns to the decision queue. Withholding and
 * taking down both leave a submission `withheld`; the `LegalReview.status` distinguishes the two, and the
 * row stays in the ledger either way. A submission that was already public - `decided` or `withdrawn` -
 * keeps the state its author and the record gave it, because a review of a later claim must not undo a
 * decision or a withdrawal.
 */
export function submissionStatusForDecision(
  decision: LegalDecisionStatus,
  current?: SubmissionStatus,
): SubmissionStatus {
  if (decision !== 'cleared') return 'withheld';
  if (current === 'decided' || current === 'withdrawn' || current === 'out_of_area') return current;
  return 'awaiting_decision';
}

/**
 * The comment state a decision produces (`C-054`).
 *
 * A cleared comment publishes; a withheld one stays out of the discussion but remains visible in the
 * moderation log and its author's view; a taken-down one is `removed` and its row is kept. A comment
 * its author withdrew stays withdrawn.
 */
export function commentStatusForDecision(
  decision: LegalDecisionStatus,
  current?: CommentStatus,
): CommentStatus {
  switch (decision) {
    case 'cleared':
      return current === 'withdrawn' ? 'withdrawn' : 'published';
    case 'withheld':
      return 'held_for_legal';
    case 'takedown':
      return 'removed';
  }
}

/** The outcome a `cleared` decision reverses, or `null` when the case is still open (`C-054`). */
export function restoredFromOf(
  status: LegalReviewStatus,
): Exclude<LegalReviewStatus, 'open' | 'cleared'> | null {
  return status === 'withheld' || status === 'takedown' ? status : null;
}

/** The public note a decision records: the reviewer's category note, or the stable reviewed note. */
export function publicNoteForDecision(
  decision: LegalDecisionStatus,
  suppliedNote: string | undefined,
): string {
  if (decision !== 'cleared' && suppliedNote !== undefined) return suppliedNote;
  return decision === 'cleared' ? LEGAL_REVIEWED_NOTE : '';
}

/**
 * Whether a public note repeats the allegation it is meant to describe (`C-054`).
 *
 * The reviewer's private reason may quote the held text; the public note may not. A note that shares a
 * run of {@link PUBLIC_NOTE_OVERLAP_WORDS} consecutive words with the held text, or with the reason the
 * case was raised, is treated as a reproduction rather than a category, and the write is refused. A
 * short note that contains the whole of a short source is caught the same way.
 */
export function publicNoteRepeatsAllegation(note: string, sources: readonly string[]): boolean {
  const noteWords = wordsOf(note);
  if (noteWords.length === 0) return false;
  for (const source of sources) {
    const sourceWords = wordsOf(source);
    if (sourceWords.length === 0) continue;
    if (sourceWords.length <= PUBLIC_NOTE_OVERLAP_WORDS) {
      if (containsRun(noteWords, sourceWords)) return true;
      continue;
    }
    for (let index = 0; index <= sourceWords.length - PUBLIC_NOTE_OVERLAP_WORDS; index += 1) {
      if (containsRun(noteWords, sourceWords.slice(index, index + PUBLIC_NOTE_OVERLAP_WORDS))) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Whether a proposed review date may be recorded (`FEAT-014`, `screens/18-legal-review.md`).
 *
 * A future date can only be brought forward; an already-overdue date may be rescheduled to any instant
 * between now and the thirty-day window, because a date in the past is not a promise to look again.
 */
export function isReviewDateAllowed(input: {
  readonly current: string;
  readonly next: string;
  readonly now: string;
}): boolean {
  const next = Date.parse(input.next);
  const now = Date.parse(input.now);
  if (Number.isNaN(next) || Number.isNaN(now) || next < now) return false;
  const current = Date.parse(input.current);
  if (Number.isNaN(current) || current <= now) {
    return next <= now + LEGAL_REVIEW_WINDOW_DAYS * 24 * 60 * 60 * 1000;
  }
  return next <= current;
}

/**
 * Reads a required text field against its schema maximum.
 *
 * A value made only of whitespace is missing, not a sentence; the recorded value is the caller's text
 * with its surrounding whitespace removed, never reworded.
 */
export function readRequiredText(
  value: unknown,
  field: string,
  maxLength: number,
): Reading<string> {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return { ok: false, field, reason: 'REQUIRED' };
  }
  return value.length > maxLength ? { ok: false, field, reason: 'TOO_LONG' } : { ok: true, value };
}

/** Reads an optional text field; an absent value stays absent rather than becoming an empty string. */
export function readOptionalText(
  value: unknown,
  field: string,
  maxLength: number,
): Reading<string | undefined> {
  if (value === undefined || value === null) return { ok: true, value: undefined };
  if (typeof value !== 'string') return { ok: false, field, reason: 'PATTERN_MISMATCH' };
  if (value.trim().length === 0) return { ok: true, value: undefined };
  return value.length > maxLength ? { ok: false, field, reason: 'TOO_LONG' } : { ok: true, value };
}

/** Reads an optional query filter against its closed enum. */
export function readEnumFilter<T extends string>(
  value: unknown,
  field: string,
  allowed: readonly T[],
): Reading<T | undefined> {
  if (value === undefined || value === null || value === '') return { ok: true, value: undefined };
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? { ok: true, value: value as T }
    : { ok: false, field, reason: 'ENUM_MISMATCH' };
}

/** Reads the page size `C-001` allows: default 20, maximum 50. */
export function readQueueLimit(value: unknown): Reading<number> {
  if (value === undefined || value === null) {
    return { ok: true, value: LEGAL_QUEUE_DEFAULT_LIMIT };
  }
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > LEGAL_QUEUE_MAX_LIMIT
  ) {
    return { ok: false, field: 'limit', reason: 'OUT_OF_BAND' };
  }
  return { ok: true, value };
}

/** Reads an opaque pagination cursor; an empty value means the first page. */
export function readQueueCursor(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/** The `C-001` date-time form. */
export const DATE_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;

/** Reads a required `C-001` instant. */
export function readDateTime(value: unknown, field: string): Reading<string> {
  if (typeof value !== 'string' || value.trim() === '') {
    return { ok: false, field, reason: 'REQUIRED' };
  }
  return !DATE_TIME_PATTERN.test(value) || Number.isNaN(Date.parse(value))
    ? { ok: false, field, reason: 'PATTERN_MISMATCH' }
    : { ok: true, value };
}

/** Normalises text to lower-case alphanumeric words. */
function wordsOf(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Whether `haystack` contains the whole `needle` as consecutive words. */
function containsRun(haystack: readonly string[], needle: readonly string[]): boolean {
  if (needle.length === 0 || needle.length > haystack.length) return false;
  for (let start = 0; start <= haystack.length - needle.length; start += 1) {
    let matched = true;
    for (let offset = 0; offset < needle.length; offset += 1) {
      if (haystack[start + offset] !== needle[offset]) {
        matched = false;
        break;
      }
    }
    if (matched) return true;
  }
  return false;
}
