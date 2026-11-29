/**
 * The cache pre-warm: contract, request validation and registration (`C-086`; `NFR-001`, `NFR-002`,
 * `NFR-003`, `NFR-010`, `architecture.md` Reporting Service).
 *
 * The job verifies that the public record pages a resident is most likely to open still render, so a
 * broken read path surfaces before a resident meets it. It **renders nothing itself**: `C-086`'s
 * authority is "re-renders what the reporting boundary already produces", so each target is handed to
 * the renderer port, which owns the page. The read path owns the read cache and its invalidation, so a
 * pass writes no cache entry and reports no stored size.
 *
 * Two rules the contract states outright are enforced here:
 *
 * - **A suppressed figure is never published unsuppressed.** A target that would render one is
 *   skipped and the run answers `POLICY_VIOLATION` naming it, rather than rendering a page that leaks
 *   a small count (`FEAT-009`).
 * - **An unknown target is refused at the door.** A target names one of the five public surfaces the
 *   contract prints; a name outside that set is `VALIDATION_FAILED`, not a silent no-op that leaves a
 *   page cold while the run reports success.
 */
import { lagosMinuteKeyOf } from '../lagos.ts';

/** The `job` value `C-086` names. */
export const CACHE_PREWARM_JOB = 'cache-prewarm';

/** The contract this job implements. */
export const CACHE_PREWARM_CONTRACT = 'C-086';

/** The scope one pre-warm pass is processed under. */
export const CACHE_PREWARM_LOCK_SCOPE = 'job:cache-prewarm';

/** The schedule `C-086` declares, written in Lagos as the area manual requires. */
export const CACHE_PREWARM_SCHEDULE = {
  cron: '*/10 * * * *',
  timeZone: 'Africa/Lagos',
} as const;

/** The run-key form: the job name, a colon, and the Lagos calendar minute. */
export const CACHE_PREWARM_RUN_KEY_PATTERN = /^cache-prewarm:\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/**
 * The public surfaces a target may name.
 *
 * The qualifier after the first colon is the renderer's (`page:1`, `2026-11`, `top-20`, `latest`); the
 * job validates the family and leaves the qualifier's meaning to the page it belongs to.
 */
export const PREWARM_TARGET_FAMILIES = [
  'record-home',
  'commitment-register',
  'ledger',
  'ward-report',
  'report-card',
] as const;

/** One target family. */
export type PrewarmTargetFamily = (typeof PREWARM_TARGET_FAMILIES)[number];

/** A target's grammar: a family, then zero or more colon-separated qualifiers. */
export const PREWARM_TARGET_PATTERN = /^[a-z][a-z-]*(?::[A-Za-z0-9][A-Za-z0-9._-]*)*$/;

/** The largest target list one pass accepts; the whole public record's hot pages are far fewer. */
export const PREWARM_MAX_TARGETS = 50;

/** The `C-086` request. */
export interface CachePrewarmRequest {
  readonly job: string;
  readonly runKey: string;
  readonly targets: readonly string[];
}

/** The `C-086` response 200. */
export interface CachePrewarmResponse {
  readonly job: typeof CACHE_PREWARM_JOB;
  readonly runKey: string;
  readonly outcome: 'completed';
  readonly pagesRendered: number;
  readonly pagesFailed: number;
  readonly oldestRenderedAt: string;
}

/** The field reasons this job's request validation uses, from the frozen `C-001` set. */
export type PrewarmFieldReason = 'REQUIRED' | 'PATTERN_MISMATCH' | 'ENUM_MISMATCH' | 'TOO_LONG';

/** The failure codes `C-086` declares, plus the replay refusal every job shares (`C-001`). */
export type CachePrewarmFailureCode =
  'VALIDATION_FAILED' | 'SERVICE_DEGRADED' | 'POLICY_VIOLATION' | 'CONFLICT_ALREADY_DECIDED';

/** The refusal `C-086` answers with, in the `C-001` shape. */
export interface CachePrewarmFailure {
  readonly ok: false;
  readonly code: CachePrewarmFailureCode;
  /** Stable upper-snake token naming the specific reason. */
  readonly cause: string;
  readonly message: string;
  readonly fields: Readonly<Record<string, PrewarmFieldReason>>;
  /** `SERVICE_DEGRADED`: how many targets were left to their last good copy. */
  readonly pagesSkipped?: number;
  /** `POLICY_VIOLATION`: the targets that were skipped for rendering a suppressed figure. */
  readonly skippedTargets?: readonly string[];
}

/** The validation outcome: the request, or the refusal that stopped it. */
export type CachePrewarmReading =
  | { readonly ok: true; readonly request: CachePrewarmRequest }
  | { readonly ok: false; readonly failure: CachePrewarmFailure };

/** A validation refusal. */
function refusal(
  cause: string,
  message: string,
  fields: Readonly<Record<string, PrewarmFieldReason>>,
): CachePrewarmFailure {
  return { ok: false, code: 'VALIDATION_FAILED', cause, message, fields };
}

/**
 * The run key for a Lagos minute.
 *
 * @param at - The instant the pass starts, as `C-001` formats it.
 * @returns `cache-prewarm:YYYY-MM-DDTHH:MM` in Africa/Lagos, or `null` when the instant cannot be read.
 */
export function prewarmRunKeyFor(at: string): string | null {
  const minute = lagosMinuteKeyOf(at);
  return minute === null ? null : `${CACHE_PREWARM_JOB}:${minute}`;
}

/** The family a target names, or `null` when it names none this job knows. */
export function targetFamily(target: string): PrewarmTargetFamily | null {
  const family = target.split(':')[0] ?? '';
  return (PREWARM_TARGET_FAMILIES as readonly string[]).includes(family)
    ? (family as PrewarmTargetFamily)
    : null;
}

/**
 * Validates one `C-086` request.
 *
 * `job`, `runKey` and a non-empty `targets` array are required. A malformed target is
 * `PATTERN_MISMATCH`; a well-formed one naming an unknown family is `ENUM_MISMATCH`, which is the
 * contract's "unknown target".
 *
 * @param raw - The request as the scheduler delivered it.
 */
export function readCachePrewarmRequest(raw: unknown): CachePrewarmReading {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return {
      ok: false,
      failure: refusal('PREWARM_REQUEST_MALFORMED', 'The pass request is not an object.', {}),
    };
  }
  const input = raw as Readonly<Record<string, unknown>>;
  const fields: Record<string, PrewarmFieldReason> = {};

  const job = input['job'];
  if (job === undefined || job === null || job === '') fields['job'] = 'REQUIRED';
  else if (job !== CACHE_PREWARM_JOB) fields['job'] = 'PATTERN_MISMATCH';

  const runKey = input['runKey'];
  if (runKey === undefined || runKey === null || runKey === '') fields['runKey'] = 'REQUIRED';
  else if (typeof runKey !== 'string' || !CACHE_PREWARM_RUN_KEY_PATTERN.test(runKey)) {
    fields['runKey'] = 'PATTERN_MISMATCH';
  }

  const targets = input['targets'];
  const readTargets: string[] = [];
  if (!Array.isArray(targets) || targets.length === 0) {
    fields['targets'] = 'REQUIRED';
  } else if (targets.length > PREWARM_MAX_TARGETS) {
    fields['targets'] = 'TOO_LONG';
  } else {
    let patternBroken = false;
    let familyUnknown = false;
    for (const candidate of targets) {
      if (typeof candidate !== 'string' || !PREWARM_TARGET_PATTERN.test(candidate)) {
        patternBroken = true;
        continue;
      }
      if (targetFamily(candidate) === null) {
        familyUnknown = true;
        continue;
      }
      readTargets.push(candidate);
    }
    if (patternBroken) fields['targets'] = 'PATTERN_MISMATCH';
    else if (familyUnknown) fields['targets'] = 'ENUM_MISMATCH';
  }

  if (Object.keys(fields).length > 0) {
    return {
      ok: false,
      failure: refusal('PREWARM_REQUEST_INVALID', 'The pass request does not match C-086.', fields),
    };
  }

  return {
    ok: true,
    request: {
      job: CACHE_PREWARM_JOB,
      runKey: runKey as string,
      targets: readTargets,
    },
  };
}

/**
 * The job's registration: what a scheduler entry needs to dispatch it (`services/worker/AGENTS.md`
 * Structure). The scheduler itself lives in `src/scheduler.ts`, outside this task's ownership.
 */
export const CACHE_PREWARM_REGISTRATION = {
  job: CACHE_PREWARM_JOB,
  contract: CACHE_PREWARM_CONTRACT,
  runKeyFor: prewarmRunKeyFor,
  lockScope: CACHE_PREWARM_LOCK_SCOPE,
  schedule: CACHE_PREWARM_SCHEDULE,
} as const;
