/**
 * The inputs and answers of the flag use cases (`C-069`).
 *
 * Kept apart from the use cases so a caller can name the answer it expects without importing the whole
 * module, and so the use cases can import each other's shapes without a cycle.
 */
import type {
  FeatureFlagCapability,
  FeatureFlagEvaluationView,
  FeatureFlagFailure,
  FeatureFlagName,
  FeatureFlagView,
} from '../entities.ts';
import type { FeatureFlagPorts } from '../ports.ts';

/** The ports the operator panel's read needs. */
export type ReadFeatureFlagsDeps = Pick<FeatureFlagPorts, 'flags' | 'evaluations' | 'staff'>;

/** The panel's read. */
export type ReadFeatureFlagsResult =
  { readonly ok: true; readonly flags: readonly FeatureFlagView[] } | FeatureFlagFailure;

/** The ports a flag change needs. */
export type SetFeatureFlagDeps = Pick<
  FeatureFlagPorts,
  'flags' | 'evaluations' | 'audit' | 'clock' | 'identifiers'
>;

/** The `C-069` request. */
export interface SetFeatureFlagInput {
  /** One of the seven flags `release.md` declares. */
  readonly flag: string;
  /** The state the operator moves the flag to. */
  readonly enabled: boolean;
  /** The `ModelEvaluation` that authorises an enabling of a model flag. */
  readonly modelEvaluationId?: string;
}

/** The `C-069` answer. */
export interface SetFeatureFlagApplied {
  readonly ok: true;
  readonly flag: FeatureFlagName;
  readonly enabled: boolean;
  /** The capability the flag gates; absent on a flag that gates no model. */
  readonly capability?: FeatureFlagCapability;
  /** The pinned version an enabled model flag serves. */
  readonly modelVersion?: string;
  /** The fallback in force while the flag is off (`release.md`). */
  readonly fallback: string;
  /** The evaluation that authorised the enabling, as `C-069` prints it. */
  readonly modelEvaluation?: FeatureFlagEvaluationView;
}

/** The `C-069` answer, or the refusal that stopped the write. */
export type SetFeatureFlagResult = SetFeatureFlagApplied | FeatureFlagFailure;

/** The suggestion flow's read: one flag's live state, and nothing else. */
export type FeatureFlagStateDeps = Pick<FeatureFlagPorts, 'flags'>;
