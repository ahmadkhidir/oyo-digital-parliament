/**
 * Turning one flag on or off (`C-069`, `release.md`, `operations.md` Model quality incidents).
 *
 * The suite proves the three rules the entry states: disabling is always permitted, a model flag is
 * enabled only on a passing run at its bar, and every change is audited exactly once. It also proves
 * the refusals `C-069` names, with their codes, causes and metadata.
 */
import { describe, expect, it } from 'vitest';
import type { IdentityCaller } from '../../identity/entities.ts';
import type { FeatureFlagModelEvaluation } from '../entities.ts';
import { FAKE_OPERATOR, featureFlagFakes } from '../fakes.ts';
import { setFeatureFlag } from './set-feature-flag.ts';

const OPERATOR: IdentityCaller = {
  kind: 'staff',
  staffId: FAKE_OPERATOR.id,
  role: 'operator',
  external: false,
  authorisedWardIds: [],
  secondFactorSatisfied: true,
  secondFactorEnrolled: true,
  sessionId: 'tol_OPERATOR',
  sessionStartedAt: '2026-11-22T08:00:00Z',
  sessionExpiresAt: '2026-11-22T16:00:00Z',
  locale: 'en-NG',
  correlationId: 'req_01J9Z6M2V4',
};

function evaluation(
  overrides: Partial<FeatureFlagModelEvaluation> = {},
): FeatureFlagModelEvaluation {
  return {
    id: 'mev_0001',
    capability: 'similar_submission',
    modelVersion: 'odp-sim-2026-08-1',
    metric: 'precision_at_1',
    threshold: 0.85,
    result: 0.88,
    passed: true,
    runAt: '2026-06-30T09:00:00Z',
    ...overrides,
  };
}

describe('a flag that gates no model', () => {
  it('turns on without an evaluation and answers with its fallback', async () => {
    const fakes = featureFlagFakes();

    const result = await setFeatureFlag(OPERATOR, fakes.ports, {
      flag: 'assisted_intake',
      enabled: true,
    });

    expect(result).toMatchObject({
      ok: true,
      flag: 'assisted_intake',
      enabled: true,
      fallback: 'Intake stops; residents register themselves',
    });
    expect(result).not.toHaveProperty('capability');
    expect(result).not.toHaveProperty('modelEvaluation');
    const row = fakes.flags.find((entry) => entry.name === 'assisted_intake');
    expect(row).toMatchObject({ enabled: true, lastChangedById: FAKE_OPERATOR.id });
    expect(row?.lastChangedAt).toBe('2026-11-22T12:00:00Z');
  });

  it('records exactly one audit event naming the actor, the target and the new state', async () => {
    const fakes = featureFlagFakes();
    const row = fakes.flags.find((entry) => entry.name === 'session_reservations');

    await setFeatureFlag(OPERATOR, fakes.ports, {
      flag: 'session_reservations',
      enabled: true,
    });

    expect(fakes.audit).toHaveLength(1);
    expect(fakes.audit[0]).toMatchObject({
      actorId: FAKE_OPERATOR.id,
      actorRole: 'operator',
      action: 'flag.changed',
      entityType: 'FeatureFlag',
      entityId: row?.id,
      reason: 'enabled',
      occurredAt: '2026-11-22T12:00:00Z',
    });
  });
});

describe('a model flag', () => {
  it('is not enabled without a named evaluation, and reports the bar it missed', async () => {
    const fakes = featureFlagFakes();

    const result = await setFeatureFlag(OPERATOR, fakes.ports, {
      flag: 'similar_submission_suggestions',
      enabled: true,
    });

    expect(result).toMatchObject({
      ok: false,
      code: 'POLICY_VIOLATION',
      cause: 'MODEL_EVALUATION_MISSING_OR_FAILED',
      meta: { requiredThreshold: 0.85, capability: 'similar_submission' },
    });
    expect(fakes.flags[1]).toMatchObject({
      name: 'similar_submission_suggestions',
      enabled: false,
    });
    expect(fakes.audit).toHaveLength(0);
  });

  it('is not enabled on a failed run or one under the bar', async () => {
    for (const run of [
      evaluation({ passed: false, result: 0.4 }),
      evaluation({ result: 0.84 }),
      evaluation({ capability: 'ward_candidate' }),
    ]) {
      const fakes = featureFlagFakes({ evaluations: [run] });
      const result = await setFeatureFlag(OPERATOR, fakes.ports, {
        flag: 'similar_submission_suggestions',
        enabled: true,
        modelEvaluationId: run.id,
      });
      expect(result).toMatchObject({
        ok: false,
        code: 'POLICY_VIOLATION',
        cause: 'MODEL_EVALUATION_MISSING_OR_FAILED',
      });
      expect(fakes.audit).toHaveLength(0);
    }
  });

  it('names a missing evaluation as not found rather than as a failed bar', async () => {
    const fakes = featureFlagFakes();

    const result = await setFeatureFlag(OPERATOR, fakes.ports, {
      flag: 'similar_submission_suggestions',
      enabled: true,
      modelEvaluationId: 'mev_MISSING',
    });

    expect(result).toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
      cause: 'MODEL_EVALUATION_NOT_FOUND',
    });
  });

  it('records the pinned version and the authorising run on a passing evaluation', async () => {
    const run = evaluation();
    const fakes = featureFlagFakes({ evaluations: [run] });

    const result = await setFeatureFlag(OPERATOR, fakes.ports, {
      flag: 'similar_submission_suggestions',
      enabled: true,
      modelEvaluationId: run.id,
    });

    expect(result).toMatchObject({
      ok: true,
      flag: 'similar_submission_suggestions',
      enabled: true,
      capability: 'similar_submission',
      modelVersion: 'odp-sim-2026-08-1',
      fallback: 'Exact string matching; submissions publish with no suggestion',
      modelEvaluation: {
        id: run.id,
        metric: 'precision_at_1',
        threshold: 0.85,
        result: 0.88,
        passed: true,
        runAt: '2026-06-30T09:00:00Z',
      },
    });
    expect(fakes.flags[1]).toMatchObject({
      name: 'similar_submission_suggestions',
      enabled: true,
      modelVersion: 'odp-sim-2026-08-1',
      modelEvaluationId: run.id,
    });
    expect(fakes.audit).toHaveLength(1);
  });

  it('clears the pinned version and the evaluation when it is turned off', async () => {
    const run = evaluation();
    const fakes = featureFlagFakes({ evaluations: [run] });
    await setFeatureFlag(OPERATOR, fakes.ports, {
      flag: 'similar_submission_suggestions',
      enabled: true,
      modelEvaluationId: run.id,
    });

    const off = await setFeatureFlag(OPERATOR, fakes.ports, {
      flag: 'similar_submission_suggestions',
      enabled: false,
    });

    expect(off).toMatchObject({ ok: true, enabled: false });
    expect(off).not.toHaveProperty('modelVersion');
    const row = fakes.flags[1];
    expect(row).toMatchObject({ enabled: false });
    expect(row).not.toHaveProperty('modelVersion');
    expect(row).not.toHaveProperty('modelEvaluationId');
    expect(fakes.audit).toHaveLength(2);
    expect(fakes.audit[1]).toMatchObject({ reason: 'disabled' });
  });

  it('is turned off even when no evaluation could authorise it', async () => {
    const fakes = featureFlagFakes({
      flags: [
        {
          id: 'flg_0001',
          name: 'similar_submission_suggestions',
          enabled: true,
          capability: 'similar_submission',
          modelVersion: 'odp-sim-2026-08-1',
          modelEvaluationId: 'mev_GONE',
        },
      ],
    });

    const result = await setFeatureFlag(OPERATOR, fakes.ports, {
      flag: 'similar_submission_suggestions',
      enabled: false,
    });

    expect(result).toMatchObject({ ok: true, enabled: false });
  });
});

describe('the request itself', () => {
  it('refuses an unknown flag name and a missing state', async () => {
    const fakes = featureFlagFakes();
    const unknown = await setFeatureFlag(OPERATOR, fakes.ports, {
      flag: 'report_card_panel',
      enabled: true,
    });
    expect(unknown).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { flag: 'ENUM_MISMATCH' },
    });

    const missing = await setFeatureFlag(OPERATOR, fakes.ports, {
      flag: '',
      enabled: undefined as unknown as boolean,
    });
    expect(missing).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { flag: 'REQUIRED', enabled: 'REQUIRED' },
    });
    expect(fakes.audit).toHaveLength(0);
  });

  it('refuses a caller who is not the operator', async () => {
    const fakes = featureFlagFakes();
    const result = await setFeatureFlag({ ...OPERATOR, role: 'response_staff' }, fakes.ports, {
      flag: 'assisted_intake',
      enabled: true,
    });
    expect(result).toMatchObject({ ok: false, code: 'FORBIDDEN_ROLE', cause: 'OPERATOR_REQUIRED' });
    expect(fakes.flags.every((row) => row.enabled === false)).toBe(true);
  });

  it('answers not found when the flag has no row', async () => {
    const fakes = featureFlagFakes({ flags: [] });
    const result = await setFeatureFlag(OPERATOR, fakes.ports, {
      flag: 'assisted_intake',
      enabled: true,
    });
    expect(result).toMatchObject({ ok: false, code: 'NOT_FOUND', cause: 'FEATURE_FLAG_NOT_FOUND' });
  });
});

describe('repeats and failures', () => {
  it('answers from the record without a second write or a second audit event', async () => {
    const fakes = featureFlagFakes();
    await setFeatureFlag(OPERATOR, fakes.ports, { flag: 'assisted_intake', enabled: true });
    const changedAt = fakes.flags[3]?.lastChangedAt;

    const repeat = await setFeatureFlag(OPERATOR, fakes.ports, {
      flag: 'assisted_intake',
      enabled: true,
    });

    expect(repeat).toMatchObject({ ok: true, enabled: true });
    expect(fakes.audit).toHaveLength(1);
    expect(fakes.flags[3]?.lastChangedAt).toBe(changedAt);
  });

  it('refuses the change when the audit append did not commit', async () => {
    const fakes = featureFlagFakes({ auditUnavailable: true });
    const result = await setFeatureFlag(OPERATOR, fakes.ports, {
      flag: 'assisted_intake',
      enabled: true,
    });
    expect(result).toMatchObject({
      ok: false,
      code: 'SERVICE_DEGRADED',
      cause: 'AUDIT_APPEND_FAILED',
    });
  });

  it('reports an unreadable flag store rather than guessing a state', async () => {
    const fakes = featureFlagFakes({ storeUnavailable: true });
    const result = await setFeatureFlag(OPERATOR, fakes.ports, {
      flag: 'assisted_intake',
      enabled: true,
    });
    expect(result).toMatchObject({
      ok: false,
      code: 'SERVICE_DEGRADED',
      cause: 'FEATURE_FLAG_STORE_UNAVAILABLE',
    });
  });
});
