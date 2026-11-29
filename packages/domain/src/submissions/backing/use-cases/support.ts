/**
 * The effects every backing use case shares.
 *
 * None of these is a use case. They exist so creation, withdrawal and anomaly adjudication tell the
 * same story: the summary is assembled one way, and an analytics event that the store rejects is
 * dropped rather than undoing a backing the member already gave (`C-089`). The audit append and the
 * idempotency helpers are the submission module's, because a backing write obeys the same `C-090` and
 * `C-001` rules as a publication.
 */
import { toIsoSeconds } from '../../policies.ts';
import type { BackingCounts } from '../entities.ts';
import { anomalyWindow, backingCountState } from '../policies.ts';
import type { BackingAnalyticsEvent, BackingPorts } from '../ports.ts';

/**
 * Emits product events, one at a time, without letting a failure reach the caller.
 *
 * `C-089` makes a lost event the emitter's to buffer, not a reason to withdraw a backing the member
 * just gave, so a rejected emit is dropped here and reported nowhere in the result.
 */
export async function emitBackingAnalytics(
  deps: Pick<BackingPorts, 'analytics'>,
  events: readonly BackingAnalyticsEvent[],
): Promise<void> {
  for (const event of events) {
    try {
      await deps.analytics.emit(event);
    } catch {
      // The event is dropped; the write it describes stands (`C-089`).
    }
  }
}

/**
 * Assembles the `C-017` summary: the active count, its Checked share, the ward spread and the state of
 * the count itself.
 *
 * `countState` is evaluated from the trailing day at the supplied instant, so the concentration rule
 * holds the number without a stored flag (`C-085`, `FEAT-005`).
 */
export async function readBackingCounts(
  deps: Pick<BackingPorts, 'backings'>,
  submissionId: string,
  now: string,
): Promise<BackingCounts> {
  const window = anomalyWindow(now);
  const tally = await deps.backings.tally(submissionId);
  const activity = await deps.backings.readDayActivity({ submissionId, ...window });
  return {
    backingCount: tally.backingCount,
    checkedBackingCount: tally.checkedBackingCount,
    countState: backingCountState(activity),
    wardSpread: tally.wardSpread,
  };
}

/** A `C-001` instant from the injected clock. */
export function nowIso(deps: Pick<BackingPorts, 'clock'>): string {
  return toIsoSeconds(deps.clock.now());
}
