/**
 * Africa/Lagos calendar conversion for the job schedules (`services/worker/AGENTS.md` Discipline:
 * "Calendar in Lagos, timestamps in UTC").
 *
 * A job's run key names a Lagos day or a Lagos minute, and the instant it runs at is stored in UTC.
 * The two must agree, so the key is derived from the instant here rather than trusted from the
 * caller: a run key whose date is not the Lagos date of the run would be a key for a different day.
 *
 * Lagos is UTC+01:00 all year with no daylight saving, which is the same offset
 * `packages/platform`'s calendar helpers carry. This module exists because those helpers are not
 * exported from the platform package's root — its barrel exports the composition root only — and the
 * worker runtime's `src/runtime/clock.ts`, which the area manual names for exactly this, is outside
 * this task's ownership. It is reported rather than worked around twice: when `src/runtime/clock.ts`
 * lands, this file is replaced by its helpers and nothing else changes.
 */

/** Lagos is one hour ahead of UTC, with no seasonal change. */
export const LAGOS_OFFSET_MINUTES = 60;

const OFFSET_MS = LAGOS_OFFSET_MINUTES * 60 * 1000;

/** The UTC parts of an instant, read after shifting it into Lagos. */
function lagosParts(instant: string): Date | null {
  const parsed = Date.parse(instant);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed + OFFSET_MS);
}

/** Two digits, zero-padded. */
function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * The Lagos calendar date of a `C-001` instant.
 *
 * @param instant - The run instant, for example `2026-11-18T23:30:00Z`.
 * @returns `YYYY-MM-DD` in Lagos, which is the next day for any instant from 23:00Z, or `null` when
 *   the value is not an instant.
 */
export function lagosDateKeyOf(instant: string): string | null {
  const parts = lagosParts(instant);
  if (parts === null) return null;
  return `${String(parts.getUTCFullYear())}-${pad(parts.getUTCMonth() + 1)}-${pad(parts.getUTCDate())}`;
}

/**
 * The Lagos calendar minute of a `C-001` instant.
 *
 * @param instant - The run instant.
 * @returns `YYYY-MM-DDTHH:MM` in Lagos, or `null` when the value is not an instant.
 */
export function lagosMinuteKeyOf(instant: string): string | null {
  const parts = lagosParts(instant);
  if (parts === null) return null;
  const date = `${String(parts.getUTCFullYear())}-${pad(parts.getUTCMonth() + 1)}-${pad(parts.getUTCDate())}`;
  return `${date}T${pad(parts.getUTCHours())}:${pad(parts.getUTCMinutes())}`;
}
