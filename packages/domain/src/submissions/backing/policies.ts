/**
 * The backing invariants (`FEAT-005`, `C-017`, `C-018`, `C-085`).
 *
 * Everything here is pure and total: no I/O, no clock read, no mutation. The rules that outlive one
 * call site live here so the creation, the withdrawal, the summary read and the anomaly adjudication
 * cannot disagree about them.
 *
 * The anomaly thresholds are product policy, not schema: the Backing entity has no review column and
 * gains none (`C-085`, `FEAT-005`). The rule is evaluated against the day's activity at the moment it is
 * read, which is why the count can be held without a migration.
 */
import { addDays, toIsoSeconds, type Reading } from '../policies.ts';
import type {
  BackingAnomalyReason,
  BackingAnomalyVerdict,
  BackingDayActivity,
  BackingMemberView,
  BackingSubmissionView,
} from './entities.ts';

/**
 * The window an anomaly rule looks at: the trailing day ending at the read (`FEAT-005` "in one day").
 *
 * A trailing window is used rather than a calendar boundary so the rule holds at any hour and cannot be
 * escaped by backing across midnight.
 */
export const BACKING_ANOMALY_WINDOW_HOURS = 24;

/** `FEAT-005`: accounts created in the last seven days are the ones the volume rule counts. */
export const BACKING_NEW_ACCOUNT_AGE_DAYS = 7;

/**
 * `FEAT-005` / `C-085`: more than fifty backings inside the window trips the rule, so 50 is the ceiling
 * and 51 the first count that flags. No member is ever rejected for it; the published count is held.
 */
export const BACKING_ANOMALY_DAILY_LIMIT = 50;

/**
 * `reasonCode` on a voided backing (`C-085`, `EVT-017`): a stable upper-snake token, never a sentence.
 */
export const BACKING_VOID_REASON_PATTERN = /^[A-Z][A-Z0-9_]{2,59}$/;

/** `C-001` identifier form for a backing, as `schema.md` and the identifier prefix table spell it. */
export const BACKING_ID_PATTERN = /^bkg_[0-9A-Z]{4,26}$/;

/** The instant a window of whole hours opens, in `C-001` form. */
export function windowStart(at: string, hours: number): string {
  return toIsoSeconds(new Date(Date.parse(at) - hours * 60 * 60 * 1000));
}

/** The instants an anomaly evaluation reads, derived once from the clock (`C-085`). */
export interface BackingAnomalyWindow {
  /** The start of the trailing day. */
  readonly from: string;
  /** The instant the read was taken; also the window's end. */
  readonly to: string;
  /** Accounts created on or after this instant are "created in the last seven days". */
  readonly newAccountSince: string;
}

/** Derives the window the anomaly policy evaluates at the supplied instant. */
export function anomalyWindow(at: string): BackingAnomalyWindow {
  return {
    from: windowStart(at, BACKING_ANOMALY_WINDOW_HOURS),
    to: at,
    newAccountSince: addDays(at, -BACKING_NEW_ACCOUNT_AGE_DAYS),
  };
}

/** `FEAT-005`: a backing needs a resolved ward, because the ward spread is part of the record. */
export function hasResolvedWard(member: BackingMemberView): member is BackingMemberView & {
  readonly wardId: string;
} {
  return member.wardStatus === 'resolved' && member.wardId !== undefined;
}

/** `C-017`: the author is shown as author, never as a backer of their own submission. */
export function isOwnSubmission(submission: BackingSubmissionView, memberId: string): boolean {
  return submission.authorId === memberId;
}

/**
 * `C-017`: only a submission still on the record can be backed.
 *
 * A withdrawn submission keeps the backings it gathered and shows them as withdrawn (`FEAT-005`), so
 * the one status the contract names as a refusal is `withdrawn`. A decided submission remains backable:
 * the record is what a resident endorses, not only the open ask.
 */
export function isBackableSubmission(submission: BackingSubmissionView): boolean {
  return submission.status !== 'withdrawn';
}

/** The limits the anomaly policy evaluates against. Exported so a test can prove each boundary. */
export interface BackingAnomalyLimits {
  /** The most backings one day may carry before the count is held. */
  readonly dailyLimit: number;
}

/** `FEAT-005` / `C-085`: the one number the specification fixes for concentrated backing. */
export const DEFAULT_BACKING_ANOMALY_LIMITS: BackingAnomalyLimits = {
  dailyLimit: BACKING_ANOMALY_DAILY_LIMIT,
};

/**
 * Evaluates the two rules `FEAT-005` states for a submission's day (`C-085`).
 *
 * 1. More than fifty backings from accounts created in the last seven days on one submission in one day
 *    holds the count pending review, and the members are not rejected.
 * 2. Sudden concentrated backing from one ward marks the submission for anomaly review, and the count
 *    reads as under review while the case is open.
 *
 * `FEAT-005` states the first rule numerically and leaves the second without a figure. The second rule
 * therefore reuses the one threshold the specification fixes, applied to a single ward, rather than
 * the platform inventing a second number; the gap is reported for the specification to close. Both
 * rules only ever hold a count: neither removes a submission and neither refuses a member.
 */
export function evaluateBackingAnomaly(
  activity: BackingDayActivity,
  limits: BackingAnomalyLimits = DEFAULT_BACKING_ANOMALY_LIMITS,
): BackingAnomalyVerdict {
  const reasons: BackingAnomalyReason[] = [];
  if (activity.newAccountBackings > limits.dailyLimit) reasons.push('NEW_ACCOUNT_VOLUME');
  if (activity.wardBackings.some((entry) => entry.count > limits.dailyLimit)) {
    reasons.push('WARD_CONCENTRATION');
  }
  return {
    flagged: reasons.length > 0,
    reasons,
    countState: reasons.length > 0 ? 'under_review' : 'published',
  };
}

/** The `countState` an anomaly verdict publishes (`C-017`, `C-085`). */
export function backingCountState(activity: BackingDayActivity): 'published' | 'under_review' {
  return evaluateBackingAnomaly(activity).countState;
}

/** Reads a void reason code (`C-085` `reasonCode`, `EVT-017`). */
export function readVoidReasonCode(value: unknown): Reading<string> {
  if (typeof value !== 'string' || value.length === 0) {
    return { ok: false, field: 'reasonCode', reason: 'REQUIRED' };
  }
  return BACKING_VOID_REASON_PATTERN.test(value)
    ? { ok: true, value }
    : { ok: false, field: 'reasonCode', reason: 'PATTERN_MISMATCH' };
}
