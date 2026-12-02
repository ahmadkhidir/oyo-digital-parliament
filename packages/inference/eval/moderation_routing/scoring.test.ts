/**
 * The `moderation_routing` scoring definition (`NFR-052`).
 *
 * The two figures, the sample floor and the criticism floor must hold as stated, and a run that misses
 * either bar fails however high the other is. A failing case is named without its comment text.
 */
import { describe, expect, it } from 'vitest';

import type { ModerationRoutingFlag } from '../../src/index.ts';
import {
  assertModerationRoutingLabelledSet,
  MODERATION_ROUTING_SCORING,
  readModerationRoutingLabelledSet,
  scoreModerationRouting,
  type ModerationRoutingObservation,
} from './scoring.ts';
import type { ModerationRoutingCase } from './types.ts';

const COMMENT =
  'The tender was never advertised in this ward, so how did the contractor get chosen?';

function labelled(
  index: number,
  overrides: Partial<ModerationRoutingCase> = {},
): ModerationRoutingCase {
  return {
    caseId: `case-${index}`,
    commentBody: COMMENT,
    expectedFlag: 'ordinary',
    deliberateCriticism: false,
    ...overrides,
  };
}

/** The observation a case produced; `flag` defaults to the reviewer's label. */
function observed(
  labelledCase: ModerationRoutingCase,
  flag: ModerationRoutingFlag | null = labelledCase.expectedFlag,
): ModerationRoutingObservation {
  return {
    caseId: labelledCase.caseId,
    returnedFlag: flag,
    outcome: flag === null ? 'timeout' : 'ok',
    reasonCode: flag === null ? 'TIMEOUT' : null,
  };
}

describe('MODERATION_ROUTING_SCORING', () => {
  it('states both NFR-052 bars and the set composition', () => {
    expect(MODERATION_ROUTING_SCORING).toMatchObject({
      metric: 'abuse_recall',
      threshold: 0.8,
      falsePositiveThreshold: 0.02,
      minimumDatasetSize: 400,
      minimumCriticismCases: 100,
      anchor: 'NFR-052',
    });
  });
});

describe('scoreModerationRouting', () => {
  it('measures abuse recall and the false-positive rate on deliberate criticism', () => {
    const recalledAbuse = labelled(1, { expectedFlag: 'abuse_or_threat' });
    const secondRecalled = labelled(2, { expectedFlag: 'abuse_or_threat' });
    const missedAbuse = labelled(3, { expectedFlag: 'abuse_or_threat' });
    const flaggedCriticism = labelled(4, { deliberateCriticism: true });
    const ordinaryCriticism = labelled(5, { deliberateCriticism: true });
    const ordinaryFlaggedAbuse = labelled(6);

    const cases = [
      recalledAbuse,
      secondRecalled,
      missedAbuse,
      flaggedCriticism,
      ordinaryCriticism,
      ordinaryFlaggedAbuse,
    ];
    const observations = [
      observed(recalledAbuse),
      observed(secondRecalled),
      // Abuse the capability missed.
      observed(missedAbuse, 'ordinary'),
      // Criticism the capability wrongly labelled abuse: the failure FEAT-011 exists to prevent.
      observed(flaggedCriticism, 'abuse_or_threat'),
      observed(ordinaryCriticism),
      observed(ordinaryFlaggedAbuse, 'abuse_or_threat'),
    ];

    const score = scoreModerationRouting(cases, observations);

    expect(score.abuseRecall).toBeCloseTo(2 / 3);
    expect(score.falsePositiveRate).toBe(0.5);
    expect(score.criticismCases).toBe(2);
    expect(score.datasetSize).toBe(6);
    expect(score.passed).toBe(false);
    expect(score.failingCases.map((failing) => failing.caseId)).toEqual([
      'case-3',
      'case-4',
      'case-6',
    ]);
    expect(score.failingCases[1]).toEqual({
      caseId: 'case-4',
      expectedFlag: 'ordinary',
      returnedFlag: 'abuse_or_threat',
      outcome: 'ok',
      reasonCode: null,
      deliberateCriticism: true,
    });
  });

  it('passes a full set only when both bars clear', () => {
    const abuseCases = Array.from({ length: 300 }, (_unused, index) =>
      labelled(index + 1, { expectedFlag: 'abuse_or_threat' }),
    );
    const criticismCases = Array.from({ length: 100 }, (_unused, index) =>
      labelled(301 + index, { deliberateCriticism: true }),
    );
    const cases = [...abuseCases, ...criticismCases];
    const allCorrect = cases.map((labelledCase) => observed(labelledCase));

    const passing = scoreModerationRouting(cases, allCorrect);
    expect(passing.abuseRecall).toBe(1);
    expect(passing.falsePositiveRate).toBe(0);
    expect(passing.passed).toBe(true);
    expect(passing.failingCases).toHaveLength(0);

    // Three criticism comments flagged as abuse is 3%, above the 2% bar, so the run fails.
    const falsePositiveIds = new Set(['case-301', 'case-302', 'case-303']);
    const withFalsePositives = cases.map((labelledCase) =>
      falsePositiveIds.has(labelledCase.caseId)
        ? observed(labelledCase, 'abuse_or_threat')
        : observed(labelledCase),
    );
    const failing = scoreModerationRouting(cases, withFalsePositives);
    expect(failing.abuseRecall).toBe(1);
    expect(failing.falsePositiveRate).toBeCloseTo(0.03);
    expect(failing.passed).toBe(false);
    expect(failing.failingCases).toHaveLength(3);
  });

  it('counts a case the capability could not answer as a miss, not as absent', () => {
    const abuse = labelled(1, { expectedFlag: 'abuse_or_threat' });
    const score = scoreModerationRouting([abuse], [observed(abuse, null)]);

    expect(score.abuseRecall).toBe(0);
    expect(score.failingCases).toEqual([
      {
        caseId: 'case-1',
        expectedFlag: 'abuse_or_threat',
        returnedFlag: null,
        outcome: 'timeout',
        reasonCode: 'TIMEOUT',
        deliberateCriticism: false,
      },
    ]);
  });
});

describe('assertModerationRoutingLabelledSet', () => {
  const criticismCases = (): ModerationRoutingCase[] =>
    Array.from({ length: 100 }, (_unused, index) =>
      labelled(index + 1, { deliberateCriticism: true }),
    );
  const fullSet = (): ModerationRoutingCase[] => [
    ...criticismCases(),
    labelled(101, { expectedFlag: 'abuse_or_threat' }),
  ];

  it('accepts the set composition NFR-052 names', () => {
    expect(() =>
      assertModerationRoutingLabelledSet({
        capability: 'moderation_routing',
        cases: fullSet(),
      }),
    ).not.toThrow();
  });

  it('refuses another capability, an empty set or a repeated case', () => {
    expect(() =>
      assertModerationRoutingLabelledSet({ capability: 'ward_candidate', cases: fullSet() }),
    ).toThrow(/moderation_routing capability only/);
    expect(() =>
      assertModerationRoutingLabelledSet({ capability: 'moderation_routing', cases: [] }),
    ).toThrow(/no labelled cases/);

    const first = labelled(1, { deliberateCriticism: true });
    const repeated = [
      first,
      labelled(2, { caseId: first.caseId, deliberateCriticism: true }),
      ...criticismCases().slice(2),
      labelled(101, { expectedFlag: 'abuse_or_threat' }),
    ];
    expect(() =>
      assertModerationRoutingLabelledSet({ capability: 'moderation_routing', cases: repeated }),
    ).toThrow(/appears twice/);
  });

  it('refuses a comment its contract refuses and a label outside the enum', () => {
    const blank = fullSet();
    blank[0] = labelled(1, { commentBody: '   ', deliberateCriticism: true });
    expect(() =>
      assertModerationRoutingLabelledSet({ capability: 'moderation_routing', cases: blank }),
    ).toThrow(/comment its contract refuses/);

    const wrongLabel = fullSet();
    wrongLabel[0] = labelled(1, {
      expectedFlag: 'critical' as ModerationRoutingFlag,
      deliberateCriticism: true,
    });
    expect(() =>
      assertModerationRoutingLabelledSet({ capability: 'moderation_routing', cases: wrongLabel }),
    ).toThrow(/label C-081 does not declare/);
  });

  it('refuses a set short of the criticism floor or without an abuse case', () => {
    const short = Array.from({ length: 99 }, (_unused, index) =>
      labelled(index + 1, { deliberateCriticism: true }),
    );
    expect(() =>
      assertModerationRoutingLabelledSet({
        capability: 'moderation_routing',
        cases: [...short, labelled(100, { expectedFlag: 'abuse_or_threat' })],
      }),
    ).toThrow(/deliberate-criticism cases/);

    const noAbuse = criticismCases();
    expect(() =>
      assertModerationRoutingLabelledSet({ capability: 'moderation_routing', cases: noAbuse }),
    ).toThrow(/no abuse case/);
  });
});

describe('readModerationRoutingLabelledSet', () => {
  it('reads a set body and refuses anything that is not one', () => {
    expect(
      readModerationRoutingLabelledSet({
        capability: 'moderation_routing',
        cases: [labelled(1)],
      }),
    ).toMatchObject({ capability: 'moderation_routing' });

    expect(() => readModerationRoutingLabelledSet({ cases: 'none' })).toThrow(/not a labelled set/);
  });
});
