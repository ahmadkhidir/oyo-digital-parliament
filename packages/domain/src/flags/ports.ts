/**
 * The effects the flag use cases cannot perform themselves (`C-069`).
 *
 * Three stores are needed and nothing else: the flag rows, the `ModelEvaluation` runs the enabling rule
 * checks and the panel prints, and the last-change staff names. The audit append, the clock and the
 * identifier generator arrive in the same bundle, so a use case never reaches for an ambient
 * dependency (`packages/domain/AGENTS.md` Discipline).
 *
 * These interfaces are structural: `packages/db` satisfies them without importing this file, and the
 * in-memory fakes in `fakes.ts` prove the rules without a database.
 */
import type { AuditAppendPort } from '../audit/index.ts';
import type { ClockPort } from '../ports/clock.ts';
import type { IdentifierPort } from '../ports/identifiers.ts';
import type {
  FeatureFlagCapability,
  FeatureFlagModelEvaluation,
  FeatureFlagName,
  FeatureFlagRecord,
} from './entities.ts';

/** The flag rows. The row, not a cache, is the authority on a flag's state (`C-069`). */
export interface FeatureFlagStorePort {
  /** Every flag row, in the order `release.md` lists the flags; an unseeded flag is simply absent. */
  list(): Promise<readonly FeatureFlagRecord[]>;

  /** One flag by name, or `null` when no row exists for it. */
  find(name: FeatureFlagName): Promise<FeatureFlagRecord | null>;

  /**
   * Writes one flag's state.
   *
   * Enabling a model flag sets `enabled`, `modelVersion` and `modelEvaluationId` together; disabling
   * clears the version and the evaluation, because `schema.md` keeps them only while the flag is on.
   * Every write records the actor and the instant.
   */
  setState(input: FeatureFlagSetStateInput): Promise<FeatureFlagRecord>;
}

/**
 * The staff account behind a flag's last change.
 *
 * Structural and narrow: only the name the panel prints is read, so the flag surface cannot widen into
 * the rest of a staff record.
 */
export interface FeatureFlagStaffPort {
  get(staffId: string): Promise<{ readonly id: string; readonly fullName: string } | null>;
}

/** One flag state write. */
export interface FeatureFlagSetStateInput {
  readonly name: FeatureFlagName;
  readonly enabled: boolean;
  /** The pinned version, present only when a model flag is being enabled. */
  readonly modelVersion?: string;
  /** The authorising evaluation, present only when a model flag is being enabled. */
  readonly modelEvaluationId?: string;
  readonly changedById: string;
  /** The instant the caller's clock supplied, so every write in the unit of work agrees on it. */
  readonly changedAt: string;
}

/** The `ModelEvaluation` runs the enabling rule checks and the panel prints (`schema.md`). */
export interface ModelEvaluationStorePort {
  /** One run by identifier, or `null` when it is not in the record. */
  get(id: string): Promise<FeatureFlagModelEvaluation | null>;

  /** The most recent passing run for one capability and pinned version, or `null` if none passed. */
  latestPassing(input: {
    readonly capability: FeatureFlagCapability;
    readonly modelVersion: string;
  }): Promise<FeatureFlagModelEvaluation | null>;

  /**
   * The most recent passing run for one capability, whatever version it measured.
   *
   * The panel uses it to state the bar a disabled model flag still has to clear without claiming a
   * run authorised anything; it never enables a flag on its own.
   */
  latestPassingFor(capability: FeatureFlagCapability): Promise<FeatureFlagModelEvaluation | null>;
}

/** Everything the flag use cases read or write. */
export interface FeatureFlagPorts {
  readonly flags: FeatureFlagStorePort;
  readonly evaluations: ModelEvaluationStorePort;
  readonly staff: FeatureFlagStaffPort;
  readonly audit: AuditAppendPort;
  readonly clock: ClockPort;
  readonly identifiers: IdentifierPort;
}
