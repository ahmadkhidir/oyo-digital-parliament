/**
 * The minute clock the worker's schedules are evaluated against (`services/worker/AGENTS.md`
 * Structure: "Calendar expressions are written in Africa/Lagos, never in the host's local zone").
 *
 * A schedule in this worker is a five-field cron expression with every field but minute and hour fixed
 * at `*`: the six obligations run daily or on a fixed minute interval, and nothing in `.contracts/cli/`
 * needs a day-of-month, month or weekday constraint. The parser accepts exactly that subset and refuses
 * anything else at boot, so a schedule that the runner could not honour never starts a process that
 * looks scheduled.
 *
 * Lagos is UTC+01:00 all year with no daylight saving, so the calendar shift is a fixed offset. This is
 * the same arithmetic `packages/platform`'s calendar helpers carry; the offset is restated here because
 * the worker runtime is the only consumer and the platform's helpers are not part of its root export.
 *
 * @module runtime/schedule
 */
import type { BatchRegistration } from './shutdown.ts';
import type { Logger } from './log.ts';

/** The offset of Africa/Lagos from UTC, in minutes. No seasonal change. */
export const LAGOS_OFFSET_MINUTES = 60;

/** A schedule reduced to the minutes and hours it fires at, in Lagos. */
export interface CronSchedule {
  readonly minutes: readonly number[];
  readonly hours: readonly number[];
}

/** The calendar parts of an instant, read in Lagos. */
export interface LagosParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
}

/**
 * Split one cron field into its values.
 *
 * @param field - `*`, `star step`, or a whole number such as `6`.
 * @param max - The field's inclusive upper bound.
 * @param name - The field's name, used in the refusal message.
 */
function parseField(field: string, max: number, name: string): readonly number[] {
  if (field === '*') return Array.from({ length: max + 1 }, (_, value) => value);

  const step = /^\*\/(\d{1,2})$/.exec(field);
  if (step !== null) {
    const every = Number(step[1]);
    if (!Number.isSafeInteger(every) || every < 1 || every > max) {
      throw new Error(`the ${name} step of a schedule must be between 1 and ${String(max)}`);
    }
    const values: number[] = [];
    for (let value = 0; value <= max; value += every) values.push(value);
    return values;
  }

  if (!/^\d{1,2}$/.test(field)) throw new Error(`the ${name} field of a schedule is not supported`);
  const value = Number(field);
  if (!Number.isSafeInteger(value) || value < 0 || value > max) {
    throw new Error(`the ${name} field of a schedule must be between 0 and ${String(max)}`);
  }
  return [value];
}

/**
 * Parse a five-field cron expression in the subset the worker uses.
 *
 * @param expression - The contract's schedule expression, for example `0 6 * * *`.
 * @throws when a field is outside the supported subset. A schedule is configuration, so a bad one
 *   stops the process rather than being quietly skipped.
 */
export function parseCronExpression(expression: string): CronSchedule {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) throw new Error('a schedule must have five cron fields');
  const [minute, hour, day, month, weekday] = fields;
  for (const field of [day, month, weekday]) {
    if (field !== '*') {
      throw new Error('a worker schedule fixes the day-of-month, month and weekday fields at *');
    }
  }
  if (minute === undefined || hour === undefined) {
    throw new Error('a schedule must name its minute and hour fields');
  }
  return {
    minutes: parseField(minute, 59, 'minute'),
    hours: parseField(hour, 23, 'hour'),
  };
}

/**
 * The Lagos calendar parts of an instant.
 *
 * @param instant - The instant to shift. The returned parts are what a Lagos reader's clock shows.
 */
export function lagosPartsOf(instant: Date): LagosParts {
  const shifted = new Date(instant.getTime() + LAGOS_OFFSET_MINUTES * 60 * 1000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

/**
 * Whether a schedule fires in the Lagos minute an instant falls in.
 *
 * @param schedule - The parsed expression.
 * @param instant - Any instant inside the minute being evaluated.
 */
export function matchesCron(schedule: CronSchedule, instant: Date): boolean {
  const parts = lagosPartsOf(instant);
  return schedule.hours.includes(parts.hour) && schedule.minutes.includes(parts.minute);
}

/** One schedule the worker dispatches, with the run it is due for. */
export interface ScheduledJob {
  /** The contract's `job` value, for example `overdue-check`. */
  readonly job: string;
  /** The contract the schedule belongs to, for example `C-083`. */
  readonly contract: string;
  readonly schedule: { readonly cron: string; readonly timeZone: 'Africa/Lagos' };
  /** The contract's run key for an instant, or `null` when the instant cannot be read. */
  readonly runKeyFor: (at: string) => string | null;
  /** Runs one tick. It returns the contract's outcome; it never publishes.
   *
   * The job body throws only for a wiring defect, because a contract refusal is a returned result.
   */
  readonly execute: (tick: ScheduledTick) => Promise<ScheduledOutcome>;
}

/** What one tick hands a job. */
export interface ScheduledTick {
  /** The run instant, as `C-001` formats it. */
  readonly at: string;
  /** The contract's run key, built from `at`. */
  readonly runKey: string;
  /** The correlation identifier the run's audit and log lines carry. */
  readonly correlationId: string;
}

/** The outcome of one dispatched run, in the terms the worker logs. */
export type ScheduledOutcome =
  | {
      readonly kind: 'completed';
      /** Counts only: no identifier, reference or text. */
      readonly counts: Readonly<Record<string, number>>;
    }
  | { readonly kind: 'skipped'; readonly reason: string }
  | { readonly kind: 'refused'; readonly code: string; readonly cause: string }
  | { readonly kind: 'failed'; readonly cause: string };

/** What one tick decided, for a test or an operator's log. */
export interface TickResult {
  readonly job: string;
  readonly runKey: string;
  readonly outcome: ScheduledOutcome;
}

/** What the runner needs. */
export interface SchedulerOptions {
  readonly jobs: readonly ScheduledJob[];
  readonly clock: { now(): Date };
  readonly logger: Logger;
  /** Registers a running batch with the shutdown controller, or `undefined` when none is installed. */
  readonly beginBatch?: (runKey: string) => BatchRegistration;
  /** The correlation identifier source; injected so a test is deterministic. */
  readonly newCorrelationId: () => string;
}

/** The worker's scheduler. */
export interface Scheduler {
  /** Starts the minute tick. Fires immediately, so a boot inside a due minute is not missed. */
  start(): void;
  /** Stops scheduling and waits for the runs already dispatched. */
  stop(): Promise<void>;
  /** Evaluates one instant. A test calls this instead of waiting for a minute boundary. */
  tick(at?: Date): Promise<readonly TickResult[]>;
}

/** The longest a timer waits before re-reading the clock, so a corrected clock is picked up. */
const MAX_TIMER_DELAY_MS = 30_000;

/** Milliseconds from an instant to the first millisecond of the next UTC minute. */
function millisToNextMinute(instant: Date): number {
  const remainder = instant.getTime() % 60_000;
  return remainder === 0 ? 60_000 : 60_000 - remainder;
}

/**
 * Create the scheduler.
 *
 * @param options - The schedule table, the injected clock, the logger and the batch seam.
 */
export function createScheduler(options: SchedulerOptions): Scheduler {
  const parsed = new Map<string, CronSchedule>();
  for (const job of options.jobs) {
    if (job.schedule.timeZone !== 'Africa/Lagos') {
      throw new Error(`the ${job.job} schedule must be written in Africa/Lagos`);
    }
    parsed.set(job.job, parseCronExpression(job.schedule.cron));
  }

  const lastRunKey = new Map<string, string>();
  const running = new Set<string>();
  let currentTick: Promise<readonly TickResult[]> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  const dispatch = (job: ScheduledJob, at: string, runKey: string): Promise<TickResult> => {
    running.add(job.job);
    lastRunKey.set(job.job, runKey);
    const correlationId = options.newCorrelationId();
    const log = options.logger.child({ correlationId });

    let batch: BatchRegistration | undefined;
    try {
      batch = options.beginBatch?.(runKey);
    } catch (error) {
      running.delete(job.job);
      log.warn('worker.batch.refused', { job: job.job, runKey, error });
      return Promise.resolve({
        job: job.job,
        runKey,
        outcome: { kind: 'skipped', reason: 'WORKER_DRAINING' },
      });
    }

    log.info('worker.job.started', { job: job.job, contract: job.contract, runKey });

    return (async (): Promise<TickResult> => {
      let outcome: ScheduledOutcome;
      try {
        outcome = await job.execute({ at, runKey, correlationId });
      } catch (error) {
        // A thrown body is a wiring defect rather than a contract refusal: it is logged and the next
        // tick tries again, instead of taking the process down with it.
        log.error('worker.job.failed', { job: job.job, runKey, error });
        outcome = { kind: 'failed', cause: 'JOB_BODY_THREW' };
      }

      if (outcome.kind === 'completed') {
        log.info('worker.job.completed', {
          job: job.job,
          runKey,
          outcome: outcome.kind,
          counts: outcome.counts,
        });
      } else if (outcome.kind === 'skipped') {
        log.info('worker.job.skipped', {
          job: job.job,
          runKey,
          outcome: outcome.kind,
          cause: outcome.reason,
        });
      } else if (outcome.kind === 'refused') {
        log.warn('worker.job.refused', {
          job: job.job,
          runKey,
          outcome: outcome.kind,
          code: outcome.code,
          cause: outcome.cause,
        });
      } else {
        log.error('worker.job.failed', {
          job: job.job,
          runKey,
          outcome: outcome.kind,
          cause: outcome.cause,
        });
      }

      return { job: job.job, runKey, outcome };
    })()
      .catch((error: unknown): TickResult => {
        log.error('worker.job.dispatch_failed', { job: job.job, runKey, error });
        return { job: job.job, runKey, outcome: { kind: 'failed', cause: 'DISPATCH_FAILED' } };
      })
      .finally(() => {
        running.delete(job.job);
        batch?.complete();
      });
  };

  const tick = async (at: Date = options.clock.now()): Promise<readonly TickResult[]> => {
    if (stopped) return [];
    const instant = at.toISOString().replace(/\.\d{3}Z$/, 'Z');
    const dispatched: Promise<TickResult>[] = [];

    for (const job of options.jobs) {
      const schedule = parsed.get(job.job);
      if (schedule === undefined || !matchesCron(schedule, at)) continue;

      const runKey = job.runKeyFor(instant);
      if (runKey === null) {
        options.logger.warn('worker.job.run_key_failed', { job: job.job });
        continue;
      }
      if (lastRunKey.get(job.job) === runKey) continue;
      if (running.has(job.job)) {
        options.logger.warn('worker.job.already_running', { job: job.job, runKey });
        continue;
      }

      dispatched.push(dispatch(job, instant, runKey));
    }

    return Promise.all(dispatched);
  };

  const scheduleNext = (): void => {
    if (stopped) return;
    const delay = Math.min(millisToNextMinute(options.clock.now()), MAX_TIMER_DELAY_MS);
    timer = setTimeout(() => {
      void runTick().finally(() => {
        scheduleNext();
      });
    }, delay);
    // A scheduled obligation keeps the process alive through the probe listener, not through a timer.
    timer.unref?.();
  };

  /** Runs one tick and keeps it for `stop` to wait on. */
  const runTick = (): Promise<readonly TickResult[]> => {
    const promise = tick();
    currentTick = promise;
    void promise.finally(() => {
      if (currentTick === promise) currentTick = null;
    });
    return promise;
  };

  return {
    start() {
      if (stopped) return;
      // A process that boots at 06:00:00.400 is inside the due minute; it must not wait a day.
      void runTick().finally(() => {
        scheduleNext();
      });
    },

    async stop() {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
      if (currentTick !== null) await Promise.allSettled([currentTick]);
    },

    tick,
  };
}
