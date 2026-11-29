/**
 * The `similar_submission` evaluation runner (`NFR-050`, `architecture.md` Evaluation Harness).
 *
 * The gateway is real; only the provider answer is scripted. The run must store the
 * `ModelEvaluation` — sample size, metric, threshold and result — beside the recall figure, and list
 * what failed without repeating a resident's draft.
 */
import { describe, expect, it } from 'vitest';

import { createInferenceGateway, type InferenceGateway } from '../src/index.ts';
import {
  jsonResponse,
  providerBody,
  recordingAudit,
  recordingTelemetry,
  testConfig,
} from './support.ts';
import { runSimilarSubmissionEvaluation } from '../eval/similar_submission/run.ts';
import type {
  SimilarSubmissionCase,
  SimilarSubmissionEvaluationRun,
  SimilarSubmissionEvaluationStore,
} from '../eval/similar_submission/types.ts';

const WARD = 'wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM';
const FIRST = 'sub_01J9Z4P1Q2R3S4T5V6W7X8Y9ZA';

const DRAFT =
  'The borehole at Agbowo market has been dry since March and the women selling there buy water from vendors.';

function memoryStore(): SimilarSubmissionEvaluationStore & {
  readonly runs: SimilarSubmissionEvaluationRun[];
} {
  const runs: SimilarSubmissionEvaluationRun[] = [];
  return {
    runs,
    save: async (run) => {
      runs.push(run);
    },
  };
}

/** A provider that offers the first submission for every draft. */
function similarProvider(): typeof fetch {
  return (async () =>
    jsonResponse(
      providerBody(
        { candidates: [{ submissionId: FIRST, similarityScore: 0.88, rank: 1 }] },
        { units: 1 },
      ),
    )) as unknown as typeof fetch;
}

function gateway(enable = true): InferenceGateway {
  return createInferenceGateway({
    config: testConfig(
      enable ? { featureFlags: { similar_submission_suggestions: true } } : { featureFlags: {} },
    ),
    telemetry: recordingTelemetry(),
    audit: recordingAudit(),
    fetch: similarProvider(),
  });
}

function labelled(
  index: number,
  overrides: Partial<SimilarSubmissionCase> = {},
): SimilarSubmissionCase {
  return {
    caseId: `case-${index}`,
    draftBody: DRAFT,
    wardId: WARD,
    type: 'proposal',
    pillar: 'infrastructure',
    expectedSubmissionIds: [FIRST],
    locale: index % 3 === 0 ? 'yo-NG' : 'en-NG',
    ...overrides,
  };
}

function caseSet(cases: readonly SimilarSubmissionCase[]): {
  readonly capability: string;
  readonly cases: readonly SimilarSubmissionCase[];
} {
  return { capability: 'similar_submission', cases };
}

function run(
  store: SimilarSubmissionEvaluationStore,
  set: ReturnType<typeof caseSet>,
  inference: InferenceGateway = gateway(),
): Promise<SimilarSubmissionEvaluationRun> {
  return runSimilarSubmissionEvaluation(
    {
      gateway: inference,
      store,
      modelVersion: 'odp-sim-test-1',
      newEvaluationId: () => 'mev_01J9ZM1N3P5Q7R9S1T3V5W7XYZ',
      now: () => new Date('2026-11-29T09:14:00.000Z'),
    },
    set,
  );
}

describe('runSimilarSubmissionEvaluation', () => {
  it('stores precision and recall against NFR-050 and lists the failing cases', async () => {
    const store = memoryStore();
    const cases = [
      labelled(1, { expectedSubmissionIds: [FIRST] }),
      labelled(2, { expectedSubmissionIds: ['sub_01J9Z4Q2R3S4T5V6W7X8Y9ZAB'] }),
      labelled(3, { expectedSubmissionIds: [FIRST] }),
    ];

    const result = await run(store, caseSet(cases));

    // Three cases are short of the three hundred NFR-050 requires.
    expect(result.evaluation).toEqual({
      id: 'mev_01J9ZM1N3P5Q7R9S1T3V5W7XYZ',
      capability: 'similar_submission',
      modelVersion: 'odp-sim-test-1',
      datasetSize: 3,
      metric: 'top_suggestion_precision',
      threshold: 0.85,
      result: 2 / 3,
      passed: false,
      runAt: '2026-11-29T09:14:00.000Z',
    });
    expect(result.recall).toBeCloseTo(2 / 3);
    expect(result.yorubaShare).toBeCloseTo(1 / 3);
    expect(result.failingCases).toEqual([
      {
        caseId: 'case-2',
        expectedSubmissionIds: ['sub_01J9Z4Q2R3S4T5V6W7X8Y9ZAB'],
        returnedSubmissionIds: [FIRST],
        outcome: 'ok',
        reasonCode: null,
        topRankedCorrect: false,
      },
    ]);
    expect(store.runs).toHaveLength(1);
    expect(store.runs[0]).toBe(result);
  });

  it('passes a full three-hundred-case set that clears both bars', async () => {
    const store = memoryStore();
    const cases = Array.from({ length: 300 }, (_unused, index) => labelled(index + 1));

    const result = await run(store, caseSet(cases));

    expect(result.evaluation.datasetSize).toBe(300);
    expect(result.evaluation.result).toBe(1);
    expect(result.evaluation.passed).toBe(true);
    expect(result.recall).toBe(1);
    expect(result.yorubaShare).toBeCloseTo(1 / 3);
    expect(result.failingCases).toHaveLength(0);
    expect(store.runs).toHaveLength(1);
  });

  it('records a miss for every case the capability could not answer', async () => {
    const store = memoryStore();
    const cases = [labelled(1), labelled(2), labelled(3)];

    const result = await run(store, caseSet(cases), gateway(false));

    expect(result.evaluation.result).toBe(0);
    expect(result.recall).toBe(0);
    expect(result.failingCases).toHaveLength(3);
    expect(result.failingCases[0]).toEqual({
      caseId: 'case-1',
      expectedSubmissionIds: [FIRST],
      returnedSubmissionIds: [],
      outcome: 'disabled',
      reasonCode: 'CAPABILITY_DISABLED',
      topRankedCorrect: false,
    });
  });

  it('stores no draft text in the run artefact', async () => {
    const store = memoryStore();
    const result = await run(store, caseSet([labelled(1), labelled(2), labelled(3)]));

    const artefact = JSON.stringify(result);
    expect(artefact).not.toContain('Agbowo');
    expect(artefact).not.toContain(DRAFT);
  });

  it('refuses an empty set or one short of the Yoruba share rather than storing a run', async () => {
    const store = memoryStore();

    await expect(run(store, caseSet([]))).rejects.toThrow(/no labelled cases/);

    const english = Array.from({ length: 3 }, (_unused, index) =>
      labelled(index + 1, { locale: 'en-NG' }),
    );
    await expect(run(store, caseSet(english))).rejects.toThrow(/Yoruba/);

    expect(store.runs).toHaveLength(0);
  });
});
