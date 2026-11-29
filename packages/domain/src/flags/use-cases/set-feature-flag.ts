/**
 * Turning one release flag on or off (`C-069`, `release.md` Rollout Phases & Feature Flags,
 * `operations.md` Model quality incidents).
 *
 * The operator moves one named flag. Three rules decide it, and the order they are checked in is what
 * makes the surface safe:
 *
 * - **Disabling is always permitted.** It is the first response to a quality regression, so no state,
 *   no missing evaluation and no readable session context may withhold it. A model flag turned off
 *   clears its pinned version and its authorising evaluation, because `schema.md` keeps them only
 *   while the flag is on.
 * - **Enabling a model flag needs a passing evaluation at the pinned version.** The operator names the
 *   run; it authorises the enabling only when it measured the same capability, passed, and reached the
 *   bar for that capability (`NFR-050` to `NFR-053`). Its version becomes the flag's pinned version.
 *   A refusal carries the bar that was missed, so the panel can say what the run must clear.
 * - **Every change is audited, and a repeat is not a change.** The write records the actor and the
 *   instant on the row and appends one `flag.changed` event. A request that asks for the state the
 *   flag already holds returns that state and writes nothing, so the log never claims a change that
 *   did not happen.
 *
 * The flag row is the authority throughout: no cache is read or written here, so a disabled flag stays
 * disabled across a restart and another operator's change is what the next decision sees.
 */
import {
  FEATURE_FLAG_DECLARATIONS,
  featureFlagFailure,
  type FeatureFlagFailure,
  type FeatureFlagName,
  type FeatureFlagFieldReason,
  type FeatureFlagModelEvaluation,
} from '../entities.ts';
import { appendAuditEvent } from '../../audit/index.ts';
import type { IdentityCaller } from '../../identity/entities.ts';
import {
  capabilityOf,
  evaluationAuthorises,
  evaluationRefusal,
  flagCallerRefusal,
  flagStoreFailure,
  isFeatureFlagName,
  isModelFlag,
  missingEvaluationFailure,
  toIsoSeconds,
} from '../policies.ts';
import type { SetFeatureFlagDeps, SetFeatureFlagInput, SetFeatureFlagResult } from './types.ts';

/** The evaluation as the `C-069` answer prints it. */
function evaluationView(evaluation: FeatureFlagModelEvaluation): {
  readonly id: string;
  readonly metric: string;
  readonly threshold: number;
  readonly result: number;
  readonly passed: boolean;
  readonly runAt: string;
} {
  return {
    id: evaluation.id,
    metric: evaluation.metric,
    threshold: evaluation.threshold,
    result: evaluation.result,
    passed: evaluation.passed,
    runAt: evaluation.runAt,
  };
}

/** A well-formed answer for one row, with the fallback and capability `release.md` declares. */
function answerFor(input: {
  readonly name: FeatureFlagName;
  readonly enabled: boolean;
  readonly modelVersion?: string;
  readonly modelEvaluation?: FeatureFlagModelEvaluation;
}): SetFeatureFlagResult {
  const capability = capabilityOf(input.name);
  return {
    ok: true,
    flag: input.name,
    enabled: input.enabled,
    ...(capability === null ? {} : { capability }),
    ...(input.modelVersion === undefined ? {} : { modelVersion: input.modelVersion }),
    fallback: FEATURE_FLAG_DECLARATIONS[input.name].fallback,
    ...(input.modelEvaluation === undefined
      ? {}
      : { modelEvaluation: evaluationView(input.modelEvaluation) }),
  };
}

/**
 * Reads and checks the `C-069` request body.
 *
 * `flag` must be one of the seven and `enabled` must be a boolean; a missing or unknown name is the
 * panel's own error and never creates a row.
 */
function readRequest(input: SetFeatureFlagInput):
  | {
      readonly ok: true;
      readonly name: FeatureFlagName;
      readonly enabled: boolean;
      readonly modelEvaluationId?: string;
    }
  | FeatureFlagFailure {
  const fields: Record<string, FeatureFlagFieldReason> = {};
  const rawFlag: unknown = input.flag;
  if (typeof rawFlag !== 'string' || rawFlag.length === 0) {
    fields['flag'] = 'REQUIRED';
  } else if (!isFeatureFlagName(rawFlag)) {
    fields['flag'] = 'ENUM_MISMATCH';
  }
  const rawEnabled: unknown = input.enabled;
  if (typeof rawEnabled !== 'boolean') fields['enabled'] = 'REQUIRED';

  if (Object.keys(fields).length > 0) {
    return featureFlagFailure(
      'VALIDATION_FAILED',
      'FEATURE_FLAG_CHANGE_INVALID',
      'Choose one of the seven release flags and the state to move it to.',
      fields,
    );
  }

  const modelEvaluationId =
    typeof input.modelEvaluationId === 'string' && input.modelEvaluationId !== ''
      ? input.modelEvaluationId
      : undefined;
  return {
    ok: true,
    name: rawFlag as FeatureFlagName,
    enabled: rawEnabled as boolean,
    ...(modelEvaluationId === undefined ? {} : { modelEvaluationId }),
  };
}

/**
 * Appends `flag.changed` for one accepted change.
 *
 * The append is awaited: if the log did not take the record, the caller is told the change did not
 * finish (`NFR-028`, `C-090`).
 */
async function appendChangeAudit(
  deps: SetFeatureFlagDeps,
  input: {
    readonly actorId: string;
    readonly entityId: string;
    readonly enabled: boolean;
    readonly occurredAt: string;
    readonly correlationId?: string;
  },
): Promise<FeatureFlagFailure | null> {
  const appended = await appendAuditEvent(
    { store: deps.audit, identifiers: deps.identifiers },
    {
      actorId: input.actorId,
      actorRole: 'operator',
      action: 'flag.changed',
      entityType: 'FeatureFlag',
      entityId: input.entityId,
      // The state the flag moved to, as a stable token rather than a sentence.
      reason: input.enabled ? 'enabled' : 'disabled',
      occurredAt: input.occurredAt,
      ...(input.correlationId === undefined ? {} : { correlationId: input.correlationId }),
    },
  );
  if (appended.ok) return null;
  return featureFlagFailure(appended.code, appended.cause, appended.message, appended.fields);
}

/**
 * Applies one flag change.
 *
 * @param caller - The operator's satisfied staff session.
 * @param deps - The flag store, the evaluation record, the audit log and the clock.
 * @param input - The flag, the state to move it to and, for a model enabling, the run that authorises it.
 */
export async function setFeatureFlag(
  caller: IdentityCaller,
  deps: SetFeatureFlagDeps,
  input: SetFeatureFlagInput,
): Promise<SetFeatureFlagResult> {
  const refused = flagCallerRefusal(caller);
  if (refused !== null) return refused;
  // Defensive: `flagCallerRefusal` answers null only for the operator's staff session.
  if (caller.kind !== 'staff') {
    return featureFlagFailure(
      'FORBIDDEN_ROLE',
      'CALLER_UNRESOLVED',
      'Only the operator changes a release flag.',
    );
  }

  const request = readRequest(input);
  if (request.ok === false) return request;

  let row: Awaited<ReturnType<SetFeatureFlagDeps['flags']['find']>>;
  try {
    row = await deps.flags.find(request.name);
  } catch {
    return flagStoreFailure();
  }
  if (row === null) {
    return featureFlagFailure(
      'NOT_FOUND',
      'FEATURE_FLAG_NOT_FOUND',
      'That release flag has no row, so it cannot be changed.',
    );
  }

  // A repeat is answered from the record: no write, no second audit row. `C-069` makes the row the
  // authority, so the answer prints what the row holds rather than what was asked for.
  if (row.enabled === request.enabled) {
    let evaluation: FeatureFlagModelEvaluation | undefined;
    if (row.modelEvaluationId !== undefined) {
      try {
        evaluation = (await deps.evaluations.get(row.modelEvaluationId)) ?? undefined;
      } catch {
        evaluation = undefined;
      }
    }
    return answerFor({
      name: row.name,
      enabled: row.enabled,
      ...(row.modelVersion === undefined ? {} : { modelVersion: row.modelVersion }),
      ...(evaluation === undefined ? {} : { modelEvaluation: evaluation }),
    });
  }

  const modelFlag = isModelFlag(request.name);
  const capability = capabilityOf(request.name);
  let authorising: FeatureFlagModelEvaluation | undefined;

  if (request.enabled && modelFlag) {
    // Disabling never reaches this branch: the evaluated gate is on the enabling alone.
    if (capability === null) return flagStoreFailure();
    if (request.modelEvaluationId === undefined) return evaluationRefusal(capability);

    let evaluation: FeatureFlagModelEvaluation | null;
    try {
      evaluation = await deps.evaluations.get(request.modelEvaluationId);
    } catch {
      return featureFlagFailure(
        'SERVICE_DEGRADED',
        'MODEL_EVALUATION_STORE_UNAVAILABLE',
        'The evaluation record could not be read, so the flag was left as it was.',
      );
    }
    if (evaluation === null) return missingEvaluationFailure();
    if (!evaluationAuthorises(evaluation, capability)) return evaluationRefusal(capability);
    authorising = evaluation;
  }

  const now = toIsoSeconds(deps.clock.now());
  const correlationId = caller.correlationId;

  try {
    await deps.flags.setState({
      name: request.name,
      enabled: request.enabled,
      ...(authorising === undefined ? {} : { modelVersion: authorising.modelVersion }),
      ...(authorising === undefined ? {} : { modelEvaluationId: authorising.id }),
      changedById: caller.staffId,
      changedAt: now,
    });
  } catch {
    return flagStoreFailure();
  }

  const audited = await appendChangeAudit(deps, {
    actorId: caller.staffId,
    entityId: row.id,
    enabled: request.enabled,
    occurredAt: now,
    ...(correlationId === undefined ? {} : { correlationId }),
  });
  if (audited !== null) return audited;

  return answerFor({
    name: request.name,
    enabled: request.enabled,
    ...(authorising === undefined ? {} : { modelVersion: authorising.modelVersion }),
    ...(authorising === undefined ? {} : { modelEvaluation: authorising }),
  });
}
