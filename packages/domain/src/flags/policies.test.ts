/**
 * The flag rules (`C-069`, `release.md`, `nfr.md` `NFR-050` to `NFR-053`).
 *
 * Each test fails when its rule is removed: the eight-flag vocabulary, the operator-only surface, the
 * pass-at-the-bar authorisation, and the bar each refusal reports.
 */
import { describe, expect, it } from 'vitest';
import type { IdentityCaller } from '../identity/entities.ts';
import {
  FEATURE_FLAG_CAPABILITIES,
  FEATURE_FLAG_JUDGED_BARS,
  FEATURE_FLAG_NAMES,
  type FeatureFlagCapability,
  type FeatureFlagModelEvaluation,
} from './entities.ts';
import {
  capabilityOf,
  evaluationAuthorises,
  evaluationRefusal,
  flagCallerRefusal,
  isFeatureFlagCapability,
  isFeatureFlagName,
  isModelFlag,
  judgedBarFor,
} from './policies.ts';

const OPERATOR: IdentityCaller = {
  kind: 'staff',
  staffId: 'stf_OPERATOR',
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

describe('the eight release flags', () => {
  it('names exactly the flags release.md declares, and refuses any other', () => {
    expect(FEATURE_FLAG_NAMES).toHaveLength(8);
    for (const name of FEATURE_FLAG_NAMES) expect(isFeatureFlagName(name)).toBe(true);
    expect(isFeatureFlagName('similar_submission')).toBe(false);
    expect(isFeatureFlagName('')).toBe(false);
    expect(isFeatureFlagName(undefined)).toBe(false);
  });

  it('gates four flags on a capability and leaves four with none', () => {
    const model = FEATURE_FLAG_NAMES.filter((name) => isModelFlag(name));
    expect(model).toEqual([
      'ward_candidate_suggestions',
      'similar_submission_suggestions',
      'moderation_routing',
      'budget_line_extraction',
    ]);
    expect(capabilityOf('assisted_intake')).toBeNull();
    expect(capabilityOf('evidence_attachments')).toBeNull();
    expect(capabilityOf('report_card_workbench')).toBeNull();
    expect(capabilityOf('session_reservations')).toBeNull();
  });

  it('accepts only the four capabilities the gateway serves', () => {
    for (const capability of FEATURE_FLAG_CAPABILITIES) {
      expect(isFeatureFlagCapability(capability)).toBe(true);
    }
    expect(isFeatureFlagCapability('assisted_intake')).toBe(false);
  });
});

describe('the judged bars', () => {
  it('carries the threshold and anchor each NFR states', () => {
    expect(judgedBarFor('similar_submission')).toMatchObject({
      threshold: 0.85,
      anchor: 'NFR-050',
    });
    expect(judgedBarFor('ward_candidate')).toMatchObject({ threshold: 0.7, anchor: 'NFR-051' });
    expect(judgedBarFor('moderation_routing')).toMatchObject({ threshold: 0.8, anchor: 'NFR-052' });
    expect(judgedBarFor('budget_line_extraction')).toMatchObject({
      threshold: 0.9,
      anchor: 'NFR-053',
    });
    for (const capability of FEATURE_FLAG_CAPABILITIES) {
      expect(FEATURE_FLAG_JUDGED_BARS[capability].capability).toBe(capability);
    }
  });
});

describe('who may change a flag', () => {
  it('admits the operator whose second factor is satisfied', () => {
    expect(flagCallerRefusal(OPERATOR)).toBeNull();
  });

  it('refuses a signed-out visitor, a member and every other staff role', () => {
    expect(flagCallerRefusal({ kind: 'public' })).toMatchObject({
      code: 'UNAUTHENTICATED',
      cause: 'STAFF_SESSION_REQUIRED',
    });
    expect(
      flagCallerRefusal({ kind: 'member', memberId: 'mbr_0001', sessionId: 'ses_0001' }),
    ).toMatchObject({ code: 'FORBIDDEN_ROLE', cause: 'MEMBER_SESSION_PRESENT' });
    expect(flagCallerRefusal({ ...OPERATOR, role: 'response_staff' })).toMatchObject({
      code: 'FORBIDDEN_ROLE',
      cause: 'OPERATOR_REQUIRED',
    });
  });

  it('refuses an operator whose second factor is not satisfied', () => {
    expect(flagCallerRefusal({ ...OPERATOR, secondFactorSatisfied: false })).toMatchObject({
      code: 'FORBIDDEN_ROLE',
      cause: 'SECOND_FACTOR_REQUIRED',
    });
    expect(flagCallerRefusal({ ...OPERATOR, secondFactorEnrolled: false })).toMatchObject({
      code: 'FORBIDDEN_ROLE',
      cause: 'SECOND_FACTOR_NOT_ENROLLED',
    });
  });
});

describe('what authorises an enabling', () => {
  it('accepts a passing run at or above the bar for the same capability', () => {
    expect(evaluationAuthorises(evaluation(), 'similar_submission')).toBe(true);
    expect(evaluationAuthorises(evaluation({ result: 0.85 }), 'similar_submission')).toBe(true);
  });

  it('refuses a failed run, a run under the bar, and a run for another capability', () => {
    expect(evaluationAuthorises(evaluation({ passed: false }), 'similar_submission')).toBe(false);
    expect(evaluationAuthorises(evaluation({ result: 0.84 }), 'similar_submission')).toBe(false);
    expect(evaluationAuthorises(evaluation(), 'ward_candidate')).toBe(false);
  });

  it('reports the bar and the capability it missed', () => {
    const capability: FeatureFlagCapability = 'moderation_routing';
    expect(evaluationRefusal(capability)).toMatchObject({
      code: 'POLICY_VIOLATION',
      cause: 'MODEL_EVALUATION_MISSING_OR_FAILED',
      meta: { requiredThreshold: 0.8, capability: 'moderation_routing' },
    });
  });
});
