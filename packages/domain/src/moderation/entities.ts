/**
 * The moderation domain types (`FEAT-011`, `C-049` to `C-052`).
 *
 * The moderation module owns the review of a removal, the reviewer's decision and the case
 * reassignment. It reads the `Comment`, `Rule`, `ModerationAction` and `Appeal` rows the discourse module
 * already declares, so the schema vocabulary is imported rather than restated: there is one spelling of
 * `ModerationAction.reviewStatus` in this package, and a projection to `packages/db` or to the wire stays
 * a rename-free mapping (`packages/domain/AGENTS.md` Structure).
 *
 * Every shape here is a staff-facing projection. A member identifier is never returned, and the cases a
 * reviewer reads carry the comment's own text and the cited rule, never a name, a telephone number or a
 * ward (`screens/17-moderation-log.md`).
 */
import type { AnalyticsPayloads } from '../analytics/events.ts';
import type {
  AppealStatus,
  CommentRoutingFlag,
  CommentStatus,
  DiscourseCaller,
  ModerationActionKind,
  ModerationReviewStatus,
} from '../discourse/entities.ts';

/**
 * Who is asking.
 *
 * A member appeals their own removal; a moderator records an action and reads the removal log; an
 * external reviewer reads every case and decides it. The form is the discourse caller's, reused rather
 * than respelled so the `C-073` boundary can hand the same session to either module without a
 * translation layer. A role check runs inside each use case, never in a caller that might forget
 * (`packages/domain/AGENTS.md` Discipline).
 */
export type ModerationCaller = DiscourseCaller;

/** The two staff roles the moderation surfaces serve (`C-049`, `C-050`, `C-051`, `C-052`). */
export const MODERATION_STAFF_ROLES = ['moderator', 'external_reviewer'] as const;
export type ModerationStaffRole = (typeof MODERATION_STAFF_ROLES)[number];

/** The `C-001` failure codes a moderation operation can return. */
export type ModerationFailureCode =
  | 'VALIDATION_FAILED'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN_ROLE'
  | 'NOT_FOUND'
  | 'CONFLICT_ALREADY_DECIDED'
  | 'POLICY_VIOLATION'
  | 'LEGAL_HOLD'
  | 'SERVICE_DEGRADED';

/**
 * A field-level reason token from the `C-001` set.
 *
 * `NOT_FOUND` is the token `C-050` attaches to a retired or unknown `ruleId`, and `C-001` admits it to
 * the field-reason map by that entry.
 */
export type ModerationFieldReason =
  | 'REQUIRED'
  | 'PATTERN_MISMATCH'
  | 'OUT_OF_BAND'
  | 'TOO_SHORT'
  | 'TOO_LONG'
  | 'ENUM_MISMATCH'
  | 'UNKNOWN_FIELD'
  | 'NOT_FOUND'
  | 'REUSED_WITH_DIFFERENT_PAYLOAD';

/** Recovery metadata a refusal carries where its contract defines one (`C-001`). */
export interface ModerationFailureMeta {
  /** `C-050` `LEGAL_HOLD`: the date the open legal review is next looked at. */
  readonly reviewDate?: string;
  /** `C-001`: the page a refused caller is sent to. */
  readonly recoveryPath?: string;
  /** `C-001`: the request's retry window, in seconds. */
  readonly retryAfterSeconds?: number;
}

/** A refused moderation operation, in the `C-001` shape the web layer wraps into an error envelope. */
export interface ModerationFailure {
  readonly ok: false;
  readonly code: ModerationFailureCode;
  /** Stable upper-snake token naming the specific reason. */
  readonly cause: string;
  /** One sentence for the operator; never echoes the refused value back. */
  readonly message: string;
  readonly fields: Readonly<Record<string, ModerationFieldReason>>;
  readonly meta?: ModerationFailureMeta;
}

/** Builds a refusal. Kept beside the shapes so every use case reports the same parts. */
export function moderationFailure(
  code: ModerationFailureCode,
  cause: string,
  message: string,
  fields: Readonly<Record<string, ModerationFieldReason>> = {},
  meta?: ModerationFailureMeta,
): ModerationFailure {
  return meta === undefined
    ? { ok: false, code, cause, message, fields }
    : { ok: false, code, cause, message, fields, meta };
}

/** Whether a value is a moderation refusal, for the boundary's status mapping. */
export function isModerationFailure(value: unknown): value is ModerationFailure {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    record['ok'] === false &&
    typeof record['code'] === 'string' &&
    typeof record['cause'] === 'string' &&
    typeof record['message'] === 'string'
  );
}

/** The cited rule as the moderation log prints it, in full (`C-049`). */
export interface ModerationCaseRule {
  readonly id: string;
  readonly code: string;
  readonly title: string;
  readonly text: string;
}

/** The author's appeal as the case row shows it (`C-049`). */
export interface ModerationCaseAppeal {
  readonly id: string;
  readonly reason: string;
  readonly status: AppealStatus;
}

/**
 * One open removal as the moderation log reads it (`C-049`, `screens/17-moderation-log.md`).
 *
 * `rule` is `null` only for the removal that carried no rule: the invalid case the log marks and the
 * review restores automatically (`FEAT-011`). `appeal` is `null` when the author has not appealed,
 * because removals are queued whether or not an appeal exists.
 */
export interface ModerationCaseRow {
  readonly moderationActionId: string;
  readonly commentId: string;
  readonly commentBody: string;
  readonly routingFlag: CommentRoutingFlag | null;
  readonly action: ModerationActionKind;
  readonly rule: ModerationCaseRule | null;
  readonly moderatorDisplayName: string;
  readonly occurredAt: string;
  readonly reviewStatus: ModerationReviewStatus;
  readonly appeal: ModerationCaseAppeal | null;
  readonly assignedReviewerId: string | null;
}

/** The `C-049` answer. */
export interface ModerationQueueRead {
  readonly ok: true;
  /** Removals awaiting review in the reader's scope. */
  readonly openCount: number;
  /** Open removals already past their five-day window; deferred state, never stored (`FEAT-011`). */
  readonly pastFiveDaysCount: number;
  readonly cases: readonly ModerationCaseRow[];
  readonly nextCursor: string | null;
}

/** The `C-049` result, or the refusal that stopped it. */
export type ReadModerationQueueResult = ModerationQueueRead | ModerationFailure;

/** The removal an appeal concerns, as the appeal queue shows it (`C-051`). */
export interface AppealCaseAction {
  /** The cited rule's code, or `null` for the invalid removal that cited none. */
  readonly ruleCode: string | null;
  readonly occurredAt: string;
}

/** One appeal as the reviewer's queue reads it (`C-051`, `screens/17-moderation-log.md`). */
export interface AppealCaseRow {
  readonly id: string;
  readonly commentId: string;
  readonly reason: string;
  readonly status: AppealStatus;
  readonly assignedReviewerId: string | null;
  readonly createdAt: string;
  /** `createdAt` plus the five-day window the reviewer owes the author (`FEAT-011`). */
  readonly decideBy: string;
  readonly moderationAction: AppealCaseAction | null;
}

/** The `C-051` answer. */
export interface AppealQueueRead {
  readonly ok: true;
  readonly appeals: readonly AppealCaseRow[];
  /** Appeals still open and past their decision date; deferred state, never stored. */
  readonly overdueCount: number;
  readonly nextCursor: string | null;
}

/** The `C-051` result, or the refusal that stopped it. */
export type ReadAppealQueueResult = AppealQueueRead | ModerationFailure;

/** The recorded action and the comment state it produced, as `C-050` returns them. */
export interface ModerationRecorded {
  readonly ok: true;
  readonly moderationAction: {
    readonly id: string;
    readonly commentId: string;
    readonly moderatorId: string;
    readonly action: ModerationActionKind;
    readonly ruleId?: string;
    readonly reason: string;
    readonly reviewStatus: ModerationReviewStatus;
    readonly occurredAt: string;
  };
  readonly comment: {
    readonly id: string;
    readonly status: CommentStatus;
  };
}

/** The `C-050` result, or the refusal that stopped it. */
export type ModerateCommentResult = ModerationRecorded | ModerationFailure;

/** The `C-021` answer: the open appeal and the date the reviewer owes a decision. */
export interface AppealCreated {
  readonly ok: true;
  readonly appeal: {
    readonly id: string;
    readonly commentId: string;
    readonly memberId: string;
    readonly reason: string;
    readonly status: 'open';
    readonly createdAt: string;
  };
  readonly decisionDueAt: string;
}

/** The `C-021` result, or the refusal that stopped it. */
export type CreateAppealResult = AppealCreated | ModerationFailure;

/**
 * The `C-052` answer: the decided appeal, the removal's review state and the comment.
 *
 * `restorationNote` is a contract field rather than a `Comment` property: `schema.md` stores no such
 * column, and the note is the same sentence every time a removal is undone, so it is derived here
 * instead of being written onto the comment row.
 */
export interface AppealDecision {
  readonly ok: true;
  readonly appeal: {
    readonly id: string;
    readonly status: AppealStatus;
    readonly reviewerId?: string;
    readonly assignedReviewerId?: string;
    readonly outcomeReason?: string;
    readonly decidedAt?: string;
  };
  readonly moderationAction: {
    readonly id: string;
    readonly reviewStatus: ModerationReviewStatus;
    readonly assignedReviewerId?: string;
    readonly reviewedAt?: string;
  };
  readonly comment: {
    readonly id: string;
    readonly status: CommentStatus;
    /** Present on a reversal and on the automatic restoration of an invalid removal. */
    readonly restorationNote?: string;
  };
}

/** The `C-052` result, or the refusal that stopped it. */
export type DecideAppealResult = AppealDecision | ModerationFailure;

/** The moderation event the module emits, named and shaped as `analytics.md` declares. */
export type ModerationAnalyticsEvent = (
  | { readonly name: 'comment_removed'; readonly properties: AnalyticsPayloads['comment_removed'] }
  | {
      readonly name: 'comment_restored';
      readonly properties: AnalyticsPayloads['comment_restored'];
    }
  | {
      readonly name: 'removal_invalidated';
      readonly properties: AnalyticsPayloads['removal_invalidated'];
    }
  | {
      readonly name: 'appeal_submitted';
      readonly properties: AnalyticsPayloads['appeal_submitted'];
    }
) & {
  readonly subject:
    | { readonly kind: 'staff'; readonly staffId: string }
    | { readonly kind: 'member'; readonly memberId: string };
  readonly locale?: 'en-NG' | 'yo-NG';
};
