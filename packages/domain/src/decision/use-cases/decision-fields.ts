/**
 * The mandatory-field rules a published decision answers to (`C-043`, `C-044`, `FEAT-007`).
 *
 * A commit is a promise and cannot be published with an empty owner, cost band, target date or
 * pillar; a decline carries its written reason; a refer names the authority that actually holds the
 * power. The check names every missing requirement in one pass, because the composer shows each
 * missing field rather than the first.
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
  readRequiredText,
  readTargetDate,
} from '../policies.ts';
import type {
  DecisionCostBand,
  DecisionFieldReason,
  DecisionPillar,
  DecisionType,
} from '../entities.ts';

/** The checked fields of a publication or revision. */
export interface DecisionWriteFields {
  readonly type: DecisionType;
  readonly reason: string;
  readonly authority: string | null;
  readonly owner: string | null;
  readonly costBand: DecisionCostBand | null;
  readonly targetDate: string | null;
  readonly pillar: DecisionPillar | null;
}

/** The untrusted request fields, as the composer or the boundary supplies them. */
export interface DecisionWriteInput {
  readonly type: unknown;
  readonly reason: unknown;
  readonly authority?: unknown;
  readonly owner?: unknown;
  readonly costBand?: unknown;
  readonly targetDate?: unknown;
  readonly pillar?: unknown;
}

/**
 * Validates a decision's content against the type it publishes.
 *
 * @returns The checked fields, or the field map that refuses the write.
 */
export function readDecisionFields(input: DecisionWriteInput): {
  readonly fields: DecisionWriteFields | null;
  readonly refused: Readonly<Record<string, DecisionFieldReason>>;
} {
  const type = readDecisionType(input.type);
  const reason = readRequiredText(input.reason, 'reason', DECISION_REASON_MAX_LENGTH);
  const authority = readOptionalText(input.authority, 'authority', DECISION_AUTHORITY_MAX_LENGTH);
  const owner = readOptionalText(input.owner, 'owner', DECISION_OWNER_MAX_LENGTH);
  const costBand = readDecisionCostBand(input.costBand, type.ok && type.value === 'commit');
  const targetDate = readTargetDate(input.targetDate, type.ok && type.value === 'commit');
  const pillar = readDecisionPillar(input.pillar, type.ok && type.value === 'commit');

  const refused = fieldsOf([type, reason, authority, owner, costBand, targetDate, pillar]);
  const commit = type.ok && type.value === 'commit';
  const refer = type.ok && type.value === 'refer';
  if (commit && owner.ok && owner.value === null) {
    refused['owner'] = 'REQUIRED';
  }
  if (refer && (authority.ok ? authority.value === null : true)) {
    refused['authority'] = 'REQUIRED';
  }

  if (
    !type.ok ||
    !reason.ok ||
    !authority.ok ||
    !owner.ok ||
    !costBand.ok ||
    !targetDate.ok ||
    !pillar.ok ||
    Object.keys(refused).length > 0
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
