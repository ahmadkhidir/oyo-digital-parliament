/**
 * The minute runner and its Lagos calendar (`C-083`, `C-086`; `services/worker/AGENTS.md` Structure:
 * "Calendar expressions are written in Africa/Lagos, never in the host's local zone").
 *
 * The scheduler is driven through `tick(instant)` rather than a real timer, so the assertions are
 * about when a job runs, not about waiting for a clock. Every instant is UTC; the Lagos reading is the
 * runner's own arithmetic.
 */
import { describe, expect, it } from 'vitest';

import { createJsonLogger, type LogLevel } from './log.ts';
import {
  createScheduler,
  lagosPartsOf,
  matchesCron,
  parseCronExpression,
  type ScheduledJob,
  type ScheduledOutcome,
} from './schedule.ts';

/** A logger that keeps the lines a run emitted. */
function recordingLogger(): {
  readonly logger: ReturnType<typeof createJsonLogger>;
  readonly lines: { readonly event: string; readonly level: LogLevel; readonly raw: string }[];
} {
  const lines: { event: string; level: LogLevel; raw: string }[] = [];
  const logger = createJsonLogger({
    sink: {
      write(line, level) {
        const parsed = JSON.parse(line) as { event?: string };
        lines.push({ event: parsed.event ?? '', level, raw: line });
      },
    },
    clock: { now: () => new Date('2026-11-19T05:00:00Z') },
  });
  return { logger, lines };
}

/** The overdue check's contract schedule, expressed as the entry a runner would dispatch. */
function entry(
  overrides: Partial<ScheduledJob> & { readonly execute: ScheduledJob['execute'] },
): ScheduledJob {
  return {
    job: 'overdue-check',
    contract: 'C-083',
    schedule: { cron: '0 6 * * *', timeZone: 'Africa/Lagos' },
    runKeyFor: (at) => `overdue-check:${at.slice(0, 10)}`,
    ...overrides,
  };
}

describe('the Lagos calendar', () => {
  it('reads an instant an hour ahead of UTC', () => {
    const parts = lagosPartsOf(new Date('2026-11-18T23:30:00Z'));
    expect(parts).toEqual({ year: 2026, month: 11, day: 19, hour: 0, minute: 30 });
  });
});

describe('cron expressions', () => {
  it('accepts the two shapes the worker contracts state', () => {
    expect(parseCronExpression('0 6 * * *')).toEqual({ minutes: [0], hours: [6] });
    expect(parseCronExpression('*/10 * * * *')).toEqual({
      minutes: [0, 10, 20, 30, 40, 50],
      hours: Array.from({ length: 24 }, (_, hour) => hour),
    });
  });

  it('refuses a field the runner could not honour', () => {
    expect(() => parseCronExpression('0 6 * *')).toThrow(/five cron fields/);
    expect(() => parseCronExpression('0 0 1 * *')).toThrow(/day-of-month/);
    expect(() => parseCronExpression('*/0 * * * *')).toThrow(/step/);
    expect(() => parseCronExpression('70 6 * * *')).toThrow(/minute/);
  });

  it('matches in Lagos, not in UTC', () => {
    const daily = parseCronExpression('0 6 * * *');
    expect(matchesCron(daily, new Date('2026-11-19T05:00:00Z'))).toBe(true);
    expect(matchesCron(daily, new Date('2026-11-19T06:00:00Z'))).toBe(false);

    const tenMinute = parseCronExpression('*/10 * * * *');
    expect(matchesCron(tenMinute, new Date('2026-11-19T10:10:00Z'))).toBe(true);
    expect(matchesCron(tenMinute, new Date('2026-11-19T10:11:00Z'))).toBe(false);
  });
});

describe('a scheduler tick', () => {
  it('runs a due job once for its run key and never twice in the same minute', async () => {
    const calls: string[] = [];
    const { logger } = recordingLogger();
    const scheduler = createScheduler({
      jobs: [
        entry({
          execute: async ({ runKey }) => {
            calls.push(runKey);
            return { kind: 'completed', counts: { overdueFound: 0 } };
          },
        }),
      ],
      clock: { now: () => new Date('2026-11-19T05:00:00Z') },
      logger,
      newCorrelationId: () => 'req_01J9ZB3E5F7G9H1J3K5L7M9NPQ',
    });

    const first = await scheduler.tick(new Date('2026-11-19T05:00:00Z'));
    expect(first).toHaveLength(1);
    expect(first[0]?.job).toBe('overdue-check');
    expect(calls).toEqual(['overdue-check:2026-11-19']);

    const second = await scheduler.tick(new Date('2026-11-19T05:00:30Z'));
    expect(second).toHaveLength(0);
    expect(calls).toHaveLength(1);
  });

  it('does nothing in a minute the schedule does not name', async () => {
    const calls: string[] = [];
    const { logger } = recordingLogger();
    const scheduler = createScheduler({
      jobs: [
        entry({
          execute: async ({ runKey }) => {
            calls.push(runKey);
            return { kind: 'completed', counts: {} };
          },
        }),
      ],
      clock: { now: () => new Date('2026-11-19T06:00:00Z') },
      logger,
      newCorrelationId: () => 'req_01J9ZB3E5F7G9H1J3K5L7M9NPQ',
    });

    await scheduler.tick(new Date('2026-11-19T06:00:00Z'));
    expect(calls).toEqual([]);
  });

  it('turns a thrown body into a failure and keeps scheduling', async () => {
    let attempts = 0;
    const { logger, lines } = recordingLogger();
    const scheduler = createScheduler({
      jobs: [
        entry({
          execute: async () => {
            attempts += 1;
            throw new Error('a wiring defect');
          },
        }),
      ],
      clock: { now: () => new Date('2026-11-19T05:00:00Z') },
      logger,
      newCorrelationId: () => 'req_01J9ZB3E5F7G9H1J3K5L7M9NPQ',
    });

    const [result] = await scheduler.tick(new Date('2026-11-19T05:00:00Z'));
    expect(result?.outcome).toEqual({ kind: 'failed', cause: 'JOB_BODY_THREW' });
    expect(attempts).toBe(1);
    expect(lines.some((line) => line.event === 'worker.job.failed')).toBe(true);
  });

  it('registers a batch with shutdown and completes it when the run ends', async () => {
    const events: string[] = [];
    const { logger } = recordingLogger();
    const scheduler = createScheduler({
      jobs: [
        entry({
          execute: async (): Promise<ScheduledOutcome> => {
            events.push('ran');
            return { kind: 'skipped', reason: 'LOCK_HELD' };
          },
        }),
      ],
      clock: { now: () => new Date('2026-11-19T05:00:00Z') },
      logger,
      beginBatch: (runKey) => {
        events.push(`begin:${runKey}`);
        return { complete: () => events.push('complete') };
      },
      newCorrelationId: () => 'req_01J9ZB3E5F7G9H1J3K5L7M9NPQ',
    });

    const [result] = await scheduler.tick(new Date('2026-11-19T05:00:00Z'));
    expect(result?.outcome).toEqual({ kind: 'skipped', reason: 'LOCK_HELD' });
    expect(events).toEqual(['begin:overdue-check:2026-11-19', 'ran', 'complete']);
  });

  it('refuses to start a batch while the worker is draining and reports the skip', async () => {
    const { logger } = recordingLogger();
    const scheduler = createScheduler({
      jobs: [
        entry({
          execute: async () => {
            throw new Error('a draining worker must not reach a job body');
          },
        }),
      ],
      clock: { now: () => new Date('2026-11-19T05:00:00Z') },
      logger,
      beginBatch: () => {
        throw new Error('WORKER_DRAINING');
      },
      newCorrelationId: () => 'req_01J9ZB3E5F7G9H1J3K5L7M9NPQ',
    });

    const [result] = await scheduler.tick(new Date('2026-11-19T05:00:00Z'));
    expect(result?.outcome).toEqual({ kind: 'skipped', reason: 'WORKER_DRAINING' });
  });

  it('logs counts rather than record values when a run completes', async () => {
    const { logger, lines } = recordingLogger();
    const scheduler = createScheduler({
      jobs: [
        entry({
          execute: async () => ({
            kind: 'completed',
            counts: { overdueFound: 7, newlyOverdue: 2 },
          }),
        }),
      ],
      clock: { now: () => new Date('2026-11-19T05:00:00Z') },
      logger,
      newCorrelationId: () => 'req_01J9ZB3E5F7G9H1J3K5L7M9NPQ',
    });

    await scheduler.tick(new Date('2026-11-19T05:00:00Z'));
    const completed = lines.find((line) => line.event === 'worker.job.completed');
    expect(completed?.raw).toContain('"overdueFound":7');
    expect(completed?.raw).not.toMatch(/sub_|ODP-|\+234/);
  });

  it('stops dispatching after stop()', async () => {
    const calls: string[] = [];
    const { logger } = recordingLogger();
    const scheduler = createScheduler({
      jobs: [
        entry({
          execute: async ({ runKey }) => {
            calls.push(runKey);
            return { kind: 'completed', counts: {} };
          },
        }),
      ],
      clock: { now: () => new Date('2026-11-19T05:00:00Z') },
      logger,
      newCorrelationId: () => 'req_01J9ZB3E5F7G9H1J3K5L7M9NPQ',
    });

    await scheduler.stop();
    scheduler.start();
    await scheduler.tick(new Date('2026-11-19T05:00:00Z'));
    expect(calls).toEqual([]);
  });
});
