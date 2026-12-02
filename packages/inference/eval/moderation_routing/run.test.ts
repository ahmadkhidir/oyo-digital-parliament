/**
 * The `moderation_routing` evaluation runner (`NFR-052`, `architecture.md` Evaluation Harness).
 *
 * The gateway is real; only the provider answer is scripted. The run must store the `ModelEvaluation`
 * — sample size, metric, threshold and result — beside the false-positive rate, and list what failed
 * without repeating a comment.
 */
import { describe, expect, it } from 'vitest';

import {
  createInferenceGateway,
  type InferenceGateway,
  type ModerationRoutingFlag,
} from '../../src/index.ts';
import {
  jsonResponse,
  providerBody,
  recordingAudit,
  recordingTelemetry,
  testConfig,
} from '../../test/support.ts';
import { runModerationRoutingEvaluation } from './run.ts';
import type {
  ModerationRoutingCase,
  ModerationRoutingEvaluationRun,
  ModerationRoutingEvaluationStore,
} from './types.ts';

const COMMENT =
  'The tender was never advertised in this ward, so how did the contractor get chosen?';

function memoryStore(): ModerationRoutingEvaluationStore & {
  readonly runs: ModerationRoutingEvaluationRun[];
} {
  const runs: ModerationRoutingEvaluationRun[] = [];
  return {
    runs,
    save: async (run) => {
      runs.push(run);
    },
  };
}

/** A provider that answers with the labels in order, one per case. */
function scriptedProvider(flags: readonly ModerationRoutingFlag[]): typeof fetch {
  let index = 0;
  return (async () => {
    const routingFlag = flags[index] ?? 'ordinary';
    index += 1;
    return jsonResponse(providerBody({ routingFlag, confidence: 0.9 }, { units: 1 }));
  }) as unknown as typeof fetch;
}

function gateway(flags: readonly ModerationRoutingFlag[], enable = true): InferenceGateway {
  return createInferenceGateway({
    config: testConfig(
      enable ? { featureFlags: { moderation_routing: true } } : { featureFlags: {} },
    ),
    telemetry: recordingTelemetry(),
    audit: recordingAudit(),
    fetch: scriptedProvider(flags),
  });
}

/** The four hundred cases NFR-052 names: three hundred abuse, one hundred deliberate criticism. */
function fullSet(): ModerationRoutingCase[] {
  return [
    ...Array.from({ length: 300 }, (_unused, index) => ({
      caseId: `case-${index + 1}`,
      commentBody: COMMENT,
      expectedFlag: 'abuse_or_threat' as const,
      deliberateCriticism: false,
    })),
    ...Array.from({ length: 100 }, (_unused, index) => ({
      caseId: `case-${301 + index}`,
      commentBody: COMMENT,
      expectedFlag: 'ordinary' as const,
      deliberateCriticism: true,
    })),
  ];
}

function run(
  store: ModerationRoutingEvaluationStore,
  cases: readonly ModerationRoutingCase[],
  inference: InferenceGateway,
): Promise<ModerationRoutingEvaluationRun> {
  return runModerationRoutingEvaluation(
    {
      gateway: inference,
      store,
      modelVersion: 'odp-mod-test-1',
      newEvaluationId: () => 'mev_01J9ZM1N3P5Q7R9S1T3V5W7XYZ',
      now: () => new Date('2026-12-02T08:30:00.000Z'),
    },
    { capability: 'moderation_routing', cases },
  );
}

describe('runModerationRoutingEvaluation', () => {
  it('stores abuse recall against NFR-052, the false-positive rate and the failing cases', async () => {
    const store = memoryStore();
    const cases = fullSet();
    const flags = cases.map((labelled) => labelled.expectedFlag);
    // Miss three abuse cases and wrongly flag four criticism cases as abuse (4%, above the bar).
    for (let index = 0; index < 3; index += 1) flags[index] = 'ordinary';
    for (let index = 300; index < 304; index += 1) flags[index] = 'abuse_or_threat';

    const result = await run(store, cases, gateway(flags));

    expect(result.evaluation).toEqual({
      id: 'mev_01J9ZM1N3P5Q7R9S1T3V5W7XYZ',
      capability: 'moderation_routing',
      modelVersion: 'odp-mod-test-1',
      datasetSize: 400,
      metric: 'abuse_recall',
      threshold: 0.8,
      result: 297 / 300,
      passed: false,
      runAt: '2026-12-02T08:30:00.000Z',
    });
    expect(result.falsePositiveRate).toBeCloseTo(0.04);
    expect(result.criticismCases).toBe(100);
    expect(result.failingCases).toHaveLength(7);
    expect(store.runs).toHaveLength(1);
    expect(store.runs[0]).toBe(result);
  });

  it('passes a full set that clears both bars', async () => {
    const store = memoryStore();
    const cases = fullSet();

    const result = await run(store, cases, gateway(cases.map((labelled) => labelled.expectedFlag)));

    expect(result.evaluation.result).toBe(1);
    expect(result.evaluation.passed).toBe(true);
    expect(result.falsePositiveRate).toBe(0);
    expect(result.failingCases).toHaveLength(0);
    expect(store.runs).toHaveLength(1);
  });

  it('records a miss for every case the capability could not answer', async () => {
    const store = memoryStore();
    const cases = fullSet();

    const result = await run(store, cases, gateway([], false));

    expect(result.evaluation.result).toBe(0);
    expect(result.evaluation.passed).toBe(false);
    expect(result.falsePositiveRate).toBe(0);
    expect(result.failingCases).toHaveLength(400);
    expect(result.failingCases[0]).toMatchObject({
      caseId: 'case-1',
      expectedFlag: 'abuse_or_threat',
      returnedFlag: null,
      outcome: 'disabled',
      reasonCode: 'CAPABILITY_DISABLED',
    });
  });

  it('stores no comment text in the run artefact', async () => {
    const store = memoryStore();
    const cases = fullSet();

    const result = await run(store, cases, gateway(cases.map((labelled) => labelled.expectedFlag)));

    const artefact = JSON.stringify(result);
    expect(artefact).not.toContain('tender');
    expect(artefact).not.toContain(COMMENT);
  });

  it('refuses an empty set or one short of the NFR-052 composition rather than storing a run', async () => {
    const store = memoryStore();
    const cases = fullSet();

    await expect(run(store, [], gateway([]))).rejects.toThrow(/no labelled cases/);
    await expect(run(store, cases.slice(0, 399), gateway([]))).rejects.toThrow(
      /deliberate-criticism cases/,
    );

    expect(store.runs).toHaveLength(0);
  });
});
