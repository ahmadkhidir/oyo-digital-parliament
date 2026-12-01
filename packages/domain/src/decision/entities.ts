/**
 * The decision domain types (`schema.md` Decision, DecisionDraft, Commitment; `C-040` to `C-045`,
 * `C-074`).
 *
 * Field names and enum spellings mirror `schema.md` verbatim, so the projection to `packages/db` and
 * to the wire stays a rename-free mapping. The module holds only the shapes it needs: a decision and
 * its draft, the commitment a commit creates, the case being answered, and the queue and answer-rate
 * projections the staff surface reads.
 */

/** `Decision.type` (`schema.md`). */
export const DECISION_TYPES = ['commit', 'decline', 'refer'] as const;
export type DecisionType = (typeof DECISION_TYPES)[number];

/** `Commitment.costBand` — a stated band, never a figure (`schema.md`). */
export const DECISION_COST_BANDS = [
  'under_5m',
  '5m_to_20m',
  '20m_to_100m',
  '100m_to_500m',
  'over_500m',
  'unknown',
] as const;
export type DecisionCostBand = (typeof DECISION_COST_BANDS)[number];

/** `Commitment.pillar` and `Submission.pillar` — the seven manifesto pillars (`schema.md`). */
export const DECISION_PILLARS = [
  'local_government_autonomy',
  'infrastructure',
  'health',
  'education',
  'economy_and_jobs',
  'agriculture_and_minerals',
  'security',
] as const;
export type DecisionPillar = (typeof DECISION_PILLARS)[number];

/** `Commitment.status`, as a commitment the decision created can stand in (`schema.md`). */
export const DECISION_COMMITMENT_STATUSES = [
  'committed',
  'delivered',
  'slipped',
  'dropped',
] as const;
export type DecisionCommitmentStatus = (typeof DECISION_COMMITMENT_STATUSES)[number];

/** `Submission.status`, as the decision queue reads it (`schema.md`). */
export const DECISION_CASE_STATUSES = [
  'awaiting_decision',
  'decided',
  'withdrawn',
  'withheld',
  'out_of_area',
] as const;
export type DecisionCaseStatus = (typeof DECISION_CASE_STATUSES)[number];

/**
 * The queue states `C-040` accepts.
 *
 * `awaiting` is the queue's own state and its default: every submission that still owes an answer,
 * due and overdue together. `all` is the explicit history view, which lists decided submissions
 * beside the ones still owed.
 */
export const DECISION_QUEUE_STATES = ['awaiting', 'due', 'overdue', 'decided', 'all'] as const;
export type DecisionQueueState = (typeof DECISION_QUEUE_STATES)[number];

/** The staff roles that reach a decision surface (`C-040` to `C-045`). */
export const DECISION_CALLER_ROLES = [
  'response_staff',
  'operator',
  'moderator',
  'legal_reviewer',
  'external_reviewer',
  'ward_organiser',
] as const;
export type DecisionCallerRole = (typeof DECISION_CALLER_ROLES)[number];

/**
 * Who is asking.
 *
 * Every decision surface is a staff surface, so the caller always carries a staff identifier and the
 * role the session holds. A role check runs inside the use case, never in the caller
 * (`packages/domain/AGENTS.md` Discipline).
 */
export interface DecisionCaller {
  readonly staffId: string;
  readonly role: DecisionCallerRole;
  readonly correlationId?: string;
}

/** One published answer to one submission (`schema.md` Decision). */
export interface Decision {
  readonly id: string;
  readonly submissionId: string;
  readonly version: number;
  readonly type: DecisionType;
  readonly reason: string;
  readonly authority?: string;
  readonly signatoryId: string;
  readonly supersedesDecisionId?: string;
  readonly publishedAt: string;
}

/** A staff member's private draft of a decision (`schema.md` DecisionDraft). */
export interface DecisionDraft {
  readonly id: string;
  readonly submissionId: string;
  readonly staffId: string;
  readonly type: DecisionType;
  readonly reason?: string;
  readonly authority?: string;
  readonly owner?: string;
  readonly costBand?: DecisionCostBand;
  readonly targetDate?: string;
  readonly pillar?: DecisionPillar;
  /** When the reservation expires and a colleague may take the case (`C-041`). */
  readonly reservedUntil: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Who holds a live reservation, as `C-040` and `C-041` report it. */
export interface DecisionDraftHolder {
  readonly draftId: string;
  readonly staffId: string;
  readonly staffDisplayName: string;
  readonly reservedUntil: string;
}

/** A dated, costed promise created by an accepted decision (`schema.md` Commitment). */
export interface Commitment {
  readonly id: string;
  readonly decisionId: string;
  readonly submissionId: string;
  readonly wardId: string;
  readonly owner: string;
  readonly costBand: DecisionCostBand;
  readonly targetDate: string;
  readonly status: DecisionCommitmentStatus;
  readonly statusReason?: string;
  /** Whether the author withdrew the submission behind the commitment; the commitment stays. */
  readonly withdrawnByAuthor: boolean;
  readonly authorWithdrawnAt?: string;
  readonly pillar: DecisionPillar;
  readonly updatedAt: string;
}

/** The submission a decision answers, as the case read sees it (`C-041` to `C-044`). */
export interface DecisionCase {
  readonly submissionId: string;
  readonly reference: string;
  readonly authorId: string;
  readonly wardId?: string;
  readonly status: DecisionCaseStatus;
  readonly locationScope: 'in_state' | 'out_of_state';
  readonly submittedAt: string;
  /** Present when the author withdrew the submission; the answer rate excludes it before a decision. */
  readonly withdrawnAt?: string;
  /** The live decision's identifier, when one exists and the caller has not opened a revision. */
  readonly liveDecisionId?: string;
}

/** One row of the decision queue (`C-040`). */
export interface DecisionQueueRow {
  readonly submissionId: string;
  readonly reference: string;
  readonly ward?: { readonly id: string; readonly name: string };
  readonly submittedAt: string;
  readonly decisionDueAt: string;
  readonly daysRemaining: number;
  readonly daysOverdue: number | null;
  readonly status: DecisionCaseStatus;
  readonly backingCount: number;
  readonly checkedBackingCount: number;
  /** A colleague's live reservation; the draft's content is never part of this projection. */
  readonly decisionDraft: DecisionDraftHolder | null;
}

/** One page of the queue and its pinned counts (`C-040`). */
export interface DecisionQueuePage {
  readonly rows: readonly DecisionQueueRow[];
  readonly nextCursor: string | null;
  readonly dueTodayCount: number;
  readonly overdueCount: number;
}

/** The answer-rate figures `C-040` and `C-074` publish. */
export interface AnswerRateView {
  readonly value: number;
  readonly period: string;
  readonly answeredWithin21Days: number;
  readonly eligible: number;
}

/** One submission that has passed twenty-one days without a decision (`C-074` `listOverdue`). */
export interface OverdueSubmission {
  readonly submissionId: string;
  readonly reference: string;
  readonly wardId?: string;
  readonly submittedAt: string;
  readonly daysOverdue: number;
}

/** The `C-001` failure codes a decision surface can answer. */
export type DecisionFailureCode =
  | 'VALIDATION_FAILED'
  | 'FORBIDDEN_ROLE'
  | 'NOT_FOUND'
  | 'CONFLICT_ALREADY_DECIDED'
  /** `C-001`, `C-041`: another staff member holds the reservation. */
  | 'CONFLICT_RESERVED'
  | 'POLICY_VIOLATION'
  | 'LEGAL_HOLD'
  | 'SERVICE_DEGRADED';

/** A field-level reason token from the frozen `C-001` set. */
export type DecisionFieldReason =
  | 'REQUIRED'
  | 'PATTERN_MISMATCH'
  | 'OUT_OF_BAND'
  | 'TOO_SHORT'
  | 'TOO_LONG'
  | 'ENUM_MISMATCH'
  | 'IMMUTABLE'
  | 'ALREADY_SET'
  | 'UNKNOWN_FIELD'
  | 'NOT_FOUND'
  | 'REUSED_WITH_DIFFERENT_PAYLOAD';

/** Recovery metadata a refusal carries where its contract defines one (`C-001`, `C-041`, `C-043`). */
export interface DecisionFailureMeta {
  /** `C-041`, `C-043`: the live decision that blocks a fresh publication. */
  readonly existingDecisionId?: string;
  /** `C-043`: the role that must approve a target date ahead of the submission's quarter. */
  readonly approvalBy?: 'campaign_director';
  /** `C-041`, `C-043`: who holds the case and until when. */
  readonly holderStaffId?: string;
  readonly holderDisplayName?: string;
  readonly reservedUntil?: string;
  /** `C-001`: the page a refused caller is sent to. */
  readonly recoveryPath?: string;
  /** `C-001`: the request's retry window, in seconds. */
  readonly retryAfterSeconds?: number;
}

/** A refused decision operation, in the `C-001` shape the web layer wraps into an error envelope. */
export interface DecisionFailure {
  readonly ok: false;
  readonly code: DecisionFailureCode;
  /** Stable upper-snake token naming the specific reason. */
  readonly cause: string;
  /** One sentence for the operator; never echoes the refused value back. */
  readonly message: string;
  readonly fields: Readonly<Record<string, DecisionFieldReason>>;
  readonly meta?: DecisionFailureMeta;
}

/** Builds a refusal; every use case reports the same parts. */
export function decisionFailure(
  code: DecisionFailureCode,
  cause: string,
  message: string,
  fields: Readonly<Record<string, DecisionFieldReason>> = {},
  meta?: DecisionFailureMeta,
): DecisionFailure {
  return meta === undefined
    ? { ok: false, code, cause, message, fields }
    : { ok: false, code, cause, message, fields, meta };
}

/** Whether a value is a decision failure (used to narrow a replayed answer). */
export function isDecisionFailure(value: unknown): value is DecisionFailure {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<string, unknown>)['ok'] === false &&
    typeof (value as Record<string, unknown>)['code'] === 'string'
  );
}
