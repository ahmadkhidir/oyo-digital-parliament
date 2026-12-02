/**
 * The legal module's analytics emitter (`C-089`, `EVT-043` to `EVT-045`, `EVT-051` to `EVT-053`).
 *
 * The domain hands over the event name, its taxonomy-checked properties and the subject the event is
 * filed under. This adapter supplies what only the deployable knows — the clock, the event and session
 * identifiers, the release and the locale — validates the envelope through `@odp/domain`'s dispatcher,
 * and stores it through the durable sink. A refusal or an unreachable store is reported and buffered,
 * never thrown into the decision that produced it (`C-089`).
 *
 * `C-089` types `user_id` as a `usr_` identifier while the record names staff `stf_` and members
 * `mbr_`. The convention used everywhere the analytics store is written is to keep the opaque body and
 * change the prefix: nothing is minted, nothing is stored twice, and a value that is neither form is
 * passed through so the envelope refuses it rather than inventing an attribution.
 */
import { createAnalyticsEventRepository } from '@odp/db';
import type { LegalAnalyticsEvent, LegalPorts } from '@odp/domain';
import type { LaunchLocale } from '../../../../../messages';
import {
  createDurableAnalyticsSink,
  createTelemetryDispatcher,
  type TelemetrySink,
} from '../../../../../lib/telemetry';

/** The analytics identity prefix `C-089` requires. */
const ANALYTICS_USER_PREFIX = 'usr';

/** A staff or member identifier in the `C-001` form. */
const SUBJECT_ID_PATTERN = /^(?:stf|mbr)_([0-9A-Z]{4,26})$/;

/** The release string `C-089` carries; one value per release train, as the other bundles pin it. */
const APP_VERSION = '2026.11.0';

/**
 * The pseudonymous analytics identity of one subject.
 *
 * @param identifier - The `stf_` or `mbr_` identifier the legal module names as the subject.
 * @returns The same opaque body under `usr_`, or the input unchanged when it is neither form.
 */
export function analyticsUserIdFor(identifier: string): string {
  const match = SUBJECT_ID_PATTERN.exec(identifier);
  return match === null ? identifier : `${ANALYTICS_USER_PREFIX}_${match[1]}`;
}

/** What the emitter needs from the deployable. */
export interface LegalAnalyticsOptions {
  readonly locale: LaunchLocale;
  readonly clock: { now(): Date };
  readonly identifiers: { next(prefix: string): string };
  /** Where a validated envelope goes; the durable analytics store by default. */
  readonly sink?: TelemetrySink;
}

/**
 * Creates the legal module's analytics port.
 *
 * @param options - The locale, clock, identifier source, database executor and, optionally, the sink.
 */
export function createLegalAnalytics(
  options: LegalAnalyticsOptions & {
    readonly executor: Parameters<typeof createAnalyticsEventRepository>[0];
  },
): LegalPorts['analytics'] {
  const sink =
    options.sink ?? createDurableAnalyticsSink(createAnalyticsEventRepository(options.executor));

  return {
    async emit(event: LegalAnalyticsEvent): Promise<void> {
      const dispatcher = createTelemetryDispatcher({
        context: {
          // `C-089` requires a `session_id`; the staff session token is a credential and never leaves
          // the transport, so the event carries an opaque identifier minted for it.
          sessionId: options.identifiers.next('ses'),
          userId: analyticsUserIdFor(
            event.subject.kind === 'staff' ? event.subject.staffId : event.subject.memberId,
          ),
          anonymousId: null,
          locale: options.locale,
        },
        sink,
        clock: options.clock,
        identifiers: options.identifiers,
        appVersion: APP_VERSION,
      });

      switch (event.name) {
        case 'legal_review_requested':
          await dispatcher.emit('legal_review_requested', event.properties);
          return;
        case 'legal_review_decided':
          await dispatcher.emit('legal_review_decided', event.properties);
          return;
        case 'takedown_published':
          await dispatcher.emit('takedown_published', event.properties);
          return;
        case 'media_withheld':
          await dispatcher.emit('media_withheld', event.properties);
          return;
        case 'media_restored':
          await dispatcher.emit('media_restored', event.properties);
          return;
        case 'media_deleted_under_legal_duty':
          await dispatcher.emit('media_deleted_under_legal_duty', event.properties);
          return;
      }
    },
  };
}
