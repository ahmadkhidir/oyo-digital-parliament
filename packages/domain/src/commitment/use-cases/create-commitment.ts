/**
 * Creating a commitment for a live commit decision (`C-074` `createCommitment`).
 *
 * A commitment is normally written with its decision (`C-043`). This operation exists for the cases
 * where the register entry must be added or re-created against a decision that already stands: the
 * live decision must be a commit, the submission must still have a ward, and at most one commitment
 * exists per submission. A promise is only valid with an owner, a cost band, a target date and a
 * pillar, so a missing one refuses the write by naming the field (`FEAT-007`).
 */
import {
  commitmentFailure,
  type Commitment,
  type CommitmentCaller,
  type CommitmentFailure,
  type CommitmentFieldReason,
} from '../entities.ts';
import {
  readDecisionCostBand,
  readDecisionPillar,
  readRequiredText,
  readTargetDate,
  targetDatePolicy,
  toIsoSeconds,
} from '../../decision/policies.ts';
import { COMMITMENT_OWNER_MAX_LENGTH } from '../policies.ts';
import type { CommitmentPorts } from '../ports.ts';
import {
  appendCommitmentAudit,
  fingerprintOf,
  lookupReplay,
  recordAnswer,
  reusedKeyFailure,
  storeUnavailable,
} from '../support.ts';

/** The `C-074` `createCommitment` request. */
export interface CreateCommitmentInput {
  readonly submissionId: string;
  readonly owner: unknown;
  readonly costBand: unknown;
  readonly targetDate: unknown;
  readonly pillar: unknown;
  /** The transport's `Idempotency-Key` (`C-001`). */
  readonly idempotencyKey?: string;
}

/** The `C-074` `createCommitment` answer. */
export interface CreatedCommitment {
  readonly ok: true;
  readonly commitment: Commitment;
}

/** The result, or the refusal that stopped it. */
export type CreateCommitmentResult = CreatedCommitment | CommitmentFailure;

function isCreatedCommitment(value: unknown): value is CreatedCommitment {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    record['ok'] === true &&
    typeof record['commitment'] === 'object' &&
    record['commitment'] !== null
  );
}

/**
 * Creates one commitment for a live commit decision.
 *
 * @param caller - The staff session creating the register entry.
 * @param deps - The commitment, decision, case, idempotency, cache, audit, clock and identifier ports.
 * @param input - The promise's fixed fields.
 */
export async function createCommitment(
  caller: CommitmentCaller,
  deps: CommitmentPorts,
  input: CreateCommitmentInput,
): Promise<CreateCommitmentResult> {
  if (caller.role !== 'response_staff') {
    return commitmentFailure(
      'FORBIDDEN_ROLE',
      'ROLE_NOT_PERMITTED',
      'Only response staff can enter a commitment in the register.',
    );
  }
  if (typeof input.submissionId !== 'string' || input.submissionId.trim() === '') {
    return commitmentFailure(
      'VALIDATION_FAILED',
      'COMMITMENT_INVALID',
      'Name the submission this commitment answers.',
      { submissionId: 'REQUIRED' },
    );
  }

  const owner = readRequiredText(input.owner, 'owner', COMMITMENT_OWNER_MAX_LENGTH);
  const costBand = readDecisionCostBand(input.costBand, true);
  const targetDate = readTargetDate(input.targetDate, true);
  const pillar = readDecisionPillar(input.pillar, true);
  const fields: Record<string, CommitmentFieldReason> = {};
  if (!owner.ok) fields[owner.field] = owner.reason;
  if (!costBand.ok) fields[costBand.field] = costBand.reason;
  if (!targetDate.ok) fields[targetDate.field] = targetDate.reason;
  if (!pillar.ok) fields[pillar.field] = pillar.reason;
  if (Object.keys(fields).length > 0) {
    return commitmentFailure(
      'VALIDATION_FAILED',
      'COMMITMENT_INVALID',
      'A commitment needs an owner, a cost band, a target date and a pillar.',
      fields,
    );
  }
  if (!owner.ok || !costBand.ok || !targetDate.ok || !pillar.ok) {
    return commitmentFailure(
      'VALIDATION_FAILED',
      'COMMITMENT_INVALID',
      'A commitment needs an owner, a cost band, a target date and a pillar.',
    );
  }
  if (costBand.value === null || targetDate.value === null || pillar.value === null) {
    // Unreachable after the required readings above; it narrows the optionals for the compiler.
    return commitmentFailure(
      'VALIDATION_FAILED',
      'COMMITMENT_INVALID',
      'A commitment needs an owner, a cost band, a target date and a pillar.',
    );
  }

  const fingerprint = fingerprintOf([
    input.submissionId,
    owner.value,
    costBand.value,
    targetDate.value,
    pillar.value,
  ]);
  if (input.idempotencyKey !== undefined) {
    const replay = await lookupReplay(deps, input.idempotencyKey, fingerprint, isCreatedCommitment);
    if (replay.kind === 'mismatch') return reusedKeyFailure();
    if (replay.kind === 'replay') return replay.result;
  }

  let found: Awaited<ReturnType<CommitmentPorts['cases']['findCaseById']>>;
  let live: Awaited<ReturnType<CommitmentPorts['decisions']['findLive']>>;
  let existing: Commitment | null;
  try {
    found = await deps.cases.findCaseById(input.submissionId);
    if (found === null) {
      return commitmentFailure(
        'NOT_FOUND',
        'SUBMISSION_NOT_FOUND',
        'That submission does not exist.',
      );
    }
    live = await deps.decisions.findLive(input.submissionId);
    existing = await deps.commitments.findBySubmission(input.submissionId);
  } catch {
    return storeUnavailable(
      'COMMITMENT_STORE_UNAVAILABLE',
      'The submission could not be read, so nothing was created.',
    );
  }
  if (found.status === 'withheld') {
    return commitmentFailure(
      'POLICY_VIOLATION',
      'SUBMISSION_WITHHELD',
      'This submission is under legal review, so no commitment can be entered for it.',
    );
  }
  if (live === null) {
    return commitmentFailure(
      'NOT_FOUND',
      'LIVE_DECISION_NOT_FOUND',
      'This submission has no live decision to create a commitment under.',
    );
  }
  if (live.type !== 'commit') {
    return commitmentFailure(
      'POLICY_VIOLATION',
      'DECISION_NOT_COMMIT',
      'Only a commit decision carries a commitment.',
    );
  }
  if (existing !== null) {
    return commitmentFailure(
      'CONFLICT_ALREADY_DECIDED',
      'COMMITMENT_EXISTS',
      'This submission already has a commitment in the register.',
      {},
      { recoveryPath: '/admin/commitments' },
    );
  }
  if (found.wardId === undefined) {
    return commitmentFailure(
      'POLICY_VIOLATION',
      'WARD_UNRESOLVED',
      'This submission has no ward yet, so a commitment cannot be entered in the register.',
    );
  }

  const now = toIsoSeconds(deps.clock.now());
  const policy = targetDatePolicy({
    targetDate: targetDate.value,
    submittedAt: found.submittedAt,
    at: now,
  });
  if (!policy.ok) {
    return commitmentFailure(
      'POLICY_VIOLATION',
      policy.cause,
      policy.cause === 'TARGET_DATE_IN_PAST'
        ? 'A commitment cannot be dated before today.'
        : 'A target date inside the submission\u2019s quarter needs the campaign director.',
      {},
      policy.meta === undefined ? undefined : { approvalBy: 'campaign_director' },
    );
  }

  const record: Commitment = {
    id: deps.identifiers.next('com'),
    decisionId: live.id,
    submissionId: found.submissionId,
    wardId: found.wardId,
    owner: owner.value,
    costBand: costBand.value,
    targetDate: targetDate.value,
    status: 'committed',
    withdrawnByAuthor: false,
    pillar: pillar.value,
    updatedAt: now,
  };
  let created: Commitment | null;
  try {
    created = await deps.commitments.create(record);
  } catch {
    return storeUnavailable(
      'COMMITMENT_STORE_UNAVAILABLE',
      'The commitment could not be recorded. Try again in a moment.',
    );
  }
  if (created === null) {
    return commitmentFailure(
      'CONFLICT_ALREADY_DECIDED',
      'COMMITMENT_EXISTS',
      'This submission already has a commitment in the register.',
      {},
      { recoveryPath: '/admin/commitments' },
    );
  }

  const refusedAudit = await appendCommitmentAudit(deps, {
    actorId: caller.staffId,
    actorRole: 'response_staff',
    action: 'commitment.created',
    entityType: 'Commitment',
    entityId: created.id,
    reason: `COMMITTED_${created.pillar.toUpperCase()}`,
    occurredAt: now,
    ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
  });
  if (refusedAudit !== null) return refusedAudit;

  for (const scope of [
    { family: 'commitment_register' as const },
    { family: 'public_ledger' as const },
    { family: 'ward_report' as const, scopeId: created.wardId },
  ]) {
    try {
      await deps.cache.invalidate(scope);
    } catch {
      // A stale card for one more minute is better than a failed write (`C-075`).
    }
  }

  const answer: CreatedCommitment = { ok: true, commitment: created };
  if (input.idempotencyKey !== undefined) {
    await recordAnswer(deps, input.idempotencyKey, fingerprint, answer, now);
  }
  return answer;
}
