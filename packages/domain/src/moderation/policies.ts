/**
 * The moderation invariants (`FEAT-011`, `C-049` to `C-052`).
 *
 * Everything here is pure and total: no I/O, no clock read, no mutation. The five-day window, the status
 * an action puts the comment in, the rule a removal must cite, the recusal and the restoration a
 * campaign role may not overturn are written once so the queue reads, the action and the appeal
 * decision cannot disagree about them (`packages/domain/AGENTS.md` Discipline).
 */
import type {
  AppealStatus,
  CommentStatus,
  ModerationAction,
  ModerationActionKind,
  ModerationReviewStatus,
} from '../discourse/entities.ts';
import type { ModerationFieldReason } from './entities.ts';

/** The window a reviewer owes the author, in days (`FEAT-011`, `C-051`). */
export const MODERATION_WINDOW_DAYS = 5;

/** `schema.md` `ModerationAction.reason` maximum. */
export const MODERATION_REASON_MAX_LENGTH = 1000;
/** `schema.md` `Appeal.reason` maximum. */
export const APPEAL_REASON_MAX_LENGTH = 1500;
/** `schema.md` `Appeal.outcomeReason` maximum. */
export const OUTCOME_REASON_MAX_LENGTH = 1000;
/** `C-049`, `C-051`: the queue page defaults to 20 and never exceeds 50 (`C-001` pagination). */
export const MODERATION_QUEUE_DEFAULT_LIMIT = 20;
export const MODERATION_QUEUE_MAX_LIMIT = 50;

/** `C-001` identifier forms for the records this module reads and writes. */
export const COMMENT_ID_PATTERN = /^cmt_[0-9A-Z]{4,26}$/;
export const APPEAL_ID_PATTERN = /^apl_[0-9A-Z]{4,26}$/;
export const MODERATION_ACTION_ID_PATTERN = /^mda_[0-9A-Z]{4,26}$/;
export const RULE_ID_PATTERN = /^rul_[0-9A-Z]{4,26}$/;
export const STAFF_ID_PATTERN = /^stf_[0-9A-Z]{4,26}$/;

/** `C-001` timestamps are RFC 3339, UTC, second precision, suffix `Z`. */
/**
 * The note a restored comment carries (`C-052`).
 *
 * `schema.md` stores no such column, so the sentence is derived at the boundary rather than written onto
 * the comment: every reversal reads the same, and the public record states that the text was removed and
 * then put back (`FEAT-011`).
 */
export const RESTORATION_NOTE = 'Removed and restored.';

/** A value read from an untrusted payload, or the reason it could not be read. */
export type Reading<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly field: string; readonly reason: ModerationFieldReason };

/** `C-001` timestamp formatting from an injected instant. */
export function toIsoSeconds(at: Date): string {
  return at.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** Whether a value is a comment identifier. */
export function isCommentId(value: unknown): value is string {
  return typeof value === 'string' && COMMENT_ID_PATTERN.test(value);
}

/** Whether a value is an appeal identifier. */
export function isAppealId(value: unknown): value is string {
  return typeof value === 'string' && APPEAL_ID_PATTERN.test(value);
}

/** Whether a value is a rule identifier. */
export function isRuleId(value: unknown): value is string {
  return typeof value === 'string' && RULE_ID_PATTERN.test(value);
}

/** Whether a value is a staff identifier. */
export function isStaffId(value: unknown): value is string {
  return typeof value === 'string' && STAFF_ID_PATTERN.test(value);
}

/** Whether a value is one of the four moderation actions (`schema.md`). */
export function isModerationActionKind(value: unknown): value is ModerationActionKind {
  return (
    value === 'remove' ||
    value === 'restore' ||
    value === 'hold_for_legal' ||
    value === 'release_from_legal'
  );
}

/** Whether a value is one of the five review states (`schema.md`). */
export function isModerationReviewStatus(value: unknown): value is ModerationReviewStatus {
  return (
    value === 'not_reviewable' ||
    value === 'open' ||
    value === 'upheld' ||
    value === 'reversed' ||
    value === 'invalid'
  );
}

/** Whether a value is one of the four appeal states (`schema.md`). */
export function isAppealStatus(value: unknown): value is AppealStatus {
  return value === 'open' || value === 'upheld' || value === 'reversed' || value === 'reassigned';
}

/** Whether an appeal still owes a decision. */
export function isAppealLive(status: AppealStatus): boolean {
  return status === 'open' || status === 'reassigned';
}

/**
 * The instant the reviewer's five-day window closes (`FEAT-011`, `C-051`).
 *
 * Derived from the recorded instant and the fixed window: no deadline is stored, so the delay the
 * screen publishes is always the record's own (`packages/domain/AGENTS.md` Discipline, derived state).
 */
export function decideByOf(instant: string): string {
  return new Date(Date.parse(instant) + MODERATION_WINDOW_DAYS * 24 * 60 * 60 * 1000)
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z');
}

/** Whether a case's window has already closed at the instant of the read. */
export function isPastDecisionWindow(decideBy: string, at: string): boolean {
  return Date.parse(decideBy) < Date.parse(at);
}

/**
 * The review state an action leaves behind (`C-050`).
 *
 * Only a removal enters independent review; a restoration, a legal hold and a release are recorded
 * actions that the reviewer never decides.
 */
export function reviewStatusForAction(action: ModerationActionKind): ModerationReviewStatus {
  return action === 'remove' ? 'open' : 'not_reviewable';
}

/** The comment status a plain action produces (`schema.md` Comment.status). */
export function commentStatusForAction(
  action: Exclude<ModerationActionKind, 'release_from_legal'>,
): CommentStatus {
  switch (action) {
    case 'remove':
      return 'removed';
    case 'restore':
      return 'restored';
    case 'hold_for_legal':
      return 'held_for_legal';
  }
}

/**
 * The status a comment held for legal review returns to when the hold is released.
 *
 * `Comment` has no "prior status" column, so the status is derived from the action log: a comment
 * removed before it was held returns to `removed`, one that stood published returns to `published`.
 * The actions arrive oldest first.
 */
export function commentStatusBeforeHold(actions: readonly ModerationAction[]): CommentStatus {
  for (let index = actions.length - 1; index >= 0; index -= 1) {
    const action = actions[index];
    if (action === undefined) continue;
    if (action.action === 'hold_for_legal') continue;
    if (action.action === 'remove') return 'removed';
    if (action.action === 'restore') return 'restored';
    return 'published';
  }
  return 'published';
}

/**
 * Whether a removal cited no rule (`FEAT-011`, `C-073`).
 *
 * `C-050` refuses a new removal without a `ruleId`, so this state only arises from a removal recorded
 * outside that action. It is invalid on review and is restored automatically rather than upheld.
 */
export function removalWithoutRule(action: ModerationAction): boolean {
  return action.action === 'remove' && (action.ruleId === undefined || action.ruleId === null);
}

/** Whether a reviewer has already reversed a removal of this comment (`FEAT-011`). */
export function hasReversedRemoval(actions: readonly ModerationAction[]): boolean {
  return actions.some((action) => action.action === 'remove' && action.reviewStatus === 'reversed');
}

/** The latest removal recorded against a comment, or `null` when none is. Actions arrive oldest first. */
export function latestRemoval(actions: readonly ModerationAction[]): ModerationAction | null {
  for (let index = actions.length - 1; index >= 0; index -= 1) {
    const action = actions[index];
    if (action !== undefined && action.action === 'remove') return action;
  }
  return null;
}

/** Whether any appeal on the comment still awaits a decision (`C-051`). */
export function hasLiveAppeal(appeals: readonly { readonly status: AppealStatus }[]): boolean {
  return appeals.some((appeal) => isAppealLive(appeal.status));
}

/**
 * The `rule_code` an `EVT-022` to `EVT-025` property carries (`analytics.md`).
 *
 * The taxonomy declares a stable lower-case token, while `Rule.code` is published as `R-02`. The value
 * is normalised rather than passed through, because the envelope refuses mixed case and a dropped event
 * would hide a removal from the analysis. A removal with no rule is named for what it is.
 */
export function analyticsRuleCode(code: string | null): string {
  if (code === null) return 'no_rule_cited';
  const normalised = code
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[-._]+|[-._]+$/g, '')
    .replace(/-{2,}/g, '-');
  return normalised.length === 0 ? 'no_rule_cited' : normalised.slice(0, 60);
}

/** Reads a required text field against its schema maximum. */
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
    return { ok: true, value: MODERATION_QUEUE_DEFAULT_LIMIT };
  }
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > MODERATION_QUEUE_MAX_LIMIT
  ) {
    return { ok: false, field: 'limit', reason: 'OUT_OF_BAND' };
  }
  return { ok: true, value };
}

/**
 * Reads the `includeDecided` flag (`C-049`).
 *
 * The route handler receives query strings, so the two spellings are accepted; anything else is a
 * malformed filter rather than a silent `false`.
 */
export function readIncludeDecided(value: unknown): Reading<boolean> {
  if (value === undefined || value === null || value === '') return { ok: true, value: false };
  if (value === true || value === 'true') return { ok: true, value: true };
  if (value === false || value === 'false') return { ok: true, value: false };
  return { ok: false, field: 'includeDecided', reason: 'OUT_OF_BAND' };
}

/** Reads an opaque pagination cursor; an empty value means the first page. */
export function readQueueCursor(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}
