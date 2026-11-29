/**
 * Publishing a decision (`C-043`, `FEAT-007`, `EVT-026`).
 *
 * Writes the Decision and, for a commit, the Commitment in one unit of work, marks the submission
 * decided and consumes the caller's reservation. A published decision is immutable in content: a later
 * change is a revision under `C-044`, never an edit. The write invalidates the submission, register and
 * ledger cache and queues the author's notice; the decision stands even if the notice fails.
 */
import {
  decisionFailure,
  type Commitment,
  type Decision,
  type DecisionCaller,
  type DecisionCase,
  type DecisionFailure,
  type DecisionType,
} from '../entities.ts';
import { daysSinceSubmission, targetDatePolicy, toIsoSeconds } from '../policies.ts';
import type { DecisionPorts } from '../ports.ts';
import {
  DEFAULT_NOTIFICATION_RETRY_POLICY,
  firstAttemptAt,
  type OutboundNotification,
} from '../../notifications/index.ts';
import {
  appendDecisionAudit,
  emitDecisionAnalytics,
  fingerprintOf,
  lookupReplay,
  recordAnswer,
  reusedKeyFailure,
  storeUnavailable,
} from '../support.ts';
import { readDecisionFields, type DecisionWriteInput } from './decision-fields.ts';

/** The `C-043` request, as the composer submits it. */
export interface PublishDecisionInput extends DecisionWriteInput {
  readonly reference: string;
  /** The caller's saved draft, when the composer sent one. */
  readonly decisionDraftId?: string | null;
  /** The transport's `Idempotency-Key` (`C-001`). */
  readonly idempotencyKey?: string;
}

/** The notice state `C-043` reports beside the decision. */
export interface DecisionNoticeState {
  readonly queued: boolean;
  readonly channel: 'sms';
  readonly deliveryState: 'queued' | 'sent' | 'failed';
}

/** The `C-043` answer. */
export interface PublishedDecision {
  readonly ok: true;
  readonly decision: Decision;
  readonly commitment: Commitment | null;
  readonly notice: DecisionNoticeState;
}

/** The `C-043` result, or the refusal that stopped it. */
export type PublishDecisionResult = PublishedDecision | DecisionFailure;

function isPublishedDecision(value: unknown): value is PublishedDecision {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  const decision = record['decision'];
  return (
    record['ok'] === true &&
    typeof decision === 'object' &&
    decision !== null &&
    typeof (decision as Record<string, unknown>)['publishedAt'] === 'string'
  );
}

/**
 * Publishes one decision for one submission.
 *
 * @param caller - The staff session signing the decision.
 * @param deps - The case, draft, decision, commitment, queue, notice, cache, audit, analytics,
 *   idempotency, clock and identifier ports.
 * @param input - The decision's fields, as the composer submitted them.
 */
export async function publishDecision(
  caller: DecisionCaller,
  deps: DecisionPorts,
  input: PublishDecisionInput,
): Promise<PublishDecisionResult> {
  if (caller.role !== 'response_staff') {
    return decisionFailure(
      'FORBIDDEN_ROLE',
      'ROLE_NOT_PERMITTED',
      'Only response staff can publish a decision.',
    );
  }
  if (typeof input.reference !== 'string' || input.reference.trim() === '') {
    return decisionFailure(
      'VALIDATION_FAILED',
      'DECISION_PUBLICATION_INVALID',
      'Choose a submission first.',
      { reference: 'REQUIRED' },
    );
  }

  const read = readDecisionFields(input);
  if (read.fields === null) {
    return decisionFailure(
      'VALIDATION_FAILED',
      'DECISION_PUBLICATION_INVALID',
      'Check the highlighted fields before publishing.',
      read.refused,
    );
  }
  const fields = read.fields;

  const fingerprint = fingerprintOf([
    input.reference,
    fields.type,
    fields.reason,
    fields.authority,
    fields.owner,
    fields.costBand,
    fields.targetDate,
    fields.pillar,
  ]);
  if (input.idempotencyKey !== undefined) {
    const replay = await lookupReplay(deps, input.idempotencyKey, fingerprint, isPublishedDecision);
    if (replay.kind === 'mismatch') return reusedKeyFailure();
    if (replay.kind === 'replay') return replay.result;
  }

  let found: Awaited<ReturnType<DecisionPorts['cases']['findByReference']>>;
  try {
    found = await deps.cases.findByReference(input.reference);
  } catch {
    return storeUnavailable(
      'DECISION_CASE_UNAVAILABLE',
      'That submission could not be read, so nothing was published.',
    );
  }
  if (found === null) {
    return decisionFailure('NOT_FOUND', 'SUBMISSION_NOT_FOUND', 'That submission does not exist.');
  }
  if (found.status === 'withheld') {
    return decisionFailure(
      'LEGAL_HOLD',
      'SUBMISSION_WITHHELD',
      'This submission is under legal review; it cannot be answered until the review is decided.',
    );
  }
  if (found.status === 'withdrawn') {
    return decisionFailure(
      'POLICY_VIOLATION',
      'SUBMISSION_WITHDRAWN',
      'The author withdrew this submission, so there is nothing to answer.',
    );
  }
  if (found.status === 'out_of_area') {
    return decisionFailure(
      'POLICY_VIOLATION',
      'SUBMISSION_OUT_OF_AREA',
      'This submission is outside Oyo State, so no decision is promised for it.',
    );
  }
  if (found.liveDecisionId !== undefined) {
    return decisionFailure(
      'CONFLICT_ALREADY_DECIDED',
      'LIVE_DECISION_EXISTS',
      'A decision already answers this submission. Open it to publish a revision.',
      {},
      {
        existingDecisionId: found.liveDecisionId,
        recoveryPath: `/admin/queue/${found.reference}/decide`,
      },
    );
  }

  const now = toIsoSeconds(deps.clock.now());

  // A colleague's live reservation blocks a competing answer; the caller's own is consumed.
  let holder: Awaited<ReturnType<DecisionPorts['drafts']['findLiveForSubmission']>>;
  try {
    holder = await deps.drafts.findLiveForSubmission({
      submissionId: found.submissionId,
      at: now,
    });
  } catch {
    return storeUnavailable(
      'DECISION_DRAFT_STORE_UNAVAILABLE',
      'The reservation could not be checked, so nothing was published.',
    );
  }
  if (holder !== null && holder.staffId !== caller.staffId) {
    return decisionFailure(
      'CONFLICT_RESERVED',
      'CASE_RESERVED',
      'A colleague is already working on this submission; the case is released when their draft expires.',
      { submissionId: 'ALREADY_SET' },
      {
        holderStaffId: holder.staffId,
        holderDisplayName: holder.staffDisplayName,
        reservedUntil: holder.reservedUntil,
      },
    );
  }

  if (fields.type === 'commit') {
    if (fields.targetDate === null) {
      return decisionFailure(
        'VALIDATION_FAILED',
        'DECISION_PUBLICATION_INVALID',
        'A commitment needs a target date.',
        { targetDate: 'REQUIRED' },
      );
    }
    const policy = targetDatePolicy({
      targetDate: fields.targetDate,
      submittedAt: found.submittedAt,
      at: now,
    });
    if (!policy.ok) {
      return decisionFailure(
        'POLICY_VIOLATION',
        policy.cause,
        policy.cause === 'TARGET_DATE_IN_PAST'
          ? 'A commitment cannot be dated before today.'
          : 'A target date inside the submission\u2019s quarter needs the campaign director.',
        {},
        policy.meta,
      );
    }
    if (found.wardId === undefined) {
      // `schema.md` makes `Commitment.wardId` required, and the register counts by ward.
      return decisionFailure(
        'POLICY_VIOLATION',
        'WARD_UNRESOLVED',
        'This submission has no ward yet, so a commitment cannot be entered in the register.',
      );
    }
  }

  const decisionId = deps.identifiers.next('dec');
  const decision: Decision = {
    id: decisionId,
    submissionId: found.submissionId,
    version: 1,
    type: fields.type,
    reason: fields.reason,
    ...(fields.type === 'refer' && fields.authority !== null
      ? { authority: fields.authority }
      : {}),
    signatoryId: caller.staffId,
    publishedAt: now,
  };
  const commitment = buildCommitment({
    id: deps.identifiers.next('com'),
    decisionId,
    caseFound: found,
    fields,
    now,
  });

  let outcome: Awaited<ReturnType<DecisionPorts['decisions']['publish']>>;
  try {
    outcome = await deps.decisions.publish({
      decision,
      commitment,
      decidedAt: now,
      ...(holder === null ? {} : { discardDraftId: holder.draftId }),
    });
  } catch {
    return storeUnavailable(
      'PRIMARY_WRITE_UNAVAILABLE',
      'The decision could not be written. Nothing was published; try again in a moment.',
    );
  }
  if (outcome.kind !== 'published') {
    const existing =
      outcome.kind === 'live_exists' ? { existingDecisionId: outcome.decision.id } : {};
    return decisionFailure(
      'CONFLICT_ALREADY_DECIDED',
      'LIVE_DECISION_EXISTS',
      'A decision already answers this submission. Open it to publish a revision.',
      {},
      {
        ...existing,
        recoveryPath: `/admin/queue/${found.reference}/decide`,
      },
    );
  }

  const refusedAudit = await appendDecisionAudit(deps, {
    actorId: caller.staffId,
    actorRole: 'response_staff',
    action: 'decision.published',
    entityType: 'Decision',
    entityId: outcome.decision.id,
    reason: `${outcome.decision.type.toUpperCase()}_V${outcome.decision.version}`,
    occurredAt: now,
    ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
  });
  if (refusedAudit !== null) return refusedAudit;

  await invalidatePublishedCaches(deps, found.reference);
  const notice = await queueAuthorNotice(deps, {
    memberId: found.authorId,
    reference: found.reference,
    decisionType: outcome.decision.type,
    decisionId: outcome.decision.id,
    at: now,
  });

  await emitDecisionAnalytics(deps, {
    name: 'decision_published',
    properties: {
      decision_type: outcome.decision.type,
      days_since_submission: daysSinceSubmission(found.submittedAt, now),
      version: outcome.decision.version,
    },
    subject: { kind: 'staff', staffId: caller.staffId },
  });

  const answer: PublishedDecision = {
    ok: true,
    decision: outcome.decision,
    commitment: outcome.commitment,
    notice,
  };
  if (input.idempotencyKey !== undefined) {
    await recordAnswer(deps, input.idempotencyKey, fingerprint, answer, now);
  }
  return answer;
}

/** Builds the commitment a commit decision creates; `null` for a decline or a refer. */
function buildCommitment(input: {
  readonly id: string;
  readonly decisionId: string;
  readonly caseFound: DecisionCase;
  readonly fields: NonNullable<ReturnType<typeof readDecisionFields>['fields']>;
  readonly now: string;
}): Commitment | null {
  if (input.fields.type !== 'commit') return null;
  const { owner, costBand, targetDate, pillar } = input.fields;
  if (
    owner === null ||
    costBand === null ||
    targetDate === null ||
    pillar === null ||
    input.caseFound.wardId === undefined
  ) {
    return null;
  }
  return {
    id: input.id,
    decisionId: input.decisionId,
    submissionId: input.caseFound.submissionId,
    wardId: input.caseFound.wardId,
    owner,
    costBand,
    targetDate,
    // `screens/16-decision-composer.md`: a commitment always starts Committed.
    status: 'committed',
    withdrawnByAuthor: false,
    pillar,
    updatedAt: input.now,
  };
}

/**
 * Queues the author's decision notice (`C-043`, `C-076`).
 *
 * A notice that cannot be queued never fails the decision: the answer says it was not queued and the
 * published decision stands.
 */
async function queueAuthorNotice(
  deps: DecisionPorts,
  input: {
    readonly memberId: string;
    readonly reference: string;
    readonly decisionType: DecisionType;
    readonly decisionId: string;
    readonly at: string;
  },
): Promise<DecisionNoticeState> {
  const record: OutboundNotification = {
    id: deps.identifiers.next('ntf'),
    channel: 'sms',
    template: 'decision_published',
    recipient: { kind: 'member', id: input.memberId },
    // `C-076` restricts the payload to keys the template declares; never the reason text.
    payload: { reference: input.reference, decisionType: input.decisionType },
    dedupeKey: `decision:${input.decisionId}`,
    state: 'queued',
    attempts: 0,
    nextAttemptAt: firstAttemptAt(input.at, DEFAULT_NOTIFICATION_RETRY_POLICY),
    createdAt: input.at,
  };
  try {
    const stored = await deps.notices.enqueue(record);
    return {
      queued: true,
      channel: 'sms',
      deliveryState: stored.record.state === 'sent' ? 'sent' : 'queued',
    };
  } catch {
    return { queued: false, channel: 'sms', deliveryState: 'failed' };
  }
}

/**
 * Clears the rendered copies a publication makes stale (`C-043`, `C-075`).
 *
 * An unreachable cache is not a reason to fail a decision that has already committed: the pre-warmer
 * clears it on its next pass, so the failure is swallowed here.
 */
async function invalidatePublishedCaches(deps: DecisionPorts, reference: string): Promise<void> {
  const scopes = [
    { family: 'public_page' as const, scopeId: reference },
    { family: 'commitment_register' as const },
    { family: 'public_ledger' as const },
    { family: 'search_results' as const },
  ];
  for (const scope of scopes) {
    try {
      await deps.cache.invalidate(scope);
    } catch {
      // A stale page for one more minute is better than a failed publication (`C-075`).
    }
  }
}

/** Exported for the boundary's status mapping and for tests. */
export const DECISION_PUBLICATION_SCOPE = 'decision';
