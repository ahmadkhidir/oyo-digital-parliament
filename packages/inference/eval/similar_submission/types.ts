/**
 * Evaluation shapes for `similar_submission` (`NFR-050`, `architecture.md` Evaluation Harness).
 *
 * A labelled set is fixed once labelled. Nothing here carries a name, a telephone number or a member
 * identifier: a case is an opaque `caseId`, the draft body the labellers compared, the ward, and the
 * submissions two staff and the external reviewer marked as the same ask.
 *
 * @module eval/similar_submission/types
 */
import type {
  InferenceOutcome,
  ManifestoPillar,
  ModelEvaluation,
  SubmissionType,
} from '../../src/index.ts';

/** One case a run did not get right, named without the draft text. */
export interface SimilarSubmissionFailingCase {
  readonly caseId: string;
  /** The submissions the labellers marked as the same ask. */
  readonly expectedSubmissionIds: readonly string[];
  /** The submissions the capability offered, in rank order. */
  readonly returnedSubmissionIds: readonly string[];
  readonly outcome: InferenceOutcome;
  readonly reasonCode: string | null;
  /** Whether the first offered submission was one the labellers marked. */
  readonly topRankedCorrect: boolean;
}

/** One labelled pair: a draft, and the existing submissions the labellers marked as similar. */
export interface SimilarSubmissionCase {
  /** Opaque identifier for the case; never a member identifier. */
  readonly caseId: string;
  /** The draft text the labellers compared. Never leaves the labelled set. */
  readonly draftBody: string;
  /** The ward the draft belongs to; `C-079` compares only within it. */
  readonly wardId: string;
  readonly type: SubmissionType;
  readonly pillar: ManifestoPillar;
  /** The submissions marked as the same ask, best match first. Never empty. */
  readonly expectedSubmissionIds: readonly string[];
  /** The locale the draft was written in; `NFR-050` requires at least a third in Yoruba. */
  readonly locale: 'en-NG' | 'yo-NG';
}

/** One run's `ModelEvaluation`, its recall figure and the cases behind them. */
export interface SimilarSubmissionEvaluationRun {
  /** The stored record: the primary metric, its threshold and whether both bars were cleared. */
  readonly evaluation: ModelEvaluation;
  /** The `NFR-050` recall figure, which the single-number record cannot hold. */
  readonly recall: number;
  /** The Yoruba share of the set, recorded so the run shows the set met its composition bar. */
  readonly yorubaShare: number;
  readonly failingCases: readonly SimilarSubmissionFailingCase[];
}

/** Where a run is stored: the primary database record and the object-storage artefact. */
export interface SimilarSubmissionEvaluationStore {
  save(run: SimilarSubmissionEvaluationRun): Promise<void>;
}
