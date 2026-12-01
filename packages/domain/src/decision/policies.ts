/**
 * The pure rules of the decision and commitment surface (`FEAT-007`, `FEAT-008`, `C-040` to `C-045`,
 * `C-074`).
 *
 * Each function is total, reads no clock and mutates no argument. The rules that outlive one call
 * site live here: the twenty-four-hour reservation, the twenty-one-day deadline and its derived
 * overdue state, the commitment-validity check, the target-date policy the director gate hangs on,
 * and the answer rate computed from the record.
 */
import type {
  AnswerRateView,
  DecisionCostBand,
  DecisionDraft,
  DecisionFailureMeta,
  DecisionFieldReason,
  DecisionPillar,
  DecisionQueueState,
  DecisionType,
} from './entities.ts';
import {
  DECISION_COST_BANDS,
  DECISION_PILLARS,
  DECISION_QUEUE_STATES,
  DECISION_TYPES,
  decisionFailure,
  type DecisionFailure,
} from './entities.ts';

/** `FEAT-007`: every published in-state submission receives a decision within twenty-one days. */
export const DECISION_WINDOW_DAYS = 21;

/** `FEAT-007`: a saved draft reserves the case for twenty-four hours. */
export const DECISION_RESERVATION_HOURS = 24;

/** `schema.md` Decision.reason. */
export const DECISION_REASON_MAX_LENGTH = 2000;
/** `schema.md` Decision.authority. */
export const DECISION_AUTHORITY_MAX_LENGTH = 200;
/** `schema.md` Commitment.owner. */
export const DECISION_OWNER_MAX_LENGTH = 160;
/** `schema.md` Commitment.statusReason. */
export const DECISION_STATUS_REASON_MAX_LENGTH = 1000;

/** `C-040`: the queue page size. */
export const DECISION_QUEUE_DEFAULT_LIMIT = 20;
export const DECISION_QUEUE_MAX_LIMIT = 50;

/** A `C-001` calendar date. */
export const CALENDAR_DATE_PATTERN = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

/** A `C-001` instant. */
export const INSTANT_PATTERN = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$/;

/** The identifier `C-001` assigns to a pagination cursor. */
export const DECISION_CURSOR_PATTERN = /^cur_[0-9A-Z]{4,26}$/;

const DAY_MS = 24 * 60 * 60 * 1000;

/** One reading of an input value, in the shape the other domain modules use. */
export type Reading<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly field: string; readonly reason: DecisionFieldReason };

/** The instant form the record stores (`C-001`). */
export function toIsoSeconds(at: Date): string {
  return at.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** Adds whole hours to a `C-001` instant. */
export function addHours(instant: string, hours: number): string {
  return toIsoSeconds(new Date(Date.parse(instant) + hours * 60 * 60 * 1000));
}

/** Adds whole days to a `C-001` instant. */
export function addDays(instant: string, days: number): string {
  return toIsoSeconds(new Date(Date.parse(instant) + days * DAY_MS));
}

/** The `C-001` instant a saved draft's reservation runs to (`C-041`). */
export function reservationExpiry(savedAt: string): string {
  return addHours(savedAt, DECISION_RESERVATION_HOURS);
}

/** Whether a reservation is still live at an instant (`C-041`, `C-042`). */
export function isReservationLive(reservedUntil: string, at: string): boolean {
  return Date.parse(reservedUntil) > Date.parse(at);
}

/** The instant the twenty-one-day clock expires (`FEAT-007`). */
export function decisionDueAt(submittedAt: string): string {
  return addDays(submittedAt, DECISION_WINDOW_DAYS);
}

/** Whether the deadline has passed (`FEAT-007`). Derived, never stored. */
export function isOverdue(submittedAt: string, at: string): boolean {
  return Date.parse(at) > Date.parse(decisionDueAt(submittedAt));
}

/** Whole days remaining, rounded up so part of a day still counts (`C-040`). */
export function daysRemaining(submittedAt: string, at: string): number {
  return Math.max(0, Math.ceil((Date.parse(decisionDueAt(submittedAt)) - Date.parse(at)) / DAY_MS));
}

/** Whole days overdue, or `null` while the deadline stands (`C-040`). */
export function daysOverdue(submittedAt: string, at: string): number | null {
  const delta = Date.parse(at) - Date.parse(decisionDueAt(submittedAt));
  return delta > 0 ? Math.max(1, Math.ceil(delta / DAY_MS)) : null;
}

/** Whole days between submission and publication, never negative (`EVT-026`). */
export function daysSinceSubmission(submittedAt: string, publishedAt: string): number {
  return Math.max(0, Math.floor((Date.parse(publishedAt) - Date.parse(submittedAt)) / DAY_MS));
}

/** The `C-001` calendar date of an instant. */
export function calendarDateOf(instant: string): string {
  return instant.slice(0, 10);
}

/** The first day of the quarter containing an instant. */
export function quarterStartOf(instant: string): string {
  const date = new Date(Date.parse(instant));
  const month = date.getUTCMonth();
  const startMonth = Math.floor(month / 3) * 3;
  return `${date.getUTCFullYear()}-${String(startMonth + 1).padStart(2, '0')}-01`;
}

/**
 * The last day of the quarter containing an instant.
 *
 * `C-043` refuses a target date earlier than the submission's quarter without the director, so a
 * promise cannot be dated inside a quarter that has already been answered for.
 */
export function quarterEndOf(instant: string): string {
  const date = new Date(Date.parse(instant));
  const month = date.getUTCMonth();
  const endMonth = Math.floor(month / 3) * 3 + 3;
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), endMonth, 0));
  return calendarDateOf(lastDay.toISOString());
}

/** The `period` string `C-040` prints: an inclusive start and end. */
export function periodLabel(start: string, end: string): string {
  return `${calendarDateOf(start)}/${calendarDateOf(end)}`;
}

/**
 * The target-date policy (`C-043`, `operations.md` role table).
 *
 * A date in the past is refused outright. A date earlier than the end of the submission's quarter is
 * not refused, but it is not a response staff member's to make: it needs the campaign director.
 */
export function targetDatePolicy(input: {
  readonly targetDate: string;
  readonly submittedAt: string;
  readonly at: string;
}):
  | { readonly ok: true }
  | { readonly ok: false; readonly cause: string; readonly meta?: DecisionFailureMeta } {
  if (input.targetDate < calendarDateOf(input.at)) {
    return { ok: false, cause: 'TARGET_DATE_IN_PAST' };
  }
  if (input.targetDate < quarterEndOf(input.submittedAt)) {
    return {
      ok: false,
      cause: 'DIRECTOR_APPROVAL_REQUIRED',
      meta: { approvalBy: 'campaign_director' },
    };
  }
  return { ok: true };
}

/**
 * The answer rate (`overview.md`, `analytics.md`, `C-074`).
 *
 * The numerator is in-state submissions that received a decision within twenty-one days; the
 * denominator is every eligible in-state submission, with out-of-area and pre-decision withdrawals
 * removed and withheld submissions kept in.
 */
export function answerRateOf(counts: {
  readonly answeredWithin21Days: number;
  readonly eligible: number;
}): number {
  if (counts.eligible <= 0) return 0;
  const value = counts.answeredWithin21Days / counts.eligible;
  return Math.min(1, Math.max(0, Number(value.toFixed(4))));
}

/** The `C-040` answer-rate projection. */
export function answerRateView(input: {
  readonly answeredWithin21Days: number;
  readonly eligible: number;
  readonly periodStart: string;
  readonly periodEnd: string;
}): AnswerRateView {
  return {
    value: answerRateOf(input),
    period: periodLabel(input.periodStart, input.periodEnd),
    answeredWithin21Days: input.answeredWithin21Days,
    eligible: input.eligible,
  };
}

/** Whether a value names a decision type. */
export function isDecisionType(value: unknown): value is DecisionType {
  return typeof value === 'string' && (DECISION_TYPES as readonly string[]).includes(value);
}

/** Whether a value names a cost band. */
export function isDecisionCostBand(value: unknown): value is DecisionCostBand {
  return typeof value === 'string' && (DECISION_COST_BANDS as readonly string[]).includes(value);
}

/** Whether a value names a pillar. */
export function isDecisionPillar(value: unknown): value is DecisionPillar {
  return typeof value === 'string' && (DECISION_PILLARS as readonly string[]).includes(value);
}

/** Whether a value names a queue state. */
export function isDecisionQueueState(value: unknown): value is DecisionQueueState {
  return typeof value === 'string' && (DECISION_QUEUE_STATES as readonly string[]).includes(value);
}

/** Reads the decision type (`C-041`, `C-043`). */
export function readDecisionType(value: unknown): Reading<DecisionType> {
  if (value === undefined || value === null || value === '') {
    return { ok: false, field: 'type', reason: 'REQUIRED' };
  }
  if (!isDecisionType(value)) return { ok: false, field: 'type', reason: 'ENUM_MISMATCH' };
  return { ok: true, value };
}

/**
 * Reads a required text field with its schema maximum.
 *
 * @param value - The untrusted value.
 * @param field - The field path a refusal names.
 * @param max - The `schema.md` maximum length.
 */
export function readRequiredText(value: unknown, field: string, max: number): Reading<string> {
  if (value === undefined || value === null) return { ok: false, field, reason: 'REQUIRED' };
  if (typeof value !== 'string') return { ok: false, field, reason: 'PATTERN_MISMATCH' };
  const trimmed = value.trim();
  if (trimmed === '') return { ok: false, field, reason: 'REQUIRED' };
  if (trimmed.length > max) return { ok: false, field, reason: 'TOO_LONG' };
  return { ok: true, value: trimmed };
}

/** Reads an optional text field with its schema maximum. */
export function readOptionalText(
  value: unknown,
  field: string,
  max: number,
): Reading<string | null> {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== 'string') return { ok: false, field, reason: 'PATTERN_MISMATCH' };
  const trimmed = value.trim();
  if (trimmed === '') return { ok: true, value: null };
  if (trimmed.length > max) return { ok: false, field, reason: 'TOO_LONG' };
  return { ok: true, value: trimmed };
}

/** Reads a cost band (`C-041`, `C-043`). */
export function readDecisionCostBand(
  value: unknown,
  required: boolean,
): Reading<DecisionCostBand | null> {
  if (value === undefined || value === null || value === '') {
    return required
      ? { ok: false, field: 'costBand', reason: 'REQUIRED' }
      : { ok: true, value: null };
  }
  if (!isDecisionCostBand(value)) return { ok: false, field: 'costBand', reason: 'ENUM_MISMATCH' };
  return { ok: true, value };
}

/** Reads a pillar (`C-041`, `C-043`). */
export function readDecisionPillar(
  value: unknown,
  required: boolean,
): Reading<DecisionPillar | null> {
  if (value === undefined || value === null || value === '') {
    return required
      ? { ok: false, field: 'pillar', reason: 'REQUIRED' }
      : { ok: true, value: null };
  }
  if (!isDecisionPillar(value)) return { ok: false, field: 'pillar', reason: 'ENUM_MISMATCH' };
  return { ok: true, value };
}

/**
 * Reads a calendar target date.
 *
 * A pattern match is not enough: `2026-02-31` matches the shape and names no day, so the value is
 * round-tripped through `Date` and must come back unchanged.
 */
export function readTargetDate(value: unknown, required: boolean): Reading<string | null> {
  if (value === undefined || value === null || value === '') {
    return required
      ? { ok: false, field: 'targetDate', reason: 'REQUIRED' }
      : { ok: true, value: null };
  }
  if (typeof value !== 'string' || !CALENDAR_DATE_PATTERN.test(value)) {
    return { ok: false, field: 'targetDate', reason: 'PATTERN_MISMATCH' };
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || calendarDateOf(parsed.toISOString()) !== value) {
    return { ok: false, field: 'targetDate', reason: 'PATTERN_MISMATCH' };
  }
  return { ok: true, value };
}

/** Reads a `C-001` instant, or `null` when the value is not one. */
export function readInstant(value: unknown): string | null {
  return typeof value === 'string' && INSTANT_PATTERN.test(value) ? value : null;
}

/** Reads a queue state; `awaiting` is the queue's default working order (`C-040`). */
export function readQueueState(value: unknown): Reading<DecisionQueueState> {
  if (value === undefined || value === null || value === '') return { ok: true, value: 'awaiting' };
  if (!isDecisionQueueState(value)) {
    return { ok: false, field: 'state', reason: 'ENUM_MISMATCH' };
  }
  return { ok: true, value };
}

/** Reads a page size under the `C-001` convention: default 20, refused outside 1 to 50. */
export function readQueueLimit(value: unknown): Reading<number> {
  if (value === undefined || value === null || value === '') {
    return { ok: true, value: DECISION_QUEUE_DEFAULT_LIMIT };
  }
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > DECISION_QUEUE_MAX_LIMIT) {
    return { ok: false, field: 'limit', reason: 'OUT_OF_BAND' };
  }
  return { ok: true, value: parsed };
}

/** Reads a pagination cursor; an unreadable cursor starts from the first page (`C-001`). */
export function readQueueCursor(value: unknown): string | null {
  return typeof value === 'string' && DECISION_CURSOR_PATTERN.test(value) ? value : null;
}

/** Encodes a submission identifier as a queue cursor. */
export function queueCursorFor(submissionId: string): string {
  return `cur_${submissionId.startsWith('sub_') ? submissionId.slice(4) : submissionId}`;
}

/** The submission body a cursor names, or `null`. */
export function submissionIdFromCursor(cursor: string | null): string | null {
  return cursor === null ? null : `sub_${cursor.slice(4)}`;
}

/** Collects the field reasons of every failed reading into one map. */
export function fieldsOf(
  readings: readonly Reading<unknown>[],
): Record<string, DecisionFieldReason> {
  const fields: Record<string, DecisionFieldReason> = {};
  for (const reading of readings) {
    if (!reading.ok) fields[reading.field] = reading.reason;
  }
  return fields;
}

/** Refuses a caller whose role does not hold the action (`C-040` to `C-045`). */
export function requireResponseStaff(
  caller: { readonly role: string },
  allowed: readonly string[] = ['response_staff'],
): DecisionFailure | null {
  return allowed.includes(caller.role)
    ? null
    : decisionFailure(
        'FORBIDDEN_ROLE',
        'ROLE_NOT_PERMITTED',
        'This action needs a response staff session.',
      );
}

/** The default draft fields a decision composer starts from (`C-041`). */
export function draftReservationOf(input: {
  readonly draft: Omit<DecisionDraft, 'reservedUntil' | 'createdAt' | 'updatedAt'>;
  readonly at: string;
  readonly existing?: DecisionDraft;
}): DecisionDraft {
  return {
    ...input.draft,
    reservedUntil: reservationExpiry(input.at),
    createdAt: input.existing?.createdAt ?? input.at,
    updatedAt: input.at,
  };
}
