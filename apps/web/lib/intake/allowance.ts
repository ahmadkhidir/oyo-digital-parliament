/**
 * The assisted-intake daily allowance (`FEAT-004`, `C-058`, `NFR-027`).
 *
 * Beyond forty submissions for one ward in one day the draft is held for review rather than
 * published. The allowance is fixed by the specification and is not operator-configurable. The
 * counter key carries a digest of the ward id, never a name or number, and rolls over on a civil-day
 * boundary; a counter that cannot answer refuses the write as degraded rather than silently admitting.
 */
import { createHash } from 'node:crypto';
import type { ClockPort } from '@odp/domain';
import type { Platform } from '@odp/platform';
import { ASSISTED_DAILY_ALLOWANCE } from './types';

/** One civil day. */
const DAY_SECONDS = 24 * 60 * 60;

/** Twice the window, so a counter created inside its day outlives that day without a stale read. */
const COUNTER_TTL_SECONDS = DAY_SECONDS * 2;

/** The cache namespace; no ward identifier reaches the cache in the clear. */
const NAMESPACE = 'odp:assisted-submission';

/** The cache + clock the limiter needs. */
export interface AllowanceRuntime {
  readonly cache: Platform['cache'];
  readonly clock: ClockPort;
}

/** One allowance answer. */
export interface AllowanceOutcome {
  /** Whether this submission is within the day's forty. */
  readonly allowed: boolean;
  /** The count after this consult, for a held reason. */
  readonly count: number;
}

/**
 * Consumes one assisted submission for a ward and answers whether it is within the daily forty.
 *
 * @param runtime - The platform cache and clock.
 * @param wardId - The ward the organiser holds; digested before it becomes a key.
 */
export async function consumeAssistedAllowance(
  runtime: AllowanceRuntime,
  wardId: string,
): Promise<AllowanceOutcome> {
  const now = runtime.clock.now().getTime();
  const windowMs = DAY_SECONDS * 1000;
  const windowIndex = Math.floor(now / windowMs);
  const digest = createHash('sha256').update(`ward:${wardId}`).digest('hex').slice(0, 32);
  const count = await runtime.cache.increment(
    `${NAMESPACE}:${digest}:${windowIndex}`,
    COUNTER_TTL_SECONDS,
  );
  return { allowed: count <= ASSISTED_DAILY_ALLOWANCE, count };
}
