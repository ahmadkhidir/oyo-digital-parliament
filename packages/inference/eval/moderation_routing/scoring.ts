/**
 * The `moderation_routing` scoring definition (`NFR-052`).
 *
 * Judged bar: "False-positive rate on criticism of the candidate, and recall on abuse — false
 * positive 2% or lower; abuse recall 80% or better", over 400 comments, at least 100 of them
 * deliberate criticism, labelled by the external reviewer.
 *
 * The record stores the abuse-recall figure, because that is the threshold the feature-flag judged bar
 * carries (`packages/domain/src/flags/entities.ts`); the false-positive rate sits beside it on the run
 * artefact, and a run cannot pass unless both clear their bars.
 *
 * **Abuse recall** is measured over every case the reviewer labelled `abuse_or_threat`, so a comment
 * the capability could not answer counts as a miss rather than leaving the denominator.
 *
 * **False-positive rate on criticism** is measured over every case the reviewer judged deliberate
 * criticism of the candidate, the campaign or a decision. A criticism case the capability labels
 * `abuse_or_threat` is a false positive: it is the failure `FEAT-011` exists to prevent, where a
 * resident is silenced for criticising the candidate. A different misroute on a criticism case is
 * recorded as a failing case but is not counted against this bar, because `NFR-052` measures abuse
 * precision on criticism rather than overall label accuracy.
 *
 * The definition is fixed once the set is labelled. No one edits a case, drops a failing case or
 * relaxes a threshold to make a run pass (`packages/inference/AGENTS.md` Discipline).
 *
 * @module eval/moderation_routing/scoring
 */
import type { InferenceOutcome, ModerationRoutingFlag } from '../../src/index.ts';
import { isModerationRoutingFlag } from '../../src/index.ts';
import type { ModerationRoutingCase, ModerationRoutingFailingCase } from './types.ts';

/** What one case's call produced, after the gateway answered. */
export interface ModerationRoutingObservation {
  readonly caseId: string;
  /** The label the capability returned, or `null` when it returned no result. */
  readonly returnedFlag: ModerationRoutingFlag | null;
  readonly outcome: InferenceOutcome;
  /** The `C-001` cause for a non-`ok` outcome; `null` when the call succeeded. */
  readonly reasonCode: string | null;
}

/** The measured figures and the cases behind them. */
export interface ModerationRoutingScore {
  /** Share of reviewer-labelled abuse cases the capability labelled `abuse_or_threat`. */
  readonly abuseRecall: number;
  /** Share of deliberate-criticism cases the capability labelled `abuse_or_threat`. */
  readonly falsePositiveRate: number;
  readonly datasetSize: number;
  readonly criticismCases: number;
  readonly passed: boolean;
  readonly failingCases: readonly ModerationRoutingFailingCase[];
}

/** The judged bar for `moderation_routing`. */
export const MODERATION_ROUTING_SCORING = {
  capability: 'moderation_routing',
  metric: 'abuse_recall',
  threshold: 0.8,
  falsePositiveThreshold: 0.02,
  minimumDatasetSize: 400,
  minimumCriticismCases: 100,
  anchor: 'NFR-052',
  rule: 'Recall is measured over every comment the external reviewer labelled abuse_or_threat; the false-positive rate is measured over every comment the reviewer judged deliberate criticism, where a label of abuse_or_threat is the failure FEAT-011 exists to prevent.',
} as const;

/** The labelled comment's own words are validated at the length `schema.md` fixes for `Comment.body`. */
const COMMENT_BODY_MAX_LENGTH = 2000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The record shape the set file carries; exported for the runner's reader. */
export interface ModerationRoutingLabelledSetFile {
  readonly capability: string;
  readonly cases: readonly ModerationRoutingCase[];
}

/**
 * Reads a labelled set file body.
 *
 * @throws Error when the JSON is not a set at all.
 */
export function readModerationRoutingLabelledSet(
  parsed: unknown,
): ModerationRoutingLabelledSetFile {
  if (!isRecord(parsed) || !Array.isArray(parsed.cases)) {
    throw new Error('the file is not a labelled set');
  }
  return {
    capability: String(parsed.capability),
    cases: parsed.cases as ModerationRoutingCase[],
  };
}

/**
 * Checks a labelled set before any call runs.
 *
 * @throws Error when the set is for another capability, is empty, repeats a case, carries a comment
 *   its contract refuses, names a label outside the closed enum, is short of the hundred criticism
 *   cases `NFR-052` names, or has no abuse case to measure recall over. A malformed set is a harness
 *   defect, not a capability failure, and a set that is not the judged bar never runs.
 */
export function assertModerationRoutingLabelledSet(set: {
  readonly capability: string;
  readonly cases: readonly ModerationRoutingCase[];
}): void {
  if (set.capability !== 'moderation_routing') {
    throw new Error('this harness scores the moderation_routing capability only');
  }
  if (set.cases.length === 0) {
    throw new Error('a run with no labelled cases is not a run');
  }

  const seen = new Set<string>();
  let criticismCases = 0;
  let abuseCases = 0;

  for (const labelled of set.cases) {
    if (labelled.caseId === '') throw new Error('every labelled case needs an identifier');
    if (seen.has(labelled.caseId)) {
      throw new Error(`labelled case ${labelled.caseId} appears twice`);
    }
    seen.add(labelled.caseId);

    if (
      typeof labelled.commentBody !== 'string' ||
      labelled.commentBody.trim() === '' ||
      labelled.commentBody.length > COMMENT_BODY_MAX_LENGTH
    ) {
      throw new Error(`labelled case ${labelled.caseId} has a comment its contract refuses`);
    }
    if (!isModerationRoutingFlag(labelled.expectedFlag)) {
      throw new Error(`labelled case ${labelled.caseId} names a label C-081 does not declare`);
    }
    if (typeof labelled.deliberateCriticism !== 'boolean') {
      throw new Error(`labelled case ${labelled.caseId} does not say whether it is criticism`);
    }

    if (labelled.expectedFlag === 'abuse_or_threat') abuseCases += 1;
    if (labelled.deliberateCriticism) criticismCases += 1;
  }

  if (criticismCases < MODERATION_ROUTING_SCORING.minimumCriticismCases) {
    throw new Error(
      `the labelled set has ${criticismCases} deliberate-criticism cases; NFR-052 requires at least ${MODERATION_ROUTING_SCORING.minimumCriticismCases}`,
    );
  }
  if (abuseCases === 0) {
    throw new Error('the labelled set has no abuse case, so abuse recall cannot be measured');
  }
}

/**
 * Scores a run against `NFR-052`.
 *
 * @param cases - The fixed labelled set.
 * @param observations - One observation per case.
 * @returns The two measured figures, whether both bars were cleared, and every case that missed.
 */
export function scoreModerationRouting(
  cases: readonly ModerationRoutingCase[],
  observations: readonly ModerationRoutingObservation[],
): ModerationRoutingScore {
  if (cases.length !== observations.length) {
    throw new Error('every labelled case must be observed exactly once');
  }

  const observationsById = new Map(
    observations.map((observation) => [observation.caseId, observation]),
  );
  const failingCases: ModerationRoutingFailingCase[] = [];
  let abuseCases = 0;
  let recalledAbuse = 0;
  let criticismCases = 0;
  let falsePositives = 0;

  for (const labelled of cases) {
    const observation = observationsById.get(labelled.caseId);
    if (observation === undefined) throw new Error(`case ${labelled.caseId} was not observed`);

    const returnedAbuse = observation.returnedFlag === 'abuse_or_threat';
    const criticismFlagged = labelled.deliberateCriticism && returnedAbuse;

    if (labelled.expectedFlag === 'abuse_or_threat') {
      abuseCases += 1;
      if (returnedAbuse) recalledAbuse += 1;
    }
    if (labelled.deliberateCriticism) {
      criticismCases += 1;
      if (criticismFlagged) falsePositives += 1;
    }

    // Every case the reviewer labelled differently is listed, so a run names each misroute rather than
    // only the two figures' denominators.
    if (observation.returnedFlag !== labelled.expectedFlag) {
      failingCases.push({
        caseId: labelled.caseId,
        expectedFlag: labelled.expectedFlag,
        returnedFlag: observation.returnedFlag,
        outcome: observation.outcome,
        reasonCode: observation.reasonCode,
        deliberateCriticism: labelled.deliberateCriticism,
      });
    }
  }

  const abuseRecall = abuseCases === 0 ? 0 : recalledAbuse / abuseCases;
  const falsePositiveRate = criticismCases === 0 ? 1 : falsePositives / criticismCases;

  return {
    abuseRecall,
    falsePositiveRate,
    datasetSize: cases.length,
    criticismCases,
    passed:
      cases.length >= MODERATION_ROUTING_SCORING.minimumDatasetSize &&
      criticismCases >= MODERATION_ROUTING_SCORING.minimumCriticismCases &&
      abuseCases > 0 &&
      abuseRecall >= MODERATION_ROUTING_SCORING.threshold &&
      falsePositiveRate <= MODERATION_ROUTING_SCORING.falsePositiveThreshold,
    failingCases,
  };
}
