/**
 * The decision module's analytics emitter (`C-089`, `EVT-026`, `EVT-048`).
 *
 * The domain hands over the event name, its taxonomy-checked properties and the staff subject. This
 * adapter supplies what only the deployable knows — the clock, the event and session identifiers, the
 * release and the locale — validates the envelope through `@odp/domain`'s dispatcher, and stores it
 * through the durable sink. A refusal or an unreachable store is reported and buffered, never thrown
 * into the decision that produced it (`C-089`).
 *
 * `C-089` types `user_id` as a `usr_` identifier while the record names a staff member `stf_`. The
 * convention used everywhere the analytics store is written is to keep the opaque body and change the
 * prefix, exactly as `analyticsUserIdFor` does for members: nothing is minted, nothing is stored twice,
 * and a value that is not a staff identifier is passed through so the envelope refuses it instead of
 * inventing an attribution.
 */
import { createAnalyticsEventRepository } from '@odp/db';
import type { DecisionAnalyticsEvent, DecisionAnalyticsPort } from '@odp/domain';
import type { LaunchLocale } from '../../../../../messages';
import { createDurableAnalyticsSink, createTelemetryDispatcher, type TelemetrySink } from '../../../../../lib/telemetry';

/** The analytics identity prefix `C-089` requires. */
const ANALYTICS_USER_PREFIX = 'usr';

/** A staff identifier in the `C-001` form. */
const STAFF_ID_PATTERN = /^stf_([0-9A-Z]{4,26})$/;

/**
 * The release string `C-089` carries on every event.
 *
 * The deployable has no build-time version stamp yet; this mirrors the value the identity bundle pins
 * for the same release train, so all events from one deployment agree.
 */
const APP_VERSION = '2026.11.0';

/**
 * The pseudonymous analytics identity of one staff member.
 *
 * @param staffId - The `stf_` identifier the decision module names as the subject.
 * @returns The same opaque body under `usr_`, or the input unchanged when it is not a staff identifier.
 */
export function analyticsUserIdForStaff(staffId: string): string {
  const match = STAFF_ID_PATTERN.exec(staffId);
  return match === null ? staffId : `${ANALYTICS_USER_PREFIX}_${match[1]}`;
}

/** What the emitter needs from the deployable. */
export interface DecisionAnalyticsOptions {
  readonly locale: LaunchLocale;
  readonly clock: { now(): Date };
  readonly identifiers: { next(prefix: string): string };
  /** Where a validated envelope goes; the durable analytics store by default. */
  readonly sink?: TelemetrySink;
}

/**
 * Creates the decision module's analytics port.
 *
 * @param options - The locale, clock, identifier source and, optionally, the sink.
 */
export function createDecisionAnalytics(
  options: DecisionAnalyticsOptions & { readonly executor: Parameters<typeof createAnalyticsEventRepository>[0] },
): DecisionAnalyticsPort {
  const sink = options.sink ?? createDurableAnalyticsSink(createAnalyticsEventRepository(options.executor));

  return {
    async emit(event: DecisionAnalyticsEvent): Promise<void> {
      const dispatcher = createTelemetryDispatcher({
        context: {
          // `C-089` requires a `session_id`; the staff session token is a credential and never leaves
          // the transport, so the event carries an opaque identifier minted for it.
          sessionId: options.identifiers.next('ses'),
          userId: analyticsUserIdForStaff(event.subject.staffId),
          anonymousId: null,
          locale: options.locale,
        },
        sink,
        clock: options.clock,
        identifiers: options.identifiers,
        appVersion: APP_VERSION,
      });

      if (event.name === 'decision_published') {
        await dispatcher.emit('decision_published', event.properties);
        return;
      }
      await dispatcher.emit('decision_draft_saved', event.properties);
    },
  };
}
