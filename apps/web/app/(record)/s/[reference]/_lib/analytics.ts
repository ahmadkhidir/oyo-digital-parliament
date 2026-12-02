/**
 * The discussion's product events (`C-089`, `EVT-020`, `EVT-021`, `EVT-025`, `EVT-043`).
 *
 * The discourse, legal and moderation use cases hand over the event name, its taxonomy-checked
 * properties and the subject it belongs to. This module supplies what only the deployable knows —
 * the clock, the event and session identifiers, the release and the locale — validates the envelope
 * through `@odp/domain`'s dispatcher and stores it through the durable sink.
 *
 * The event carries a pseudonymous `user_id`; the member's session token, name, telephone number
 * and ward never reach it. A refusal or an unreachable store is reported and buffered, never thrown
 * into the write that produced it (`C-089`).
 */
import { createAnalyticsEventRepository } from '@odp/db';
import {
  analyticsUserIdFor,
  type DiscourseAnalyticsEvent,
  type DiscoursePorts,
  type LegalAnalyticsEvent,
  type LegalPorts,
  type ModerationAnalyticsEvent,
  type ModerationPorts,
} from '@odp/domain';
import type { Platform } from '@odp/platform';
import type { LaunchLocale } from '../../../../../messages';
import {
  createDurableAnalyticsSink,
  createTelemetryDispatcher,
  type TelemetryDispatcher,
} from '../../../../../lib/telemetry';

/**
 * The release string `C-089` carries on every event.
 *
 * The deployable has no build-time version stamp yet; this mirrors the value the identity,
 * submission and moderation bundles pin for the same release train, so all events from one
 * deployment agree.
 */
const APP_VERSION = '2026.11.0';

/** What one emitter needs from the deployable. */
export interface DiscourseAnalyticsOptions {
  readonly platform: Platform;
  /** The executor the durable analytics store writes through. */
  readonly executor: Parameters<typeof createAnalyticsEventRepository>[0];
  readonly locale: LaunchLocale;
  readonly memberId: string;
  readonly correlationId?: string;
}

/** The dispatcher one request writes through, attributed to the member's pseudonymous id. */
function createDispatcher(options: DiscourseAnalyticsOptions): TelemetryDispatcher {
  return createTelemetryDispatcher({
    context: {
      // The member cookie's token is a credential and never leaves the transport; the event gets
      // an event-scoped identifier, and funnels join on the stable pseudonymous `user_id`.
      sessionId: options.platform.ids.next('ses'),
      userId: analyticsUserIdFor(options.memberId),
      anonymousId: null,
      locale: options.locale,
      ...(options.correlationId === undefined ? {} : { correlationId: options.correlationId }),
    },
    sink: createDurableAnalyticsSink(createAnalyticsEventRepository(options.executor)),
    clock: options.platform.clock,
    identifiers: options.platform.ids,
    appVersion: APP_VERSION,
  });
}

/** The discourse emitter (`EVT-020`, `EVT-021`, `EVT-043`). */
export function createDiscourseAnalytics(
  options: DiscourseAnalyticsOptions,
): DiscoursePorts['analytics'] {
  const dispatcher = createDispatcher(options);
  return {
    async emit(event: DiscourseAnalyticsEvent): Promise<void> {
      switch (event.name) {
        case 'comment_posted':
          await dispatcher.emit('comment_posted', event.properties);
          return;
        case 'comment_held_for_legal':
          await dispatcher.emit('comment_held_for_legal', event.properties);
          return;
        case 'legal_review_requested':
          await dispatcher.emit('legal_review_requested', event.properties);
          return;
        default: {
          const unreachable: never = event;
          void unreachable;
        }
      }
    },
  };
}

/** The legal emitter (`EVT-043`, and the decisions this screen never takes). */
export function createLegalAnalytics(
  options: DiscourseAnalyticsOptions,
): LegalPorts['analytics'] {
  const dispatcher = createDispatcher(options);
  return {
    async emit(event: LegalAnalyticsEvent): Promise<void> {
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
        default: {
          const unreachable: never = event;
          void unreachable;
        }
      }
    },
  };
}

/** The moderation emitter (`EVT-025`, and the actions this screen never takes). */
export function createModerationAnalytics(
  options: DiscourseAnalyticsOptions,
): ModerationPorts['analytics'] {
  const dispatcher = createDispatcher(options);
  return {
    async emit(event: ModerationAnalyticsEvent): Promise<void> {
      switch (event.name) {
        case 'comment_removed':
          await dispatcher.emit('comment_removed', event.properties);
          return;
        case 'comment_restored':
          await dispatcher.emit('comment_restored', event.properties);
          return;
        case 'removal_invalidated':
          await dispatcher.emit('removal_invalidated', event.properties);
          return;
        case 'appeal_submitted':
          await dispatcher.emit('appeal_submitted', event.properties);
          return;
        default: {
          const unreachable: never = event;
          void unreachable;
        }
      }
    },
  };
}
