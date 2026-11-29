/**
 * Revising a published decision (`C-044`, `FEAT-007`, `EVT-026`).
 *
 * A revision publishes a new version that supersedes the live decision. The earlier version stays
 * readable and marked superseded; nothing is overwritten. A revised commit updates the existing
 * commitment rather than creating a second one, and a revision that is no longer a commit leaves the
 * commitment the register already holds untouched, because removal is a state change and the pledge
 * outlives the answer that created it (`packages/domain/AGENTS.md` Discipline).
 */
import {
  decisionFailure,
  type Commitment,
  type Decision,
  type DecisionCaller,
  type DecisionCase,
  type DecisionFailure,
} from '../entities.ts';
import { daysSinceSubmission, targetDatePolicy, toIsoSeconds } from '../policies.ts';
import type { DecisionPorts } from '../ports.ts';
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

/** The `C-044` request. */
export interface ReviseDecisionInput extends DecisionWriteInput {
  /** The live decision this revision replaces. */
  readonly supersedesDecisionId: string;
  /** The transport's `Idempotency-Key` (`C-001`). */
  readonly idempotencyKey?: string;
}

/** The `C-044` answer. */
export interface RevisedDecision {
  readonly ok: true;
  readonly decision: Decision;
  readonly commitment: Commitment | null;
  readonly supersededDecisionRetained: true;
}

/** The `C-044` result, or the refusal that stopped it. */
export type ReviseDecisionResult = RevisedDecision | DecisionFailure;

function isRevisedDecision(value: unknown): value is RevisedDecision {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    record['ok'] === true &&
    record['supersededDecisionRetained'] === true &&
    typeof (record['decision'] as Record<string, unknown> | undefined)?.['publishedAt'] === 'string'
  );
}

/**
 * Publishes a new version of an existing decision.
 *
 * @param caller - The staff session signing the revision.
 * @param deps - The case, decision, commitment, cache, audit, analytics, idempotency, clock and
 *   identifier ports.
 * @param input - The revised content and the live decision it supersedes.
 */
export async function reviseDecision(
  caller: DecisionCaller,
  deps: DecisionPorts,
  input: ReviseDecisionInput,
): Promise<ReviseDecisionResult> {
  if (caller.role !== 'response_staff') {
    return decisionFailure(
      'FORBIDDEN_ROLE',
      'ROLE_NOT_PERMITTED',
      'Only response staff can revise a decision.',
    );
  }
  if (typeof input.supersedesDecisionId !== 'string' || input.supersedesDecisionId.trim() === '') {
    return decisionFailure(
      'VALIDATION_FAILED',
      'DECISION_REVISION_INVALID',
      'Choose the decision this revision replaces.',
      { supersedesDecisionId: 'REQUIRED' },
    );
  }

  const read = readDecisionFields(input);
  if (read.fields === null) {
    return decisionFailure(
      'VALIDATION_FAILED',
      'DECISION_REVISION_INVALID',
      'Check the highlighted fields before publishing.',
      read.refused,
    );
  }
  const fields = read.fields;

  const fingerprint = fingerprintOf([
    input.supersedesDecisionId,
    fields.type,
    fields.reason,
    fields.authority,
    fields.owner,
    fields.costBand,
    fields.targetDate,
    fields.pillar,
  ]);
  if (input.idempotencyKey !== undefined) {
    const replay = await lookupReplay(deps, input.idempotencyKey, fingerprint, isRevisedDecision);
    if (replay.kind === 'mismatch') return reusedKeyFailure();
    if (replay.kind === 'replay') return replay.result;
  }

  let previous: Decision | null;
  try {
    previous = await deps.decisions.findVersion(input.supersedesDecisionId);
  } catch {
    return storeUnavailable(
      'DECISION_STORE_UNAVAILABLE',
      'That decision could not be read, so nothing was published.',
    );
  }
  if (previous === null) {
    return decisionFailure(
      'NOT_FOUND',
      'DECISION_NOT_FOUND',
      'That decision does not exist for this submission.',
    );
  }

  let found: DecisionCase | null;
  try {
    found = await deps.cases.findCaseById(previous.submissionId);
  } catch {
    return storeUnavailable(
      'DECISION_CASE_UNAVAILABLE',
      'That submission could not be read, so nothing was published.',
    );
  }
  if (found === null) {
    return decisionFailure('NOT_FOUND', 'SUBMISSION_NOT_FOUND', 'That submission does not exist.');
  }

  const now = toIsoSeconds(deps.clock.now());
  let live: Decision | null;
  let existingCommitment: Commitment | null;
  try {
    live = await deps.decisions.findLive(found.submissionId);
    existingCommitment = await deps.commitments.findForSubmission(found.submissionId);
  } catch {
    return storeUnavailable(
      'DECISION_STORE_UNAVAILABLE',
      'The live decision could not be read, so nothing was published.',
    );
  }
  // `C-044`: a supersession that no longer names the tip is stale, never a second live answer.
  if (live === null || live.id !== previous.id) {
    return decisionFailure(
      'CONFLICT_ALREADY_DECIDED',
      'STALE_SUPERSESSION',
      'A newer version already exists. Reload the decision and revise the live one.',
      {},
      live === null ? {} : { existingDecisionId: live.id },
    );
  }

  if (fields.type === 'commit') {
    if (fields.targetDate === null) {
      return decisionFailure(
        'VALIDATION_FAILED',
        'DECISION_REVISION_INVALID',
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
      return decisionFailure(
        'POLICY_VIOLATION',
        'WARD_UNRESOLVED',
        'This submission has no ward yet, so a commitment cannot be entered in the register.',
      );
    }
  }

  const decision: Decision = {
    id: deps.identifiers.next('dec'),
    submissionId: found.submissionId,
    version: live.version + 1,
    type: fields.type,
    reason: fields.reason,
    ...(fields.type === 'refer' && fields.authority !== null
      ? { authority: fields.authority }
      : {}),
    signatoryId: caller.staffId,
    supersedesDecisionId: live.id,
    publishedAt: now,
  };
  const commitment = revisedCommitment({
    decisionId: decision.id,
    found,
    fields,
    existing: existingCommitment,
    newId: deps.identifiers.next('com'),
    now,
  });

  let outcome: Awaited<ReturnType<DecisionPorts['decisions']['revise']>>;
  try {
    outcome = await deps.decisions.revise({ decision, commitment, at: now });
  } catch {
    return storeUnavailable(
      'PRIMARY_WRITE_UNAVAILABLE',
      'The revision could not be written. Nothing was published; try again in a moment.',
    );
  }
  if (outcome.kind === 'stale') {
    return decisionFailure(
      'CONFLICT_ALREADY_DECIDED',
      'STALE_SUPERSESSION',
      'A newer version already exists. Reload the decision and revise the live one.',
    );
  }
  if (outcome.kind === 'live_exists') {
    return decisionFailure(
      'CONFLICT_ALREADY_DECIDED',
      'LIVE_DECISION_EXISTS',
      'A decision already answers this submission. Open it to publish a revision.',
      {},
      {
        existingDecisionId: outcome.decision.id,
        recoveryPath: `/admin/queue/${found.reference}/decide`,
      },
    );
  }

  const refusedAudit = await appendDecisionAudit(deps, {
    actorId: caller.staffId,
    actorRole: 'response_staff',
    action: 'decision.revised',
    entityType: 'Decision',
    entityId: outcome.decision.id,
    reason: `REVISION_V${outcome.decision.version}`,
    occurredAt: now,
    ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
  });
  if (refusedAudit !== null) return refusedAudit;

  for (const scope of [
    { family: 'public_page' as const, scopeId: found.reference },
    { family: 'commitment_register' as const },
    { family: 'public_ledger' as const },
    { family: 'search_results' as const },
  ]) {
    try {
      await deps.cache.invalidate(scope);
    } catch {
      // A stale page for one more minute is better than a failed revision (`C-075`).
    }
  }

  await emitDecisionAnalytics(deps, {
    name: 'decision_published',
    properties: {
      decision_type: outcome.decision.type,
      days_since_submission: daysSinceSubmission(found.submittedAt, now),
      version: outcome.decision.version,
    },
    subject: { kind: 'staff', staffId: caller.staffId },
  });

  const answer: RevisedDecision = {
    ok: true,
    decision: outcome.decision,
    commitment: outcome.commitment,
    supersededDecisionRetained: true,
  };
  if (input.idempotencyKey !== undefined) {
    await recordAnswer(deps, input.idempotencyKey, fingerprint, answer, now);
  }
  return answer;
}

/**
 * The commitment after a revision.
 *
 * A revised commit keeps the existing row, its identifier and its status history, and updates only the
 * content the revision states. A commit with no existing row creates one, because `FEAT-007` makes the
 * register entry the point of a commit. A revision that is not a commit returns `null` and leaves any
 * existing commitment untouched.
 */
function revisedCommitment(input: {
  readonly decisionId: string;
  readonly found: DecisionCase;
  readonly fields: NonNullable<ReturnType<typeof readDecisionFields>['fields']>;
  readonly existing: Commitment | null;
  readonly newId: string;
  readonly now: string;
}): Commitment | null {
  if (input.fields.type !== 'commit') return null;
  const { owner, costBand, targetDate, pillar } = input.fields;
  if (
    owner === null ||
    costBand === null ||
    targetDate === null ||
    pillar === null ||
    input.found.wardId === undefined
  ) {
    return null;
  }
  if (input.existing !== null) {
    return {
      ...input.existing,
      decisionId: input.decisionId,
      owner,
      costBand,
      targetDate,
      pillar,
      updatedAt: input.now,
    };
  }
  return {
    id: input.newId,
    decisionId: input.decisionId,
    submissionId: input.found.submissionId,
    wardId: input.found.wardId,
    owner,
    costBand,
    targetDate,
    status: 'committed',
    withdrawnByAuthor: false,
    pillar,
    updatedAt: input.now,
  };
}
