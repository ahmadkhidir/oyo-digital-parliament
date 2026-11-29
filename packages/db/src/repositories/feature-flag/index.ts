/**
 * The flag module's repositories (`C-069`).
 *
 * Both constructors take the executor the calling use case already holds, so a flag change and its
 * audit record commit with the same client, and the panel's reads share one connection with the rest of
 * the console.
 */
export {
  createFeatureFlagRepository,
  type FeatureFlagRepository,
} from './feature-flag.repository.ts';
export {
  createModelEvaluationRepository,
  type ModelEvaluationRepository,
} from './model-evaluation.repository.ts';
