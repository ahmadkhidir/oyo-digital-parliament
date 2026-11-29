/**
 * Saving a private decision draft and reserving the case (`C-041`, `FEAT-007`, `EVT-048`).
 *
 * A saved draft reserves the case for twenty-four hours so a colleague cannot publish a competing
 * answer. The reservation is not a decision: nothing is published, nothing is decided, and the draft's
 * content stays private. A colleague sees only who holds the case and when it is released.
 */
import {
  DECISION_AUTHORITY_MAX_LENGTH,
  DECISION_OWNER_MAX_LENGTH,
  DECISION_REASON_MAX_LENGTH,
  fieldsOf,
  readDecisionCostBand,
  readDecisionPillar,
  readDecisionType,
  readOptionalText,
  readTargetDate,
  requireResponseStaff,
  reservationExpiry,
  toIsoSeconds,
} from '../policies.ts';
import {
  decisionFailure,
  type DecisionCaller,
  type DecisionCostBand,
  type DecisionDraft,
  type DecisionFailure,
  type DecisionFieldReason,
  type DecisionPillar,
  type DecisionType,
} from '../entities.ts';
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

/** The `C-041` request, as the composer submits it. */
export interface SaveDecisionDraftInput {
  readonly reference: string;
  readonly type: unknown;
  readonly reason?: unknown;
  readonly owner?: unknown;
  readonly costBand?: unknown;
  readonly targetDate?: unknown;
  readonly pillar?: unknown;
  readonly authority?: unknown;
  /** The transport's `Idempotency-Key` (`C-001`). */
  readonly idempotencyKey?: string;
}

/** The draft fields after validation. */
export interface DecisionDraftFields {
  readonly type: DecisionType;
  readonly reason: string | null;
  readonly authority: string | null;
  readonly owner: string | null;
  readonly costBand: DecisionCostBand | null;
  readonly targetDate: string | null;
  readonly pillar: DecisionPillar | null;
}

/** The `C-041` answer: the fields the entry prints, and nothing of the draft's content. */
export interface ReservedDecisionDraft {
  readonly ok: true;
  readonly decisionDraft: {
    readonly id: string;
    readonly submissionId: string;
    readonly staffId: string;
    readonly type: DecisionType;
    readonly reservedUntil: string;
    readonly createdAt: string;
    readonly updatedAt: string;
  };
}

/** The `C-041` result, or the refusal that stopped it. */
export type SaveDecisionDraftResult = ReservedDecisionDraft | DecisionFailure;

function isReservedDraft(value: unknown): value is ReservedDecisionDraft {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<string, unknown>)['ok'] === true &&
    typeof (value as Record<string, unknown>)['decisionDraft'] === 'object'
  );
}

/**
 * Validates the draft's fields.
 *
 * Only the type is required for a private draft: a member of staff may reserve a case before choosing
 * the outcome, and `screens/16-decision-composer.md` keeps the draft through a validation failure. A
 * field that is present must still be one the record accepts.
 */
export function readDraftFields(input: SaveDecisionDraftInput): {
  readonly fields: DecisionDraftFields | null;
  readonly refused: Readonly<Record<string, DecisionFieldReason>>;
} {
  const type = readDecisionType(input.type);
  const reason = readOptionalText(input.reason, 'reason', DECISION_REASON_MAX_LENGTH);
  const authority = readOptionalText(input.authority, 'authority', DECISION_AUTHORITY_MAX_LENGTH);
  const owner = readOptionalText(input.owner, 'owner', DECISION_OWNER_MAX_LENGTH);
  const costBand = readDecisionCostBand(input.costBand, false);
  const targetDate = readTargetDate(input.targetDate, false);
  const pillar = readDecisionPillar(input.pillar, false);

  const refused = fieldsOf([type, reason, authority, owner, costBand, targetDate, pillar]);
  if (
    !type.ok ||
    !reason.ok ||
    !authority.ok ||
    !owner.ok ||
    !costBand.ok ||
    !targetDate.ok ||
    !pillar.ok
  ) {
    return { fields: null, refused };
  }
  return {
    fields: {
      type: type.value,
      reason: reason.value,
      authority: authority.value,
      owner: owner.value,
      costBand: costBand.value,
      targetDate: targetDate.value,
      pillar: pillar.value,
    },
    refused,
  };
}

/**
 * Saves one draft and reserves the case for the caller.
 *
 * @param caller - The staff session saving the draft.
 * @param deps - The case, draft, decision, idempotency, audit, analytics, clock and identifier ports.
 * @param input - The draft's fields, as the composer submitted them.
 */
export async function saveDecisionDraft(
  caller: DecisionCaller,
  deps: DecisionPorts,
  input: SaveDecisionDraftInput,
): Promise<SaveDecisionDraftResult> {
  const refusedRole = requireResponseStaff(caller);
  if (refusedRole !== null) return refusedRole;

  if (typeof input.reference !== 'string' || input.reference.trim() === '') {
    return decisionFailure(
      'VALIDATION_FAILED',
      'DECISION_DRAFT_INVALID',
      'Choose a submission first.',
      { reference: 'REQUIRED' },
    );
  }

  const read = readDraftFields(input);
  if (read.fields === null) {
    return decisionFailure(
      'VALIDATION_FAILED',
      'DECISION_DRAFT_INVALID',
      'Check the highlighted fields and save the draft again.',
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
    const replay = await lookupReplay(deps, input.idempotencyKey, fingerprint, isReservedDraft);
    if (replay.kind === 'mismatch') return reusedKeyFailure();
    if (replay.kind === 'replay') return replay.result;
  }

  let found: Awaited<ReturnType<DecisionPorts['cases']['findByReference']>>;
  try {
    found = await deps.cases.findByReference(input.reference);
  } catch {
    return storeUnavailable(
      'DECISION_CASE_UNAVAILABLE',
      'That submission could not be read, so the draft was not saved.',
    );
  }
  if (found === null) {
    return decisionFailure('NOT_FOUND', 'SUBMISSION_NOT_FOUND', 'That submission does not exist.');
  }
  if (found.status === 'withheld') {
    return decisionFailure(
      'LEGAL_HOLD',
      'SUBMISSION_WITHHELD',
      'This submission is under legal review, so no decision draft can be saved for it.',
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
  let existing: DecisionDraft | null;
  try {
    existing = await deps.drafts.findLiveForStaff({
      submissionId: found.submissionId,
      staffId: caller.staffId,
      at: now,
    });
  } catch {
    return storeUnavailable(
      'DECISION_DRAFT_STORE_UNAVAILABLE',
      'The reservation could not be checked, so the draft was not saved.',
    );
  }

  const draft: DecisionDraft = {
    id: existing?.id ?? deps.identifiers.next('ddr'),
    submissionId: found.submissionId,
    staffId: caller.staffId,
    type: fields.type,
    ...(fields.reason === null ? {} : { reason: fields.reason }),
    ...(fields.authority === null ? {} : { authority: fields.authority }),
    ...(fields.owner === null ? {} : { owner: fields.owner }),
    ...(fields.costBand === null ? {} : { costBand: fields.costBand }),
    ...(fields.targetDate === null ? {} : { targetDate: fields.targetDate }),
    ...(fields.pillar === null ? {} : { pillar: fields.pillar }),
    // `FEAT-007`: a saved draft reserves the case for twenty-four hours from this save.
    reservedUntil: reservationExpiry(now),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };

  let outcome: Awaited<ReturnType<DecisionPorts['drafts']['save']>>;
  try {
    outcome = await deps.drafts.save({ draft, at: now });
  } catch {
    return storeUnavailable(
      'DECISION_DRAFT_STORE_UNAVAILABLE',
      'The reservation could not be saved. Try again in a moment.',
    );
  }
  if (outcome.kind === 'held') {
    return decisionFailure(
      'CONFLICT_RESERVED',
      'CASE_RESERVED',
      'A colleague is already working on this submission. The case is released when their draft expires.',
      { submissionId: 'ALREADY_SET' },
      {
        holderStaffId: outcome.holder.staffId,
        holderDisplayName: outcome.holder.staffDisplayName,
        reservedUntil: outcome.holder.reservedUntil,
      },
    );
  }

  const refusedAudit = await appendDecisionAudit(deps, {
    actorId: caller.staffId,
    actorRole: 'response_staff',
    action: 'decision.draft_saved',
    entityType: 'DecisionDraft',
    entityId: outcome.draft.id,
    reason: existing === null ? 'RESERVED' : 'UPDATED',
    occurredAt: now,
    ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
  });
  if (refusedAudit !== null) return refusedAudit;

  await emitDecisionAnalytics(deps, {
    name: 'decision_draft_saved',
    properties: {
      outcome: existing === null ? 'reserved' : 'updated',
      reserved_hours: 24,
    },
    subject: { kind: 'staff', staffId: caller.staffId },
  });

  const answer: ReservedDecisionDraft = {
    ok: true,
    decisionDraft: {
      id: outcome.draft.id,
      submissionId: outcome.draft.submissionId,
      staffId: outcome.draft.staffId,
      type: outcome.draft.type,
      reservedUntil: outcome.draft.reservedUntil,
      createdAt: outcome.draft.createdAt,
      updatedAt: outcome.draft.updatedAt,
    },
  };
  if (input.idempotencyKey !== undefined) {
    await recordAnswer(deps, input.idempotencyKey, fingerprint, answer, now);
  }
  return answer;
}
