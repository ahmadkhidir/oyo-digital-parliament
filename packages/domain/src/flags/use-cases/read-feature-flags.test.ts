/**
 * The operator panel's read (`C-069`, `screens/26-admin-home.md` Flag panel).
 *
 * The suite proves the panel's four promises: the release order, the fallback every flag states while
 * off, the authorising evaluation an enabled model flag always shows, and the gap a broken row names
 * instead of showing a flag on.
 */
import { describe, expect, it } from 'vitest';
import type { IdentityCaller } from '../../identity/entities.ts';
import { FAKE_OPERATOR, featureFlagFakes } from '../fakes.ts';
import { readFeatureFlags } from './read-feature-flags.ts';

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
};

describe('the flag panel read', () => {
  it('lists the eight flags in release order, all off, each with its fallback', async () => {
    const fakes = featureFlagFakes();
    const result = await readFeatureFlags(OPERATOR, fakes.ports);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.flags.map((flag) => flag.name)).toEqual([
      'ward_candidate_suggestions',
      'similar_submission_suggestions',
      'moderation_routing',
      'assisted_intake',
      'evidence_attachments',
      'budget_line_extraction',
      'report_card_workbench',
      'session_reservations',
    ]);
    for (const flag of result.flags) {
      expect(flag.enabled).toBe(false);
      expect(flag.fallback).not.toBe('');
    }
  });

  it('states the capability and the judged bar on a model flag and neither on a flag without one', async () => {
    const fakes = featureFlagFakes();
    const result = await readFeatureFlags(OPERATOR, fakes.ports);
    if (!result.ok) throw new Error('the read was refused');

    const similar = result.flags.find((flag) => flag.name === 'similar_submission_suggestions');
    expect(similar).toMatchObject({
      capability: 'similar_submission',
      judgedBar: { capability: 'similar_submission', threshold: 0.85, anchor: 'NFR-050' },
    });
    expect(similar).not.toHaveProperty('modelVersion');

    const assisted = result.flags.find((flag) => flag.name === 'assisted_intake');
    expect(assisted).not.toHaveProperty('capability');
    expect(assisted).not.toHaveProperty('judgedBar');
  });

  it('shows the authorising evaluation and the pinned version on an enabled model flag', async () => {
    const fakes = featureFlagFakes({
      flags: [
        {
          id: 'flg_0001',
          name: 'similar_submission_suggestions',
          enabled: true,
          capability: 'similar_submission',
          modelVersion: 'odp-sim-2026-08-1',
          modelEvaluationId: 'mev_0001',
          lastChangedById: FAKE_OPERATOR.id,
          lastChangedAt: '2026-11-22T10:00:00Z',
        },
      ],
      evaluations: [
        {
          id: 'mev_0001',
          capability: 'similar_submission',
          modelVersion: 'odp-sim-2026-08-1',
          metric: 'precision_at_1',
          threshold: 0.85,
          result: 0.88,
          passed: true,
          runAt: '2026-06-30T09:00:00Z',
        },
      ],
    });

    const result = await readFeatureFlags(OPERATOR, fakes.ports);
    if (!result.ok) throw new Error('the read was refused');

    expect(result.flags[0]).toMatchObject({
      name: 'similar_submission_suggestions',
      enabled: true,
      modelVersion: 'odp-sim-2026-08-1',
      modelEvaluation: { id: 'mev_0001', passed: true, threshold: 0.85, result: 0.88 },
      lastChangedBy: { staffId: FAKE_OPERATOR.id, fullName: FAKE_OPERATOR.fullName },
      lastChangedAt: '2026-11-22T10:00:00Z',
    });
    expect(result.flags[0]).not.toHaveProperty('brokenAuthorisation');
  });

  it('names the gap when a flag reads as on without its authorising run', async () => {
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

    const result = await readFeatureFlags(OPERATOR, fakes.ports);
    if (!result.ok) throw new Error('the read was refused');
    expect(result.flags[0]).toMatchObject({ enabled: true, brokenAuthorisation: true });
    expect(result.flags[0]).not.toHaveProperty('modelEvaluation');
  });

  it('answers an empty panel when no flag row exists', async () => {
    const fakes = featureFlagFakes({ flags: [] });
    const result = await readFeatureFlags(OPERATOR, fakes.ports);
    expect(result).toEqual({ ok: true, flags: [] });
  });

  it('refuses a caller who is not the operator', async () => {
    const fakes = featureFlagFakes();
    expect(await readFeatureFlags({ kind: 'public' }, fakes.ports)).toMatchObject({
      ok: false,
      code: 'UNAUTHENTICATED',
    });
    expect(await readFeatureFlags({ ...OPERATOR, role: 'moderator' }, fakes.ports)).toMatchObject({
      ok: false,
      code: 'FORBIDDEN_ROLE',
      cause: 'OPERATOR_REQUIRED',
    });
  });

  it('reports an unreadable store rather than an empty panel', async () => {
    const fakes = featureFlagFakes({ storeUnavailable: true });
    expect(await readFeatureFlags(OPERATOR, fakes.ports)).toMatchObject({
      ok: false,
      code: 'SERVICE_DEGRADED',
      cause: 'FEATURE_FLAG_STORE_UNAVAILABLE',
    });
  });
});
