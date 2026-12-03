/**
 * The assisted-intake port bundle (`C-058`, `C-059`, `C-095`, `C-094`).
 *
 * Composition lives in `apps/web`; `@odp/domain` owns the rules and `@odp/db` owns the rows. This
 * module only assembles the ports intake reads and writes, over the same platform cache, audit,
 * analytics and member repositories every other screen uses. Nothing here opens a second connection
 * or reads an environment variable.
 */
import {
  createAnalyticsEventRepository,
  createAttachmentRepository,
  createAuditEventRepository,
  createConsentRepository,
  createMemberRepository,
  createSubmissionDraftRepository,
  createSubmissionIdempotencyRepository,
  createSubmissionRepository,
  createSubmissionSearchRepository,
  type DatabaseHandle,
  type Executor,
} from '@odp/db';
import {
  analyticsUserIdFor,
  type AuditAppendPort,
  type ClockPort,
  type ConsentPort,
  type IdentifierPort,
  type MemberPort,
  type SubmissionDraftPort,
  type SubmissionLegalHoldPort,
  type SubmissionPort,
  type SubmissionPorts,
  type SubmissionSearchPort,
} from '@odp/domain';
import type { Platform } from '@odp/platform';
import { createAttachmentPorts } from '../media/ports';
import { createDurableAnalyticsSink, createTelemetryDispatcher, type TelemetryDispatcher } from '../telemetry';

/** The effects `recordAssistedIntake` and the intake routes need. */
export interface IntakePorts {
  readonly members: MemberPort;
  readonly consents: ConsentPort;
  readonly drafts: SubmissionDraftPort;
  readonly submissions: SubmissionPort;
  readonly search: SubmissionSearchPort;
  readonly legalHolds: SubmissionLegalHoldPort;
  readonly attachments: NonNullable<SubmissionPorts['attachments']>;
  readonly attachmentRepository: ReturnType<typeof createAttachmentRepository>;
  readonly audit: AuditAppendPort;
  readonly idempotency: ReturnType<typeof createSubmissionIdempotencyRepository>;
  readonly clock: ClockPort;
  readonly identifiers: IdentifierPort;
  readonly cache: Platform['cache'];
  readonly cacheInvalidation: Platform['cacheInvalidation'];
  readonly telemetry: TelemetryDispatcher;
  readonly platform: Platform;
}

/** The `C-001` transport context every event is filed under. */
const APP_VERSION = '2026.11.0';

/** Builds the intake port bundle for one request. */
export function buildIntakePorts(
  executor: Executor,
  platform: Platform,
  opts: { readonly actorId: string; readonly locale: 'en-NG' | 'yo-NG'; readonly correlationId?: string },
): IntakePorts {
  const submissions = createSubmissionRepository(executor);
  const attachments = createAttachmentPorts(executor, platform);
  const attachmentRepository = createAttachmentRepository(executor);
  const telemetry = createTelemetryDispatcher({
    context: {
      sessionId: platform.ids.next('ses'),
      userId: analyticsUserIdFor(opts.actorId),
      anonymousId: null,
      locale: opts.locale,
      ...(opts.correlationId === undefined ? {} : { correlationId: opts.correlationId }),
    },
    sink: createDurableAnalyticsSink(createAnalyticsEventRepository(executor)),
    clock: platform.clock,
    identifiers: platform.ids,
    appVersion: APP_VERSION,
    reporter: { report() { /* a telemetry failure never fails the write (`C-089`) */ } },
  });
  return {
    members: createMemberRepository(executor),
    consents: createConsentRepository(executor),
    drafts: createSubmissionDraftRepository(executor),
    submissions,
    search: createSubmissionSearchRepository(executor),
    legalHolds: submissions,
    attachments: {
      async listForDraft(draftId) {
        return attachments.attachments.listForDraft(draftId);
      },
      async adoptForSubmission(input) {
        const adopted = await attachmentRepository.adoptForSubmission(input.draftId, input.submissionId);
        return adopted.map((row) => row.id);
      },
    },
    attachmentRepository,
    audit: createAuditEventRepository(executor),
    idempotency: createSubmissionIdempotencyRepository(executor),
    clock: platform.clock,
    identifiers: platform.ids,
    cache: platform.cache,
    cacheInvalidation: platform.cacheInvalidation,
    telemetry,
    platform,
  };
}

/** The database handle a caller passes to compose intake ports. */
export type IntakeDatabase = DatabaseHandle;
