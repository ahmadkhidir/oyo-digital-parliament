/**
 * The backing types (`schema.md` Backing; `C-017`, `C-018`).
 *
 * A backing is one member's support for one submission, recorded instead of a duplicate submission
 * (`FEAT-005`). Field names and enum spellings mirror `schema.md` verbatim, and the failure shape is the
 * submission module's `C-001` envelope so the web layer wraps both modules the same way.
 *
 * The two snapshot fields are the whole reason the entity carries more than a pair of references:
 * `identityStateAtBacking` lets a count be split into its Checked share later, and `wardIdAtBacking`
 * keeps the ward spread fixed when a member moves (`FEAT-005`).
 */
import {
  type SubmissionFailure,
  type SubmissionFailureCode,
  type SubmissionFailureMeta,
  type SubmissionFieldReason,
  type SubmissionRecordBacking,
  type SubmissionRecordWardSpread,
  type SubmissionStatus,
  type SubmissionWardStatus,
} from '../entities.ts';

/** `Backing.state` — active, withdrawn by the member, or voided after anomaly review (`C-018`, `C-085`). */
export const BACKING_STATES = ['active', 'withdrawn', 'voided'] as const;
export type BackingState = (typeof BACKING_STATES)[number];

/** `Backing.identityStateAtBacking`, spelled as `Member.identityState` is. */
export const BACKING_IDENTITY_STATES = ['registered', 'checked'] as const;
export type BackingIdentityState = (typeof BACKING_IDENTITY_STATES)[number];

/** One member's support for one submission (`schema.md` Backing). */
export interface Backing {
  readonly id: string;
  readonly submissionId: string;
  readonly memberId: string;
  readonly identityStateAtBacking: BackingIdentityState;
  readonly wardIdAtBacking: string;
  readonly state: BackingState;
  readonly createdAt: string;
}

/** A backing before it is written: the state is always `active` on creation (`C-017`). */
export interface NewBacking {
  readonly id: string;
  readonly submissionId: string;
  readonly memberId: string;
  readonly identityStateAtBacking: BackingIdentityState;
  readonly wardIdAtBacking: string;
  readonly createdAt: string;
}

/**
 * The stored half of the backing summary (`C-017` `counts`, `FEAT-005`).
 *
 * The published count is distinct members, not weighted: the Checked share is reported beside it so a
 * reader can judge the trust behind the number rather than have the platform weigh it for them.
 */
export interface BackingTally {
  readonly backingCount: number;
  readonly checkedBackingCount: number;
  readonly wardSpread: readonly SubmissionRecordWardSpread[];
}

/**
 * The backing summary as `C-017`, `C-018` and `C-023` return it.
 *
 * `countState` is `under_review` while the concentration rule in `C-085` holds the public count. It is
 * derived from the day's activity at read time, never stored: the specification gives the Backing
 * entity no review column, so a stored flag would be a second source of truth.
 */
export type BackingCounts = SubmissionRecordBacking;

/** One ward's share of the backings written inside the anomaly window (`C-085`). */
export interface BackingWardWindowCount {
  readonly wardId: string;
  readonly count: number;
}

/** The activity on one submission inside the anomaly window (`C-085`, `FEAT-005`). */
export interface BackingDayActivity {
  /** Backings written in the window that anomaly review has not voided. */
  readonly windowBackings: number;
  /** Of those, the backings from accounts created in the last seven days. */
  readonly newAccountBackings: number;
  readonly wardBackings: readonly BackingWardWindowCount[];
}

/** The rules `C-085` states, as the values a verdict carries. */
export const BACKING_ANOMALY_REASONS = ['NEW_ACCOUNT_VOLUME', 'WARD_CONCENTRATION'] as const;
export type BackingAnomalyReason = (typeof BACKING_ANOMALY_REASONS)[number];

/** What the anomaly policy decided about a submission's day (`C-085`). */
export interface BackingAnomalyVerdict {
  readonly flagged: boolean;
  readonly reasons: readonly BackingAnomalyReason[];
  readonly countState: 'published' | 'under_review';
}

/** The `C-001` failure codes a backing operation can return. */
export type BackingFailureCode = SubmissionFailureCode | 'CONFLICT_DUPLICATE_BACKING';

/** A refused backing operation, in the same `C-001` shape the submission module returns. */
export interface BackingFailure extends Omit<SubmissionFailure, 'code'> {
  readonly code: BackingFailureCode;
}

/** Builds a refusal. Kept beside the shapes so every backing use case reports the same parts. */
export function backingFailure(
  code: BackingFailureCode,
  cause: string,
  message: string,
  fields: Readonly<Record<string, SubmissionFieldReason>> = {},
  meta?: SubmissionFailureMeta,
): BackingFailure {
  // The shape is the submission module's; only the code set widens by the frozen duplicate-backing code,
  // so the object is built rather than cast through the narrower factory.
  return meta === undefined
    ? { ok: false, code, cause, message, fields }
    : { ok: false, code, cause, message, fields, meta };
}

/** The submission facts a backing decision needs (`schema.md` Submission). */
export interface BackingSubmissionView {
  readonly id: string;
  readonly reference: string;
  readonly authorId: string;
  readonly status: SubmissionStatus;
}

/** The member facts a backing decision needs (`schema.md` Member). */
export interface BackingMemberView {
  readonly id: string;
  readonly wardId?: string;
  readonly wardStatus: SubmissionWardStatus;
  readonly identityState: BackingIdentityState;
  readonly createdAt: string;
  readonly locale: 'en-NG' | 'yo-NG';
  /** Set when the account was anonymised; the member still holds a pseudonymous identifier. */
  readonly deletedAt?: string;
}
