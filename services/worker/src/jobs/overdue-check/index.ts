/**
 * The twenty-one-day overdue check: contract, request validation and registration (`C-083`,
 * `FEAT-007`, `FEAT-008`, `EVT-027`, `screens/09-public-ledger.md`).
 *
 * The job exists so the public ledger is honest without anyone remembering to make it so: every
 * in-state submission still awaiting a decision past twenty-one days appears in the ledger, and the
 * campaign is told about it, on the day it happens and every day after.
 *
 * Two rules are taken from elsewhere rather than restated here. Whether a submission is overdue, and
 * by how many whole days, is `daysOverdue` from `packages/domain` — the same function the ledger, the
 * decision queue and the record page derive their figure from. Which submissions are eligible (in
 * state, awaiting a decision) is the read port's own scope, because out-of-area submissions are
 * excluded at the query, exactly as `C-025` and `C-074` exclude them.
 *
 * **The run key names the Lagos day.** `overdue-check:2026-11-19` is the run for 19 November in
 * Africa/Lagos, whatever UTC instant it starts at; a key whose date is not the Lagos date of `asOf`
 * is refused, because accepting it would silently run one day under another day's identity and the
 * ledger would carry the wrong period.
 */
import { INSTANT_PATTERN } from '@odp/domain';
import { lagosDateKeyOf } from '../lagos.ts';

/** The `job` value `C-083` names. */
export const OVERDUE_CHECK_JOB = 'overdue-check';

/** The contract this job implements. */
export const OVERDUE_CHECK_CONTRACT = 'C-083';

/**
 * The scope one overdue run is processed under.
 *
 * One scope for the whole job, because the batch is the whole record: two instances must not mark
 * the same day twice.
 */
export const OVERDUE_CHECK_LOCK_SCOPE = 'job:overdue-check';

/** The schedule `C-083` declares, written in Lagos as the area manual requires. */
export const OVERDUE_CHECK_SCHEDULE = {
  cron: '0 6 * * *',
  timeZone: 'Africa/Lagos',
} as const;

/** The run-key form: the job name, a colon, and the Lagos calendar date. */
export const OVERDUE_RUN_KEY_PATTERN = /^overdue-check:\d{4}-\d{2}-\d{2}$/;

/** The cache families a run invalidates, in the contract's own labels (`C-083` Response 200). */
export const OVERDUE_CACHE_LABELS = {
  public_ledger: 'ledger',
  commitment_register: 'commitment-register',
} as const;

/** The contract's `cacheInvalidated` values. */
export type OverdueCacheLabel = (typeof OVERDUE_CACHE_LABELS)[keyof typeof OVERDUE_CACHE_LABELS];

/** The `C-083` request. */
export interface OverdueCheckRequest {
  readonly job: string;
  readonly runKey: string;
  /** The instant the run is evaluated at, as `C-001` formats it. */
  readonly asOf: string;
  readonly dryRun: boolean;
}

/** The `C-083` response 200. */
export interface OverdueCheckResponse {
  readonly job: typeof OVERDUE_CHECK_JOB;
  readonly runKey: string;
  readonly outcome: 'completed';
  readonly overdueFound: number;
  readonly newlyOverdue: number;
  readonly eventsEmitted: number;
  readonly cacheInvalidated: readonly OverdueCacheLabel[];
  readonly durationMs: number;
}

/** The field reasons this job's request validation uses, from the frozen `C-001` set. */
export type OverdueFieldReason = 'REQUIRED' | 'PATTERN_MISMATCH' | 'OUT_OF_BAND';

/** The failure codes `C-083` declares. */
export type OverdueCheckFailureCode =
  'VALIDATION_FAILED' | 'CONFLICT_ALREADY_DECIDED' | 'SERVICE_DEGRADED';

/** The refusal `C-083` answers with, in the `C-001` shape. */
export interface OverdueCheckFailure {
  readonly ok: false;
  readonly code: OverdueCheckFailureCode;
  /** Stable upper-snake token naming the specific reason. */
  readonly cause: string;
  readonly message: string;
  readonly fields: Readonly<Record<string, OverdueFieldReason>>;
  /** `RUN_KEY_ALREADY_COMPLETED` answers with the prior result unchanged (`C-083`). */
  readonly prior?: OverdueCheckResponse;
}

/** The validation outcome: the request, or the refusal that stopped it. */
export type OverdueCheckReading =
  | { readonly ok: true; readonly request: OverdueCheckRequest }
  | { readonly ok: false; readonly failure: OverdueCheckFailure };

/** Builds a validation refusal. */
function refusal(
  cause: string,
  message: string,
  fields: Readonly<Record<string, OverdueFieldReason>>,
): OverdueCheckFailure {
  return { ok: false, code: 'VALIDATION_FAILED', cause, message, fields };
}

/**
 * The run key for a Lagos day.
 *
 * @param asOf - The run instant, as `C-001` formats it.
 * @returns `overdue-check:YYYY-MM-DD` in Africa/Lagos, or `null` when the instant cannot be read.
 */
export function overdueRunKeyFor(asOf: string): string | null {
  const date = lagosDateKeyOf(asOf);
  return date === null ? null : `${OVERDUE_CHECK_JOB}:${date}`;
}

/**
 * Validates one `C-083` request.
 *
 * `job`, `runKey` and `asOf` are required; `dryRun` is optional and defaults to `false`. A run key
 * that does not name the Lagos date of `asOf` is refused rather than reinterpreted.
 *
 * @param raw - The request as the scheduler or the job's transport delivered it.
 */
export function readOverdueCheckRequest(raw: unknown): OverdueCheckReading {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return {
      ok: false,
      failure: refusal('REQUEST_MALFORMED', 'The run request is not an object.', {}),
    };
  }
  const input = raw as Readonly<Record<string, unknown>>;
  const fields: Record<string, OverdueFieldReason> = {};

  const job = input['job'];
  if (job === undefined || job === null || job === '') fields['job'] = 'REQUIRED';
  else if (job !== OVERDUE_CHECK_JOB) fields['job'] = 'PATTERN_MISMATCH';

  const runKey = input['runKey'];
  if (runKey === undefined || runKey === null || runKey === '') fields['runKey'] = 'REQUIRED';
  else if (typeof runKey !== 'string' || !OVERDUE_RUN_KEY_PATTERN.test(runKey)) {
    fields['runKey'] = 'PATTERN_MISMATCH';
  }

  const asOf = input['asOf'];
  if (asOf === undefined || asOf === null || asOf === '') fields['asOf'] = 'REQUIRED';
  else if (typeof asOf !== 'string' || !INSTANT_PATTERN.test(asOf)) {
    fields['asOf'] = 'PATTERN_MISMATCH';
  }

  const dryRun = input['dryRun'];
  if (dryRun !== undefined && typeof dryRun !== 'boolean') fields['dryRun'] = 'OUT_OF_BAND';

  if (Object.keys(fields).length > 0) {
    return {
      ok: false,
      failure: refusal(
        'OVERDUE_CHECK_REQUEST_INVALID',
        'The run request does not match C-083.',
        fields,
      ),
    };
  }

  // Both are strings past this point; the checks above proved it.
  const key = runKey as string;
  const instant = asOf as string;
  const expected = overdueRunKeyFor(instant);
  if (expected === null || key !== expected) {
    return {
      ok: false,
      failure: refusal(
        'OVERDUE_CHECK_REQUEST_INVALID',
        'The run key does not name the Lagos day of the run instant.',
        { runKey: 'PATTERN_MISMATCH' },
      ),
    };
  }

  return {
    ok: true,
    request: {
      job: OVERDUE_CHECK_JOB,
      runKey: key,
      asOf: instant,
      dryRun: dryRun === true,
    },
  };
}

/**
 * The job's registration: what a scheduler entry needs to dispatch it (`services/worker/AGENTS.md`
 * Structure). The scheduler itself lives in `src/scheduler.ts`, outside this task's ownership; this
 * object is the part that belongs to the job.
 */
export const OVERDUE_CHECK_REGISTRATION = {
  job: OVERDUE_CHECK_JOB,
  contract: OVERDUE_CHECK_CONTRACT,
  runKeyFor: overdueRunKeyFor,
  lockScope: OVERDUE_CHECK_LOCK_SCOPE,
  schedule: OVERDUE_CHECK_SCHEDULE,
} as const;
