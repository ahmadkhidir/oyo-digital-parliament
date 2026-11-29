/**
 * The release-flag module (`C-069`, `release.md` Rollout Phases & Feature Flags).
 *
 * It owns the seven flags the campaign ships behind, the rule that a model flag may be enabled only on
 * a passing evaluation at its judged bar, the read the suggestion flow makes before it offers a
 * capability, and the operator panel's read. It never stores a flag in a cache, never decides what a
 * capability means, and never names a resident: a flag row holds a staff actor and nothing about a
 * member.
 */
export {
  FEATURE_FLAG_CAPABILITIES,
  FEATURE_FLAG_DECLARATIONS,
  FEATURE_FLAG_JUDGED_BARS,
  FEATURE_FLAG_NAMES,
  featureFlagFailure,
  type FeatureFlagCapability,
  type FeatureFlagDeclaration,
  type FeatureFlagEvaluationView,
  type FeatureFlagFailure,
  type FeatureFlagFailureCode,
  type FeatureFlagFailureMeta,
  type FeatureFlagFieldReason,
  type FeatureFlagJudgedBar,
  type FeatureFlagModelEvaluation,
  type FeatureFlagName,
  type FeatureFlagRecord,
  type FeatureFlagView,
} from './entities.ts';
export {
  capabilityOf,
  declarationOf,
  evaluationAuthorises,
  evaluationRefusal,
  flagCallerRefusal,
  flagStoreFailure,
  isFeatureFlagCapability,
  isFeatureFlagName,
  isModelFlag,
  judgedBarFor,
  missingEvaluationFailure,
} from './policies.ts';
export type {
  FeatureFlagSetStateInput,
  FeatureFlagPorts,
  FeatureFlagStaffPort,
  FeatureFlagStorePort,
  ModelEvaluationStorePort,
} from './ports.ts';
export { readFeatureFlags } from './use-cases/read-feature-flags.ts';
export { setFeatureFlag } from './use-cases/set-feature-flag.ts';
export {
  isFeatureFlagEnabled,
  readEnabledFeatureFlags,
} from './use-cases/is-feature-flag-enabled.ts';
export type {
  FeatureFlagStateDeps,
  ReadFeatureFlagsDeps,
  ReadFeatureFlagsResult,
  SetFeatureFlagApplied,
  SetFeatureFlagDeps,
  SetFeatureFlagInput,
  SetFeatureFlagResult,
} from './use-cases/types.ts';
export { featureFlagFakes, type FeatureFlagFakes } from './fakes.ts';
