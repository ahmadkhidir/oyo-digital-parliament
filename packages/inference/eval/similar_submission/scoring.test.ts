/**
 * The stored `similar_submission` scoring definition and scorer (`NFR-050`).
 *
 * `eval/` is the record a reviewer reads; a drift between it and the registered capability is how a
 * threshold gets quietly moved, so the two are asserted equal.
 */
import { describe, expect, it } from 'vitest';

import { similarSubmissionCapability } from '../../src/index.ts';
import {
  assertSimilarSubmissionLabelledSet,
  scoreSimilarSubmissions,
  SIMILAR_SUBMISSION_SCORING,
  type SimilarSubmissionObservation,
} from './scoring.ts';
import type { SimilarSubmissionCase } from './types.ts';

const WARD = 'wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM';
const FIRST = 'sub_01J9Z4P1Q2R3S4T5V6W7X8Y9ZA';
const SECOND = 'sub_01J9Z4Q2R3S4T5V6W7X8Y9ZAB';

const DRAFT =
  'The borehole at Agbowo market has been dry since March and the women selling there buy water from vendors.';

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
    // Exactly one third Yoruba, which is the floor NFR-050 fixes.
    locale: index % 3 === 0 ? 'yo-NG' : 'en-NG',
    ...overrides,
  };
}

function observed(
  caseId: string,
  returnedSubmissionIds: readonly string[],
): SimilarSubmissionObservation {
  return { caseId, returnedSubmissionIds, outcome: 'ok', reasonCode: null };
}

describe('similar_submission scoring definition', () => {
  it('matches the registered capability bar', () => {
    expect(SIMILAR_SUBMISSION_SCORING.capability).toBe(similarSubmissionCapability.name);
    expect(SIMILAR_SUBMISSION_SCORING.metric).toBe(similarSubmissionCapability.metric.id);
    expect(SIMILAR_SUBMISSION_SCORING.threshold).toBe(similarSubmissionCapability.metric.threshold);
    expect(SIMILAR_SUBMISSION_SCORING.minimumDatasetSize).toBe(
      similarSubmissionCapability.metric.minimumDatasetSize,
    );
    expect(SIMILAR_SUBMISSION_SCORING.anchor).toBe(similarSubmissionCapability.metric.anchor);
  });

  it('states the NFR-050 bar', () => {
    expect(SIMILAR_SUBMISSION_SCORING.threshold).toBe(0.85);
    expect(SIMILAR_SUBMISSION_SCORING.recallThreshold).toBe(0.6);
    expect(SIMILAR_SUBMISSION_SCORING.minimumDatasetSize).toBe(300);
    expect(SIMILAR_SUBMISSION_SCORING.minimumYorubaShare).toBeCloseTo(1 / 3);
  });
});

describe('scoreSimilarSubmissions', () => {
  it('measures precision over made suggestions and recall over every marked pair', () => {
    const cases = [
      labelled(1, { expectedSubmissionIds: [FIRST] }),
      labelled(2, { expectedSubmissionIds: [FIRST, SECOND] }),
      labelled(3, { expectedSubmissionIds: [FIRST] }),
    ];
    const score = scoreSimilarSubmissions(cases, [
      observed('case-1', [FIRST]),
      observed('case-2', [FIRST]),
      observed('case-3', []),
    ]);

    expect(score.precision).toBe(1);
    expect(score.recall).toBe(0.5);
    expect(score.datasetSize).toBe(3);
    expect(score.yorubaShare).toBeCloseTo(1 / 3);
    // Three cases are short of the three hundred NFR-050 requires, however high the precision.
    expect(score.passed).toBe(false);
    expect(score.failingCases).toEqual([
      {
        caseId: 'case-2',
        expectedSubmissionIds: [FIRST, SECOND],
        returnedSubmissionIds: [FIRST],
        outcome: 'ok',
        reasonCode: null,
        topRankedCorrect: true,
      },
      {
        caseId: 'case-3',
        expectedSubmissionIds: [FIRST],
        returnedSubmissionIds: [],
        outcome: 'ok',
        reasonCode: null,
        topRankedCorrect: false,
      },
    ]);
  });

  it('counts a wrong top suggestion as imprecise even when the pair was found', () => {
    const cases = [labelled(1, { expectedSubmissionIds: [FIRST] })];
    const score = scoreSimilarSubmissions(cases, [observed('case-1', [SECOND, FIRST])]);

    expect(score.precision).toBe(0);
    expect(score.recall).toBe(1);
    expect(score.failingCases[0]).toMatchObject({ caseId: 'case-1', topRankedCorrect: false });
  });

  it('records a miss for a case the capability could not answer', () => {
    const cases = [labelled(1), labelled(2), labelled(3)];
    const score = scoreSimilarSubmissions(cases, [
      { caseId: 'case-1', returnedSubmissionIds: [], outcome: 'timeout', reasonCode: 'TIMEOUT' },
      {
        caseId: 'case-2',
        returnedSubmissionIds: [],
        outcome: 'disabled',
        reasonCode: 'CAPABILITY_DISABLED',
      },
      {
        caseId: 'case-3',
        returnedSubmissionIds: [],
        outcome: 'error',
        reasonCode: 'MALFORMED_OUTPUT',
      },
    ]);

    expect(score.precision).toBe(0);
    expect(score.recall).toBe(0);
    expect(score.failingCases.map((failing) => failing.reasonCode)).toEqual([
      'TIMEOUT',
      'CAPABILITY_DISABLED',
      'MALFORMED_OUTPUT',
    ]);
  });

  it('passes a full three-hundred-case set that clears both bars', () => {
    const cases = Array.from({ length: 300 }, (_unused, index) => labelled(index + 1));
    const score = scoreSimilarSubmissions(
      cases,
      cases.map((one) => observed(one.caseId, [FIRST])),
    );

    expect(score.datasetSize).toBe(300);
    expect(score.precision).toBe(1);
    expect(score.recall).toBe(1);
    expect(score.yorubaShare).toBeCloseTo(1 / 3);
    expect(score.passed).toBe(true);
    expect(score.failingCases).toHaveLength(0);
  });

  it('fails a full set short of the Yoruba share even at perfect precision and recall', () => {
    const cases = Array.from({ length: 300 }, (_unused, index) =>
      labelled(index + 1, { locale: index < 50 ? 'yo-NG' : 'en-NG' }),
    );
    const score = scoreSimilarSubmissions(
      cases,
      cases.map((one) => observed(one.caseId, [FIRST])),
    );

    expect(score.precision).toBe(1);
    expect(score.recall).toBe(1);
    expect(score.yorubaShare).toBeCloseTo(50 / 300);
    expect(score.passed).toBe(false);
  });

  it('refuses a run whose observations and cases do not pair up', () => {
    expect(() => scoreSimilarSubmissions([labelled(1)], [])).toThrow(/observed exactly once/);
  });
});

describe('assertSimilarSubmissionLabelledSet', () => {
  it('accepts a set that meets the labelling requirements', () => {
    const cases = Array.from({ length: 3 }, (_unused, index) => labelled(index + 1));
    expect(() =>
      assertSimilarSubmissionLabelledSet({ capability: 'similar_submission', cases }),
    ).not.toThrow();
  });

  it('refuses an empty set, a repeated case and a case marking nothing', () => {
    expect(() =>
      assertSimilarSubmissionLabelledSet({ capability: 'similar_submission', cases: [] }),
    ).toThrow(/no labelled cases/);

    const repeated = [labelled(1), labelled(1, { expectedSubmissionIds: [SECOND] })];
    expect(() =>
      assertSimilarSubmissionLabelledSet({ capability: 'similar_submission', cases: repeated }),
    ).toThrow(/appears twice/);

    const unmarked = [labelled(1), { ...labelled(2), expectedSubmissionIds: [] }, labelled(3)];
    expect(() =>
      assertSimilarSubmissionLabelledSet({ capability: 'similar_submission', cases: unmarked }),
    ).toThrow(/marks no submission/);
  });

  it('refuses a set short of the Yoruba share and one for another capability', () => {
    const english = Array.from({ length: 3 }, (_unused, index) =>
      labelled(index + 1, { locale: 'en-NG' }),
    );
    expect(() =>
      assertSimilarSubmissionLabelledSet({ capability: 'similar_submission', cases: english }),
    ).toThrow(/Yoruba/);

    expect(() =>
      assertSimilarSubmissionLabelledSet({ capability: 'ward_candidate', cases: [labelled(1)] }),
    ).toThrow(/similar_submission capability only/);
  });
});
