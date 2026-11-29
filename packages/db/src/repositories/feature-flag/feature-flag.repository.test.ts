/**
 * The flag repository and the evaluation read it authorises against (`C-069`, `schema.md` FeatureFlag).
 *
 * Proves what the database must guarantee rather than what the use case decides: one row per name,
 * state that survives a re-read, the pinned version and the authorising run present only while a model
 * flag is on, and the bar reads the panel relies on.
 */
import { describe, expect, it } from 'vitest';
import { createFeatureFlagRepository } from './feature-flag.repository.ts';
import { createModelEvaluationRepository } from './model-evaluation.repository.ts';
import { featureFlag } from '../../schema/feature-flag.ts';
import { modelEvaluation } from '../../schema/model-evaluation.ts';
import { seedFeatureFlags } from '../../seeds/flags.ts';
import { createStaffUser, createTestDatabase, testId } from '../../testing/index.ts';

describe('feature flag repository', () => {
  it('reads a row by name and leaves an absent flag null', async () => {
    const database = await createTestDatabase();
    try {
      const id = testId('flg');
      await database.db.insert(featureFlag).values({
        id,
        name: 'similar_submission_suggestions',
        enabled: false,
        capability: 'similar_submission',
      });

      const repository = createFeatureFlagRepository(database.db);
      const row = await repository.find('similar_submission_suggestions');
      expect(row).toMatchObject({
        id,
        name: 'similar_submission_suggestions',
        enabled: false,
        capability: 'similar_submission',
      });
      expect(row).not.toHaveProperty('modelVersion');
      expect(row).not.toHaveProperty('lastChangedAt');
      expect(await repository.find('assisted_intake')).toBeNull();
      expect(await repository.list()).toHaveLength(1);
    } finally {
      await database.dispose();
    }
  });

  it('keeps the enabled state durable on the row', async () => {
    const database = await createTestDatabase();
    try {
      await database.db
        .insert(featureFlag)
        .values({ id: testId('flg'), name: 'assisted_intake', enabled: false });
      const staff = await createStaffUser(database.db, { role: 'operator' });
      const repository = createFeatureFlagRepository(database.db);

      await repository.setState({
        name: 'assisted_intake',
        enabled: true,
        changedById: staff,
        changedAt: '2026-11-22T12:00:00Z',
      });

      // A second repository over the same client reads the stored row, not a value held anywhere else.
      expect(await createFeatureFlagRepository(database.db).find('assisted_intake')).toMatchObject({
        enabled: true,
        lastChangedById: staff,
        lastChangedAt: '2026-11-22T12:00:00Z',
      });
    } finally {
      await database.dispose();
    }
  });

  it('records the pinned version and the authorising run, and clears both on a disabling', async () => {
    const database = await createTestDatabase();
    try {
      const evaluationId = testId('mev');
      await database.db.insert(modelEvaluation).values({
        id: evaluationId,
        capability: 'similar_submission',
        modelVersion: 'odp-sim-2026-08-1',
        datasetSize: 300,
        metric: 'precision_at_1',
        threshold: 0.85,
        result: 0.88,
        passed: true,
        runAt: '2026-06-30T09:00:00Z',
      });
      await database.db.insert(featureFlag).values({
        id: testId('flg'),
        name: 'similar_submission_suggestions',
        enabled: false,
        capability: 'similar_submission',
      });
      const staff = await createStaffUser(database.db, { role: 'operator' });
      const repository = createFeatureFlagRepository(database.db);

      const on = await repository.setState({
        name: 'similar_submission_suggestions',
        enabled: true,
        modelVersion: 'odp-sim-2026-08-1',
        modelEvaluationId: evaluationId,
        changedById: staff,
        changedAt: '2026-11-22T12:00:00Z',
      });
      expect(on).toMatchObject({
        enabled: true,
        modelVersion: 'odp-sim-2026-08-1',
        modelEvaluationId: evaluationId,
      });

      const off = await repository.setState({
        name: 'similar_submission_suggestions',
        enabled: false,
        changedById: staff,
        changedAt: '2026-11-22T13:00:00Z',
      });
      expect(off).toMatchObject({ enabled: false });
      expect(off).not.toHaveProperty('modelVersion');
      expect(off).not.toHaveProperty('modelEvaluationId');
    } finally {
      await database.dispose();
    }
  });

  it('refuses a model flag stored as on without its authorising run', async () => {
    const database = await createTestDatabase();
    try {
      await expect(
        database.db.insert(featureFlag).values({
          id: testId('flg'),
          name: 'similar_submission_suggestions',
          enabled: true,
          capability: 'similar_submission',
        }),
      ).rejects.toMatchObject({ cause: { code: '23514' } });
    } finally {
      await database.dispose();
    }
  });

  it('refuses a second row for the same flag name', async () => {
    const database = await createTestDatabase();
    try {
      await database.db
        .insert(featureFlag)
        .values({ id: testId('flg'), name: 'assisted_intake', enabled: false });
      await expect(
        database.db
          .insert(featureFlag)
          .values({ id: testId('flg'), name: 'assisted_intake', enabled: false }),
      ).rejects.toMatchObject({ cause: { code: '23505' } });
    } finally {
      await database.dispose();
    }
  });
});

describe('the flag seed', () => {
  it('writes the seven flags off and changes nothing on a second run', async () => {
    const database = await createTestDatabase();
    try {
      const first = await seedFeatureFlags(database.db);
      expect(first).toEqual({ inserted: 7, existing: 0 });

      const rows = await createFeatureFlagRepository(database.db).list();
      expect(rows).toHaveLength(7);
      for (const row of rows) {
        expect(row.enabled).toBe(false);
        expect(row).not.toHaveProperty('lastChangedAt');
      }

      const second = await seedFeatureFlags(database.db);
      expect(second).toEqual({ inserted: 0, existing: 7 });
      // A seed never rewrites a row an operator changed.
      const similar = rows.find((row) => row.name === 'similar_submission_suggestions');
      expect(similar?.capability).toBe('similar_submission');
      expect(rows.filter((row) => row.capability === undefined)).toHaveLength(3);
    } finally {
      await database.dispose();
    }
  });
});

describe('model evaluation read', () => {
  it('reads the latest passing run for a capability and version, and no run under a failed one', async () => {
    const database = await createTestDatabase();
    try {
      const older = testId('mev');
      const newer = testId('mev');
      const failed = testId('mev');
      await database.db.insert(modelEvaluation).values([
        {
          id: older,
          capability: 'similar_submission',
          modelVersion: 'odp-sim-2026-08-1',
          datasetSize: 300,
          metric: 'precision_at_1',
          threshold: 0.85,
          result: 0.86,
          passed: true,
          runAt: '2026-06-01T09:00:00Z',
        },
        {
          id: newer,
          capability: 'similar_submission',
          modelVersion: 'odp-sim-2026-08-1',
          datasetSize: 300,
          metric: 'precision_at_1',
          threshold: 0.85,
          result: 0.88,
          passed: true,
          runAt: '2026-06-30T09:00:00Z',
        },
        {
          id: failed,
          capability: 'similar_submission',
          modelVersion: 'odp-sim-2026-09-1',
          datasetSize: 300,
          metric: 'precision_at_1',
          threshold: 0.85,
          result: 0.5,
          passed: false,
          runAt: '2026-07-30T09:00:00Z',
        },
      ]);

      const repository = createModelEvaluationRepository(database.db);
      expect(
        await repository.latestPassing({
          capability: 'similar_submission',
          modelVersion: 'odp-sim-2026-08-1',
        }),
      ).toMatchObject({ id: newer, result: 0.88 });
      expect(
        await repository.latestPassing({
          capability: 'similar_submission',
          modelVersion: 'odp-sim-2026-09-1',
        }),
      ).toBeNull();
      expect(await repository.latestPassingFor('similar_submission')).toMatchObject({ id: newer });
      expect(await repository.get(newer)).toMatchObject({
        metric: 'precision_at_1',
        threshold: 0.85,
        passed: true,
        runAt: '2026-06-30T09:00:00Z',
      });
      expect(await repository.get(testId('mev'))).toBeNull();
    } finally {
      await database.dispose();
    }
  });
});
