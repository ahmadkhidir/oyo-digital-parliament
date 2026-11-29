/**
 * The flag rules that outlive one call site (`C-069`, `release.md`, `operations.md` Model quality
 * incidents).
 *
 * Three rules decide the whole surface, and each is a pure function so a second caller cannot state it
 * differently:
 *
 * - **The seven flags, and only those.** A name outside `release.md`'s table is refused rather than
 *   created, so a typo cannot become a flag nobody reviews.
 * - **A model flag needs a passing evaluation at the pinned version.** Enabling one without it is a
 *   policy refusal carrying the bar it missed; disabling one never is, because switching a capability
 *   off is the first response to a quality regression.
 * - **Only the operator changes a flag.** Reading a flag's state is the operator's alone as well, so a
 *   member or another staff role is refused rather than shown a flag name.
 */
import type { IdentityCaller } from '../identity/entities.ts';
import {
  FEATURE_FLAG_CAPABILITIES,
  FEATURE_FLAG_DECLARATIONS,
  FEATURE_FLAG_JUDGED_BARS,
  FEATURE_FLAG_NAMES,
  featureFlagFailure,
  type FeatureFlagCapability,
  type FeatureFlagDeclaration,
  type FeatureFlagFailure,
  type FeatureFlagJudgedBar,
  type FeatureFlagModelEvaluation,
  type FeatureFlagName,
} from './entities.ts';

/** Whether a value is one of the seven flags `release.md` declares. */
export function isFeatureFlagName(value: unknown): value is FeatureFlagName {
  return typeof value === 'string' && (FEATURE_FLAG_NAMES as readonly string[]).includes(value);
}

/** Whether a value is one of the four capabilities a model flag gates. */
export function isFeatureFlagCapability(value: unknown): value is FeatureFlagCapability {
  return (
    typeof value === 'string' && (FEATURE_FLAG_CAPABILITIES as readonly string[]).includes(value)
  );
}

/** One flag's declaration: the capability it gates and its kill switch. */
export function declarationOf(name: FeatureFlagName): FeatureFlagDeclaration {
  return FEATURE_FLAG_DECLARATIONS[name];
}

/** The capability a flag gates, or `null` when it gates no model. */
export function capabilityOf(name: FeatureFlagName): FeatureFlagCapability | null {
  return FEATURE_FLAG_DECLARATIONS[name].capability;
}

/** Whether a flag gates a model capability, and is therefore subject to the judged bar. */
export function isModelFlag(name: FeatureFlagName): boolean {
  return FEATURE_FLAG_DECLARATIONS[name].capability !== null;
}

/** The judged bar one capability's evaluation must clear. */
export function judgedBarFor(capability: FeatureFlagCapability): FeatureFlagJudgedBar {
  return FEATURE_FLAG_JUDGED_BARS[capability];
}

/**
 * The refusal a caller who may not read or change a flag receives.
 *
 * `C-069` takes the operator's staff session. A signed-out visitor is `UNAUTHENTICATED` with the
 * sign-in path; a member, or any staff role other than the operator, is `FORBIDDEN_ROLE`. A staff
 * caller whose second factor is not satisfied is refused as well: the console gate is re-checked here
 * rather than trusted from the layout.
 */
export function flagCallerRefusal(caller: IdentityCaller): FeatureFlagFailure | null {
  if (caller.kind === 'public') {
    return featureFlagFailure(
      'UNAUTHENTICATED',
      'STAFF_SESSION_REQUIRED',
      'Sign in as the operator to change a release flag.',
    );
  }
  if (caller.kind === 'member') {
    return featureFlagFailure(
      'FORBIDDEN_ROLE',
      'MEMBER_SESSION_PRESENT',
      'A resident session cannot read or change a release flag.',
    );
  }
  if (caller.role !== 'operator') {
    return featureFlagFailure(
      'FORBIDDEN_ROLE',
      'OPERATOR_REQUIRED',
      'Only the operator changes a release flag.',
    );
  }
  if (!caller.secondFactorEnrolled) {
    return featureFlagFailure(
      'FORBIDDEN_ROLE',
      'SECOND_FACTOR_NOT_ENROLLED',
      'Set up your authenticator before working the console.',
    );
  }
  if (!caller.secondFactorSatisfied) {
    return featureFlagFailure(
      'FORBIDDEN_ROLE',
      'SECOND_FACTOR_REQUIRED',
      'Finish the second factor before working the console.',
    );
  }
  return null;
}

/**
 * Whether a recorded evaluation authorises enabling one model flag.
 *
 * `C-069`: an evaluation authorises an enabling only when it measured the same capability, passed, and
 * reached the bar for that capability. A run that passed against a lower threshold does not authorise
 * the current bar, which is why the result is compared here rather than trusting `passed` alone.
 */
export function evaluationAuthorises(
  evaluation: FeatureFlagModelEvaluation,
  capability: FeatureFlagCapability,
): boolean {
  if (evaluation.capability !== capability) return false;
  if (!evaluation.passed) return false;
  return evaluation.result >= judgedBarFor(capability).threshold;
}

/**
 * The `C-069` policy refusal for an enabling that has no passing evaluation behind it.
 *
 * @param capability - The capability the flag gates; the answer names it and its bar.
 */
export function evaluationRefusal(capability: FeatureFlagCapability): FeatureFlagFailure {
  const bar = judgedBarFor(capability);
  return featureFlagFailure(
    'POLICY_VIOLATION',
    'MODEL_EVALUATION_MISSING_OR_FAILED',
    'This capability has no passing evaluation at its judged bar, so it cannot be turned on.',
    {},
    { requiredThreshold: bar.threshold, capability: bar.capability },
  );
}

/**
 * The validation answer for an enabling whose named evaluation does not exist.
 *
 * A named run that is not in the record is `NOT_FOUND`, not a policy refusal: the operator pointed at
 * something concrete and it is absent, which is a different sentence from "the bar was not cleared".
 */
export function missingEvaluationFailure(): FeatureFlagFailure {
  return featureFlagFailure(
    'NOT_FOUND',
    'MODEL_EVALUATION_NOT_FOUND',
    'That evaluation is not in the record.',
  );
}

/** The refusal an unreadable flag row produces, naming what was not changed. */
export function flagStoreFailure(): FeatureFlagFailure {
  return featureFlagFailure(
    'SERVICE_DEGRADED',
    'FEATURE_FLAG_STORE_UNAVAILABLE',
    'The release flags could not be read, so nothing was changed.',
  );
}

/**
 * An instant in `C-001`'s form.
 *
 * The clock hands back a `Date`; every exchanged instant is RFC 3339 UTC at second precision, so the
 * millisecond part is dropped here rather than in each repository.
 */
export function toIsoSeconds(at: Date): string {
  return at.toISOString().replace(/\.\d{3}Z$/, 'Z');
}
