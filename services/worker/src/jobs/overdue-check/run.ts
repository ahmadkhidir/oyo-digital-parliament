/**
 * The overdue check's body (`C-083`, `FEAT-007`, `FEAT-008`, `EVT-027`).
 *
 * The order of work is the contract's own:
 *
 * 1. **Validate** the request; a missing `runKey` or `asOf` is `VALIDATION_FAILED` and nothing runs.
 * 2. **Take the scope lock.** Another instance holding it means this one exits cleanly with no work.
 * 3. **Replay a completed run.** A run key already recorded answers `CONFLICT_ALREADY_DECIDED` with
 *    the prior result, unchanged, rather than recomputing it.
 * 4. **Read the overdue set** through the port that owns the query. Out-of-area submissions are
 *    excluded inside that read (`C-025`, `C-074`); the job never widens the scope, and it asks for
 *    the whole set in pages so a busy month is not truncated at the contract's page size.
 * 5. **Apply the twenty-one-day rule** with `daysOverdue`, the same function the ledger and the queue
 *    use, so the figures cannot disagree. A row the read returned but the rule does not call overdue
 *    is not counted, which is the one defensive check this body makes.
 * 6. **Emit `submission_overdue`** once per overdue submission for this run. Each payload is built
 *    and validated by the taxonomy's own builder (`C-089`), so an event the sink would reject cannot
 *    leave here. The run key is the day, and a completed key never runs twice, which is what "once
 *    per submission per day" rests on.
 * 7. **Invalidate the ledger and register families** (`C-024`, `C-025`, `C-075`) so the entries appear
 *    without anyone adding them. A refused invalidation does not fail the run — `C-075` makes the
 *    write path proceed and leaves the pre-warmer to clear it — and a family that refused is not
 *    claimed in the response.
 * 8. **Append one audit event** for the run as the `system` actor, carrying counts only.
 * 9. **Record the completed run**, then answer in the contract's exact shape.
 *
 * A `dryRun` stops after step 5: it reports what the run would do and writes nothing — no run key, no
 * event, no invalidation, no audit record — so rehearsal never consumes a real run.
 *
 * The job stages and reports; it never publishes a decision or edits a submission (`C-083`
 * Authority). Nothing here writes SQL, and every effect arrives through a port.
 */
import {
  appendAuditEvent,
  buildAnalyticsEvent,
  daysOverdue,
  type AnalyticsEmitRequest,
  type AnalyticsLocale,
  type AppendAuditEventDeps,
  type CacheInvalidationPort,
  type ClockPort,
  type OverdueSubmission,
} from '@odp/domain';
import {
  SYSTEM_ACTOR_ID,
  type RunLedger,
  type ScopeLock,
  type WorkerAuthorisation,
} from '../run-control.ts';
import {
  OVERDUE_CACHE_LABELS,
  OVERDUE_CHECK_JOB,
  OVERDUE_CHECK_LOCK_SCOPE,
  readOverdueCheckRequest,
  type OverdueCacheLabel,
  type OverdueCheckFailure,
  type OverdueCheckResponse,
} from './index.ts';

/** The page size the overdue read is walked in. `C-074` bounds one page at fifty. */
export const OVERDUE_PAGE_LIMIT = 50;

/**
 * How many pages one run walks before it stops.
 *
 * Ten thousand overdue submissions is far beyond the campaign's scale and far short of a runaway; a
 * store that never closes its cursor must not hold the run open, so the cap ends the read and the run
 * reports the rows it has.
 */
export const OVERDUE_PAGE_CAP = 200;

/** One page of the overdue set. */
export interface OverduePage {
  readonly rows: readonly OverdueSubmission[];
  readonly nextCursor: string | null;
}

/**
 * The overdue read, scoped by the query that owns the eligibility rule.
 *
 * `listInStateOverdue` is deliberately named for its scope: `C-083` counts in-state submissions only,
 * because no decision was promised for an out-of-area one, and that exclusion belongs where the SQL
 * is rather than in a filter applied after the fact.
 */
export interface InStateOverdueReader {
  listInStateOverdue(input: {
    /** The instant the twenty-one-day rule is applied at. */
    readonly at: string;
    readonly cursor: string | null;
    readonly limit: number;
  }): Promise<OverduePage>;
}

/** Where one `submission_overdue` event goes (`C-089`). */
export interface OverdueEventSink {
  emit(request: AnalyticsEmitRequest): Promise<void>;
}

/** Every effect the overdue check needs, and nothing else. */
export interface OverdueCheckPorts {
  readonly runs: RunLedger<OverdueCheckResponse>;
  readonly locks: ScopeLock;
  readonly overdue: InStateOverdueReader;
  readonly events: OverdueEventSink;
  readonly audit: AppendAuditEventDeps;
  readonly cache: CacheInvalidationPort;
  /** `evt_` and `ses_` identifiers for the emitted events. */
  readonly identifiers: { next(prefix: string): string };
  /** The run's own clock, used only for `durationMs`. */
  readonly clock: ClockPort;
}

/** What the deployment supplies to one invocation. */
export interface OverdueCheckContext {
  /** Proof the transport checked the worker secret (`C-083` Auth). */
  readonly authorisation: WorkerAuthorisation;
  /** The `C-089` release string. */
  readonly appVersion: string;
  /** The locale a system event is filed under; no person's preference is read. */
  readonly locale: AnalyticsLocale;
  readonly correlationId?: string;
}

/** The run's answer: the contract's response, a clean skip, or the refusal that stopped it. */
export type OverdueCheckRunResult =
  | { readonly kind: 'completed'; readonly response: OverdueCheckResponse }
  | { readonly kind: 'skipped'; readonly reason: 'LOCK_HELD' }
  | { readonly kind: 'refused'; readonly failure: OverdueCheckFailure };

/** The cache families a run invalidates, in the order the contract prints them. */
const INVALIDATED_FAMILIES = [
  { family: 'public_ledger', label: OVERDUE_CACHE_LABELS.public_ledger },
  { family: 'commitment_register', label: OVERDUE_CACHE_LABELS.commitment_register },
] as const;

/** A refusal in the `C-001` shape `C-083` declares. */
function failure(
  code: OverdueCheckFailure['code'],
  cause: string,
  message: string,
): OverdueCheckFailure {
  return { ok: false, code, cause, message, fields: {} };
}

/** The store-unavailable refusal `C-083` names. */
function storeUnavailable(message: string): OverdueCheckFailure {
  return failure('SERVICE_DEGRADED', 'PRIMARY_STORE_UNAVAILABLE', message);
}

/** The stable audit identifier for one run, shaped like the record identifiers the log carries. */
export function overdueRunIdFor(runKey: string): string {
  return `run_${runKey.slice(`${OVERDUE_CHECK_JOB}:`.length).replaceAll('-', '')}`;
}

/**
 * The subject a system event is filed under.
 *
 * `C-089` requires exactly one identity on every envelope — a pseudonymous `user_id` after
 * registration or an `anonymous_id` before it — and a scheduled run has neither: it acts for no
 * person. The event therefore carries the run's own opaque subject, which is shape-valid, contains no
 * person and joins no member. That the taxonomy defines no system subject is reported to the
 * coordinator rather than settled here.
 *
 * @param runKey - The run key, for example `overdue-check:2026-11-19`.
 */
export function systemEventSubjectFor(runKey: string): string {
  return `sys_${runKey.slice(`${OVERDUE_CHECK_JOB}:`.length).replaceAll('-', '')}`;
}

/** Reads the whole overdue set, page by page, within the run's own bound. */
async function collectOverdue(
  reader: InStateOverdueReader,
  at: string,
): Promise<readonly OverdueSubmission[]> {
  const rows: OverdueSubmission[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < OVERDUE_PAGE_CAP; page += 1) {
    const read = await reader.listInStateOverdue({
      at,
      cursor,
      limit: OVERDUE_PAGE_LIMIT,
    });
    rows.push(...read.rows);
    if (read.nextCursor === null) return rows;
    cursor = read.nextCursor;
  }
  return rows;
}

/** One row the rule agrees is overdue, with the whole days it has run past the deadline. */
interface OverdueRow {
  readonly submission: OverdueSubmission;
  readonly daysOverdue: number;
}

/**
 * Applies the twenty-one-day rule to what the read returned.
 *
 * @param rows - The read's rows.
 * @param asOf - The run instant.
 */
export function applyOverdueRule(
  rows: readonly OverdueSubmission[],
  asOf: string,
): readonly OverdueRow[] {
  const overdue: OverdueRow[] = [];
  for (const submission of rows) {
    const days = daysOverdue(submission.submittedAt, asOf);
    // The read is scoped to overdue submissions already; a row the rule does not call overdue is a
    // disagreement about the clock, not something to publish. It is left out rather than counted.
    if (days === null) continue;
    overdue.push({ submission, daysOverdue: days });
  }
  return overdue;
}

/**
 * Runs the overdue check once.
 *
 * @param raw - The `C-083` request, as it arrived.
 * @param context - The worker authorisation and the release the event envelope carries.
 * @param ports - Every effect the run needs.
 */
export async function runOverdueCheck(
  raw: unknown,
  context: OverdueCheckContext,
  ports: OverdueCheckPorts,
): Promise<OverdueCheckRunResult> {
  // The transport proves the worker secret before a job body is reached (`C-083` Auth). A body
  // entered without that proof is a wiring defect, and it stops here rather than writing anything.
  if (context.authorisation.kind !== 'worker-secret') {
    throw new Error('overdue-check was invoked without a worker-secret authorisation');
  }

  const reading = readOverdueCheckRequest(raw);
  if (!reading.ok) return { kind: 'refused', failure: reading.failure };
  const request = reading.request;

  const startedAt = ports.clock.now().getTime();
  const lock = await ports.locks.acquire(OVERDUE_CHECK_LOCK_SCOPE);
  // Another instance holds the scope: exit cleanly, without work and without an error.
  if (lock === null) return { kind: 'skipped', reason: 'LOCK_HELD' };

  try {
    const prior = await ports.runs.read(request.runKey);
    if (prior !== null) {
      return {
        kind: 'refused',
        failure: {
          ...failure(
            'CONFLICT_ALREADY_DECIDED',
            'RUN_KEY_ALREADY_COMPLETED',
            'That run key already completed; its prior result is returned unchanged.',
          ),
          prior: prior.response,
        },
      };
    }

    let rows: readonly OverdueSubmission[];
    try {
      rows = await collectOverdue(ports.overdue, request.asOf);
    } catch {
      return {
        kind: 'refused',
        failure: storeUnavailable(
          'The overdue set could not be read, so no submission was marked and no cache was invalidated.',
        ),
      };
    }

    const overdue = applyOverdueRule(rows, request.asOf);
    const newlyOverdue = overdue.filter((row) => row.daysOverdue === 1).length;
    const cacheInvalidated: OverdueCacheLabel[] = [];

    if (request.dryRun) {
      return {
        kind: 'completed',
        response: {
          job: OVERDUE_CHECK_JOB,
          runKey: request.runKey,
          outcome: 'completed',
          overdueFound: overdue.length,
          newlyOverdue,
          eventsEmitted: 0,
          cacheInvalidated,
          durationMs: ports.clock.now().getTime() - startedAt,
        },
      };
    }

    // `submission_overdue` (`EVT-027`), once per overdue submission for this run. A completed run key
    // never runs again, and the key is the Lagos day, so a submission is announced once a day at most.
    const sessionId = ports.identifiers.next('ses');
    const subject = systemEventSubjectFor(request.runKey);
    for (const row of overdue) {
      const built = buildAnalyticsEvent({
        name: 'submission_overdue',
        properties: { days_overdue: row.daysOverdue },
        eventId: ports.identifiers.next('evt'),
        occurredAt: request.asOf,
        sessionId,
        userId: null,
        anonymousId: subject,
        appVersion: context.appVersion,
        locale: context.locale,
        ...(context.correlationId === undefined ? {} : { correlationId: context.correlationId }),
      });
      if (!built.ok) {
        // Unreachable with a typed payload and a configured release; a refusal here is a wiring
        // defect, so it stops the run rather than being counted as emitted.
        throw new Error(`submission_overdue was refused by the taxonomy: ${built.cause}`);
      }
      try {
        await ports.events.emit(built.request);
      } catch {
        return {
          kind: 'refused',
          failure: storeUnavailable(
            'The overdue events could not all be emitted, so the run stops before invalidating any cache; the next tick retries it.',
          ),
        };
      }
    }

    // The ledger and the register, in one pass each. `C-075` makes a cache failure non-fatal: the
    // publication path proceeds and the pre-warmer clears the family on its next pass, so a family
    // that refused is simply not claimed here.
    for (const family of INVALIDATED_FAMILIES) {
      try {
        await ports.cache.invalidate({ family: family.family });
        cacheInvalidated.push(family.label);
      } catch {
        // The family keeps serving until its TTL; the run is still honest about what it cleared.
      }
    }

    const audited = await appendAuditEvent(ports.audit, {
      actorId: SYSTEM_ACTOR_ID,
      actorRole: 'system',
      action: 'overdue_check.completed',
      entityType: 'Run',
      entityId: overdueRunIdFor(request.runKey),
      occurredAt: request.asOf,
      reason:
        overdue.length === 0
          ? 'Daily overdue check completed; no submission is past twenty-one days.'
          : `Daily overdue check completed; ${String(overdue.length)} submission(s) past twenty-one days.`,
      ...(context.correlationId === undefined ? {} : { correlationId: context.correlationId }),
    });
    if (!audited.ok) {
      return {
        kind: 'refused',
        failure: storeUnavailable(
          'The run could not be written to the audit log, so it is not recorded as complete.',
        ),
      };
    }

    const response: OverdueCheckResponse = {
      job: OVERDUE_CHECK_JOB,
      runKey: request.runKey,
      outcome: 'completed',
      overdueFound: overdue.length,
      newlyOverdue,
      eventsEmitted: overdue.length,
      cacheInvalidated,
      durationMs: ports.clock.now().getTime() - startedAt,
    };

    try {
      await ports.runs.complete(request.runKey, response, request.asOf);
    } catch {
      return {
        kind: 'refused',
        failure: storeUnavailable(
          'The run completed but could not be recorded, so it will be retried on the next tick.',
        ),
      };
    }

    return { kind: 'completed', response };
  } finally {
    await lock.release();
  }
}
