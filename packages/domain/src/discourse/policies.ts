/**
 * The discourse invariants (`FEAT-006`, `FEAT-011`, `C-019`, `C-020`, `C-073`).
 *
 * Everything here is pure and total: no I/O, no clock read, no mutation. The body bounds, the status a
 * comment starts in, whether a thread accepts a comment and whether a comment may still be withdrawn
 * are written once so publication, withdrawal and the boundary read cannot disagree about them
 * (`packages/domain/AGENTS.md` Discipline).
 */
import {
  COMMENT_ROUTING_FLAGS,
  COMMENT_STATUSES,
  type CommentRoutingFlag,
  type CommentStatus,
  type CommentSubmissionView,
  type DiscourseFieldReason,
} from './entities.ts';

/** `schema.md` `Comment.body` minimum. The content is the member's; one character is the floor. */
export const COMMENT_BODY_MIN_LENGTH = 1;
/** `schema.md` `Comment.body` maximum. */
export const COMMENT_BODY_MAX_LENGTH = 2000;
/** `C-001` pagination: the comment page defaults to 20 and never exceeds 50. */
export const COMMENT_PAGE_DEFAULT_LIMIT = 20;
export const COMMENT_PAGE_MAX_LIMIT = 50;
/** `schema.md` `Submission.reference`. */
export const SUBMISSION_REFERENCE_PATTERN = /^ODP-[0-9]{6}$/;
/** `C-001` identifier form for a comment, as the prefix table spells it. */
export const COMMENT_ID_PATTERN = /^cmt_[0-9A-Z]{4,26}$/;
/** `C-001` identifier form for a submission. */
export const SUBMISSION_ID_PATTERN = /^sub_[0-9A-Z]{4,26}$/;

/** A value read from an untrusted payload, or the reason it could not be read. */
export type Reading<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly field: string; readonly reason: DiscourseFieldReason };

/** `C-001` timestamps are RFC 3339, UTC, second precision, suffix `Z`. */
export function toIsoSeconds(at: Date): string {
  return at.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** Whether a value is a public submission reference. */
export function isSubmissionReference(value: unknown): value is string {
  return typeof value === 'string' && SUBMISSION_REFERENCE_PATTERN.test(value);
}

/** Whether a value is one of the five `schema.md` comment statuses. */
export function isCommentStatus(value: unknown): value is CommentStatus {
  return typeof value === 'string' && (COMMENT_STATUSES as readonly string[]).includes(value);
}

/** Whether a value is one of the four advisory routing labels. */
export function isCommentRoutingFlag(value: unknown): value is CommentRoutingFlag {
  return typeof value === 'string' && (COMMENT_ROUTING_FLAGS as readonly string[]).includes(value);
}

/**
 * Reads a comment body against the `schema.md` bounds.
 *
 * A whitespace-only body is `REQUIRED`, because the member has not written anything; `TOO_SHORT` is
 * kept as the declared `C-019` token for a floor the schema sets above zero. The value is returned as
 * typed: the comment is the member's words, and trimming them would be an edit nobody asked for.
 */
export function readCommentBody(value: unknown): Reading<string> {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return { ok: false, field: 'body', reason: 'REQUIRED' };
  }
  if (value.trim().length < COMMENT_BODY_MIN_LENGTH) {
    return { ok: false, field: 'body', reason: 'TOO_SHORT' };
  }
  if (value.length > COMMENT_BODY_MAX_LENGTH) {
    return { ok: false, field: 'body', reason: 'TOO_LONG' };
  }
  return { ok: true, value };
}

/** Reads an advisory routing label; an absent label means the comment carries none (`C-019`). */
export function readRoutingFlag(value: unknown): Reading<CommentRoutingFlag | undefined> {
  if (value === undefined || value === null || value === '') return { ok: true, value: undefined };
  return isCommentRoutingFlag(value)
    ? { ok: true, value }
    : { ok: false, field: 'routingFlag', reason: 'ENUM_MISMATCH' };
}

/** Reads an author declaration; an absent value means the author declared nothing (`C-019`). */
export function readNamedEntityDeclaration(value: unknown): Reading<boolean> {
  if (value === undefined || value === null) return { ok: true, value: false };
  return typeof value === 'boolean'
    ? { ok: true, value }
    : { ok: false, field: 'containsNamedEntity', reason: 'PATTERN_MISMATCH' };
}

/**
 * The status a comment starts in (`C-019`, `FEAT-006`, `FEAT-014`).
 *
 * A comment that names a person or company in an allegation is held before publication and enters the
 * legal review queue. `C-019` names the author's declaration and a `named_allegation` classification as
 * the two facts that hold it; the advisory label alone never changes an existing status (`C-081`).
 *
 * The two frozen contracts do not agree on whether the advisory label may hold a comment: `C-019` says
 * a comment classified `named_allegation` is created held, while `C-081` says the label never holds a
 * comment. The publication rule below follows `C-019` for the comment's *initial* status, because that
 * is the interface this use case implements, and the conflict is reported rather than silently
 * resolved.
 */
export function commentInitialStatus(input: {
  readonly declaredNamedEntity: boolean;
  readonly routingFlag: CommentRoutingFlag | undefined;
}): Extract<CommentStatus, 'published' | 'held_for_legal'> {
  if (input.declaredNamedEntity || input.routingFlag === 'named_allegation')
    return 'held_for_legal';
  return 'published';
}

/**
 * Why a submission refuses a new comment, or `null` when the thread is open (`C-019`).
 *
 * `C-019` names exactly two refusals: a locked thread and a withdrawn submission. A held or out-of-area
 * submission still has a record page, so it is not refused here.
 */
export function submissionCommentRefusal(
  submission: CommentSubmissionView,
): 'THREAD_LOCKED' | 'SUBMISSION_WITHDRAWN' | null {
  if (submission.discussionLocked) return 'THREAD_LOCKED';
  if (submission.status === 'withdrawn') return 'SUBMISSION_WITHDRAWN';
  return null;
}

/**
 * Whether the author may still withdraw a comment (`C-020`).
 *
 * A removed comment is a decided moderation case and is appealed under `C-021`, not withdrawn; an
 * already withdrawn one is a resolved state. A held comment may be withdrawn while review is open, so
 * an author can retract an allegation they did not mean to make.
 */
export function isCommentWithdrawable(status: CommentStatus): boolean {
  return status !== 'removed' && status !== 'withdrawn';
}

/** The upper-snake reason token a stable audit record carries for an attached label. */
export function routingFlagReasonToken(flag: CommentRoutingFlag): string {
  return `ROUTING_FLAG_${flag.toUpperCase()}`;
}

/** Reads the page size `C-001` allows: default 20, maximum 50. */
export function readCommentPageLimit(value: unknown): Reading<number> {
  if (value === undefined || value === null) return { ok: true, value: COMMENT_PAGE_DEFAULT_LIMIT };
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > COMMENT_PAGE_MAX_LIMIT
  ) {
    return { ok: false, field: 'limit', reason: 'OUT_OF_BAND' };
  }
  return { ok: true, value };
}
