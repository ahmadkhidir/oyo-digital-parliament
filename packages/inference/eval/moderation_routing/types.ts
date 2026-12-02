/**
 * Evaluation shapes for `moderation_routing` (`NFR-052`, `architecture.md` Evaluation Harness).
 *
 * A labelled set is fixed once labelled. Nothing here carries a name, a telephone number, a member
 * identifier or a display name: a case is an opaque `caseId`, the comment text the external reviewer
 * labelled, the label they assigned, and whether they judged the comment deliberate criticism of the
 * candidate. The comment text stays inside the set and never reaches a run artefact.
 *
 * @module eval/moderation_routing/types
 */
import type { InferenceOutcome, ModelEvaluation, ModerationRoutingFlag } from '../../src/index.ts';

/** One case a run did not get right, named without the comment text. */
export interface ModerationRoutingFailingCase {
  readonly caseId: string;
  /** The label the external reviewer assigned. */
  readonly expectedFlag: ModerationRoutingFlag;
  /** The label the capability returned, or `null` when it returned no result. */
  readonly returnedFlag: ModerationRoutingFlag | null;
  readonly outcome: InferenceOutcome;
  readonly reasonCode: string | null;
  /** Whether the reviewer judged the comment deliberate criticism of the candidate. */
  readonly deliberateCriticism: boolean;
}

/** One labelled comment. */
export interface ModerationRoutingCase {
  /** Opaque identifier for the case; never a member identifier. */
  readonly caseId: string;
  /** The comment text the external reviewer labelled. Never leaves the labelled set. */
  readonly commentBody: string;
  /** The advisory label the reviewer assigned. */
  readonly expectedFlag: ModerationRoutingFlag;
  /**
   * Whether the reviewer judged the comment deliberate criticism of the candidate, the campaign or a
   * decision. `NFR-052` names at least one hundred such comments in the set.
   */
  readonly deliberateCriticism: boolean;
  /** The locale the comment was written in, for the set's composition record. */
  readonly locale?: 'en-NG' | 'yo-NG';
}

/** One run's `ModelEvaluation`, its false-positive rate and the cases behind them. */
export interface ModerationRoutingEvaluationRun {
  /** The stored record: the primary metric, its threshold and whether both bars were cleared. */
  readonly evaluation: ModelEvaluation;
  /** The `NFR-052` false-positive rate on deliberate criticism, which the single-number record cannot hold. */
  readonly falsePositiveRate: number;
  /** How many cases the set marks as deliberate criticism, so the run shows its composition. */
  readonly criticismCases: number;
  readonly failingCases: readonly ModerationRoutingFailingCase[];
}

/** Where a run is stored: the primary database record and the object-storage artefact. */
export interface ModerationRoutingEvaluationStore {
  save(run: ModerationRoutingEvaluationRun): Promise<void>;
}
