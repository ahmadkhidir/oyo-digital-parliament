/**
 * The release flag's domain types (`schema.md` FeatureFlag, `release.md` Rollout Phases & Feature
 * Flags, `C-069`).
 *
 * Field names and enum spellings mirror `schema.md` verbatim. Two things the schema leaves to the
 * specification live here as declarations rather than as stored state:
 *
 * - the capability each flag gates, which `schema.md` fixes by name;
 * - the deterministic fallback in force while the flag is off, which `C-069` reports on the answer and
 *   which `release.md` names as that flag's kill switch.
 *
 * The judged bar each capability must clear (`NFR-050` to `NFR-053`) is declared here too, because the
 * flag rule is what consults it: enabling a model flag requires a `ModelEvaluation` at or above the
 * bar for that capability, and the operator panel states the threshold when no run has passed yet.
 */

/** The eight flags `release.md` declares, in the order that file lists them. */
export const FEATURE_FLAG_NAMES = [
  'ward_candidate_suggestions',
  'similar_submission_suggestions',
  'moderation_routing',
  'assisted_intake',
  'evidence_attachments',
  'budget_line_extraction',
  'report_card_workbench',
  'session_reservations',
] as const;

/** One of the eight release flags. A name is never reused for a different flag. */
export type FeatureFlagName = (typeof FEATURE_FLAG_NAMES)[number];

/** The four model capabilities a flag may gate (`schema.md` FeatureFlag `capability`). */
export const FEATURE_FLAG_CAPABILITIES = [
  'ward_candidate',
  'similar_submission',
  'moderation_routing',
  'budget_line_extraction',
] as const;

/** One of the four capabilities a model flag gates. */
export type FeatureFlagCapability = (typeof FEATURE_FLAG_CAPABILITIES)[number];

/** How one flag's model side is declared: the capability it gates and its kill switch. */
export interface FeatureFlagDeclaration {
  /** The capability the flag gates, or `null` on a flag that gates no model. */
  readonly capability: FeatureFlagCapability | null;
  /**
   * The behaviour that applies while the flag is off, exactly as `release.md` sets that flag's kill
   * switch. Reported on the `C-069` answer; it is not stored state.
   */
  readonly fallback: string;
}

/**
 * Every flag's declaration.
 *
 * The four model flags each gate one capability; `assisted_intake`, `evidence_attachments`,
 * `report_card_workbench` and `session_reservations` gate none, so they are shown with their state and
 * their fallback only.
 */
export const FEATURE_FLAG_DECLARATIONS: Readonly<Record<FeatureFlagName, FeatureFlagDeclaration>> =
  {
    ward_candidate_suggestions: {
      capability: 'ward_candidate',
      fallback: 'Alias and exact matching only; the review queue absorbs the rest',
    },
    similar_submission_suggestions: {
      capability: 'similar_submission',
      fallback: 'Exact string matching; submissions publish with no suggestion',
    },
    moderation_routing: {
      capability: 'moderation_routing',
      fallback: 'Chronological moderation queue; moderators read everything in order',
    },
    assisted_intake: {
      capability: null,
      fallback: 'Intake stops; residents register themselves',
    },
    evidence_attachments: {
      capability: null,
      fallback:
        'Attachments stop being accepted and no unscanned media publishes; existing media stays with its submission',
    },
    budget_line_extraction: {
      capability: 'budget_line_extraction',
      fallback: 'Manual reconciliation; commitments show as unmatched',
    },
    report_card_workbench: {
      capability: null,
      fallback: 'The previous published card remains readable; no new card is published',
    },
    session_reservations: {
      capability: null,
      fallback: 'Session details publish without reservation; attendance is open',
    },
  };

/** The judged bar one capability's evaluation must clear (`NFR-050` to `NFR-053`). */
export interface FeatureFlagJudgedBar {
  readonly capability: FeatureFlagCapability;
  /**
   * The threshold the measured result must clear. The metric's own name is not repeated here: it is a
   * property of the pinned capability and travels on the `ModelEvaluation` the panel prints.
   */
  readonly threshold: number;
  /** The `NFR-###` the bar comes from. */
  readonly anchor: string;
}

/**
 * The judged bar for each capability, from `nfr.md`.
 *
 * `NFR-050` and `NFR-052` each measure two figures; the threshold recorded here is the one the
 * `ModelEvaluation` stores, and a run cannot pass unless it clears it. `NFR-051` and `NFR-053` are a
 * single figure each.
 */
export const FEATURE_FLAG_JUDGED_BARS: Readonly<
  Record<FeatureFlagCapability, FeatureFlagJudgedBar>
> = {
  similar_submission: { capability: 'similar_submission', threshold: 0.85, anchor: 'NFR-050' },
  ward_candidate: { capability: 'ward_candidate', threshold: 0.7, anchor: 'NFR-051' },
  moderation_routing: { capability: 'moderation_routing', threshold: 0.8, anchor: 'NFR-052' },
  budget_line_extraction: {
    capability: 'budget_line_extraction',
    threshold: 0.9,
    anchor: 'NFR-053',
  },
};

/**
 * One stored flag row (`schema.md` FeatureFlag).
 *
 * The pinned version and the authorising evaluation are present only while a model flag is on, and
 * the last-change pair is absent while the flag is still in its launch state.
 */
export interface FeatureFlagRecord {
  readonly id: string;
  readonly name: FeatureFlagName;
  readonly enabled: boolean;
  readonly capability?: FeatureFlagCapability;
  readonly modelVersion?: string;
  readonly modelEvaluationId?: string;
  readonly lastChangedById?: string;
  readonly lastChangedAt?: string;
}

/** The evaluation fields `C-069` prints against a flag, and the ones the enabling rule checks. */
export interface FeatureFlagModelEvaluation {
  readonly id: string;
  readonly capability: FeatureFlagCapability;
  readonly modelVersion: string;
  readonly metric: string;
  readonly threshold: number;
  readonly result: number;
  readonly passed: boolean;
  readonly runAt: string;
}

/** Why a flag operation was refused, in the shape the web layer wraps into the `C-001` envelope. */
export type FeatureFlagFailureCode =
  | 'VALIDATION_FAILED'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN_ROLE'
  | 'NOT_FOUND'
  | 'POLICY_VIOLATION'
  | 'SERVICE_DEGRADED';

/** A field-level reason token from the frozen `C-001` set. */
export type FeatureFlagFieldReason =
  | 'REQUIRED'
  | 'PATTERN_MISMATCH'
  | 'OUT_OF_BAND'
  | 'TOO_SHORT'
  | 'TOO_LONG'
  | 'ENUM_MISMATCH'
  | 'IMMUTABLE'
  | 'ALREADY_SET'
  | 'UNKNOWN_FIELD';

/** The metadata `C-069` prints with a refused enabling. */
export interface FeatureFlagFailureMeta {
  /** `C-069`: the judged bar the missing or failed evaluation had to clear. */
  readonly requiredThreshold?: number;
  /** `C-069`: the capability that bar belongs to. */
  readonly capability?: FeatureFlagCapability;
}

/** A refused flag operation. */
export interface FeatureFlagFailure {
  readonly ok: false;
  readonly code: FeatureFlagFailureCode;
  /** Stable upper-snake token naming the specific reason. */
  readonly cause: string;
  /** One sentence for the operator; never echoes a refused value back. */
  readonly message: string;
  readonly fields: Readonly<Record<string, FeatureFlagFieldReason>>;
  readonly meta?: FeatureFlagFailureMeta;
}

/** Builds a refusal. Kept beside the shapes so every use case reports the same parts. */
export function featureFlagFailure(
  code: FeatureFlagFailureCode,
  cause: string,
  message: string,
  fields: Readonly<Record<string, FeatureFlagFieldReason>> = {},
  meta?: FeatureFlagFailureMeta,
): FeatureFlagFailure {
  return meta === undefined
    ? { ok: false, code, cause, message, fields }
    : { ok: false, code, cause, message, fields, meta };
}

/** One flag as the operator panel renders it, with everything `C-069` reports beside its state. */
export interface FeatureFlagView {
  readonly id: string;
  readonly name: FeatureFlagName;
  readonly enabled: boolean;
  /** The capability the flag gates; absent on a flag that gates no model. */
  readonly capability?: FeatureFlagCapability;
  /** The pinned version, present only while a model flag is on. */
  readonly modelVersion?: string;
  /** The fallback in force while the flag is off (`release.md`). */
  readonly fallback: string;
  /** The evaluation that authorised the current enabling, or the last passing run for the bar. */
  readonly modelEvaluation?: FeatureFlagEvaluationView;
  /**
   * The judged bar a model flag still has to clear. Present on a model flag that is off, so the panel
   * can state the threshold when no passing run exists (`NFR-050` to `NFR-053`).
   */
  readonly judgedBar?: FeatureFlagJudgedBar;
  /** The staff member who last changed the flag and when; absent in the launch state. */
  readonly lastChangedBy?: {
    readonly staffId: string;
    readonly fullName: string;
  };
  readonly lastChangedAt?: string;
  /**
   * Set when a model flag reads as on but its authorising evaluation is missing. The panel renders
   * that as an error naming the gap rather than as a flag on (`screens/26-admin-home.md`).
   */
  readonly brokenAuthorisation?: boolean;
}

/** The evaluation as the panel prints it: metric, threshold, result, pass and run date. */
export interface FeatureFlagEvaluationView {
  readonly id: string;
  readonly metric: string;
  readonly threshold: number;
  readonly result: number;
  readonly passed: boolean;
  readonly runAt: string;
}
