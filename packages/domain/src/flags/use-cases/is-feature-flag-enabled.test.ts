/**
 * The suggestion flow's live flag read (`C-069`, `FEAT-003`, `release.md`).
 *
 * The suite proves that the stored row decides, not configuration: a flag turned off is off, a flag
 * turned on is on, and a store that cannot answer leaves every capability on its deterministic
 * fallback rather than running unauthorised.
 */
import { describe, expect, it } from 'vitest';
import { featureFlagFakes } from '../fakes.ts';
import { isFeatureFlagEnabled, readEnabledFeatureFlags } from './is-feature-flag-enabled.ts';

describe('isFeatureFlagEnabled', () => {
  it('is false for every flag at launch and true once the row says so', async () => {
    const launch = featureFlagFakes();
    expect(await isFeatureFlagEnabled(launch.ports, 'similar_submission_suggestions')).toBe(false);

    const enabled = featureFlagFakes({
      flags: [
        {
          id: 'flg_0001',
          name: 'similar_submission_suggestions',
          enabled: true,
          capability: 'similar_submission',
          modelVersion: 'odp-sim-2026-08-1',
          modelEvaluationId: 'mev_0001',
        },
      ],
    });
    expect(await isFeatureFlagEnabled(enabled.ports, 'similar_submission_suggestions')).toBe(true);
  });

  it('is false when no row exists, and when the store cannot answer', async () => {
    const empty = featureFlagFakes({ flags: [] });
    expect(await isFeatureFlagEnabled(empty.ports, 'assisted_intake')).toBe(false);

    const broken = featureFlagFakes({ storeUnavailable: true });
    expect(await isFeatureFlagEnabled(broken.ports, 'similar_submission_suggestions')).toBe(false);
  });
});

describe('readEnabledFeatureFlags', () => {
  it('keys every row by the name release.md gives it', async () => {
    const fakes = featureFlagFakes({
      flags: [
        { id: 'flg_0001', name: 'similar_submission_suggestions', enabled: true },
        { id: 'flg_0002', name: 'assisted_intake', enabled: false },
      ],
    });

    expect(await readEnabledFeatureFlags(fakes.ports)).toEqual({
      similar_submission_suggestions: true,
      assisted_intake: false,
    });
  });

  it('reads as every flag off when the store cannot answer', async () => {
    const broken = featureFlagFakes({ storeUnavailable: true });
    expect(await readEnabledFeatureFlags(broken.ports)).toEqual({});
  });
});
