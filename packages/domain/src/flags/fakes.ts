/**
 * In-memory ports for the flag tests. Test-only: the barrel exports the factory so a flow test in
 * another module can build a flag store without a database.
 *
 * The fakes keep the adapter's rules: one row per name, an enabling that records the pinned version and
 * the authorising run together, and a disabling that clears them both, exactly as `schema.md` requires.
 */
import type { AuditEventRecord, AuditAppendPort } from '../audit/index.ts';
import {
  FEATURE_FLAG_DECLARATIONS,
  FEATURE_FLAG_NAMES,
  type FeatureFlagModelEvaluation,
  type FeatureFlagName,
  type FeatureFlagRecord,
} from './entities.ts';
import type { FeatureFlagPorts, FeatureFlagSetStateInput } from './ports.ts';

/** The fixed instant every fake answers with (`C-001` form). */
export const FAKE_FLAG_NOW = '2026-11-22T12:00:00Z';

/** One named staff account the fake resolves last-change lines against. */
export const FAKE_OPERATOR = { id: 'stf_OPERATOR', fullName: 'B. Adeyemi' };

/** What a test passes in. */
export interface FeatureFlagHarnessOptions {
  /** Rows to start from; absent means the eight seeded flags, all off. */
  readonly flags?: readonly FeatureFlagRecord[];
  readonly evaluations?: readonly FeatureFlagModelEvaluation[];
  readonly auditUnavailable?: boolean;
  readonly storeUnavailable?: boolean;
  readonly now?: string;
}

/** The live state a test may inspect after a use case runs. */
export interface FeatureFlagFakes {
  readonly ports: FeatureFlagPorts;
  readonly flags: FeatureFlagRecord[];
  readonly audit: AuditEventRecord[];
}

/** One seeded row, off, with its declared capability. */
function seededRow(name: FeatureFlagName, index: number): FeatureFlagRecord {
  const capability = FEATURE_FLAG_DECLARATIONS[name].capability;
  return {
    id: `flg_${index.toString(36).toUpperCase().padStart(4, '0')}`,
    name,
    enabled: false,
    ...(capability === null ? {} : { capability }),
  };
}

/** Builds the port bundle and the state a test can assert against. */
export function featureFlagFakes(options: FeatureFlagHarnessOptions = {}): FeatureFlagFakes {
  const flags: FeatureFlagRecord[] = (
    options.flags ?? FEATURE_FLAG_NAMES.map((name, index) => seededRow(name, index + 1))
  ).map((row) => ({ ...row }));
  const evaluations = (options.evaluations ?? []).map((row) => ({ ...row }));
  const audit: AuditEventRecord[] = [];
  const now = options.now ?? FAKE_FLAG_NOW;
  let sequence = 0;

  const guardStore = (): void => {
    if (options.storeUnavailable === true) throw new Error('the flag store is unavailable');
  };

  const store: FeatureFlagPorts['flags'] = {
    async list() {
      guardStore();
      return flags.map((row) => ({ ...row }));
    },
    async find(name) {
      guardStore();
      const row = flags.find((entry) => entry.name === name);
      return row === undefined ? null : { ...row };
    },
    async setState(input: FeatureFlagSetStateInput) {
      guardStore();
      const index = flags.findIndex((row) => row.name === input.name);
      const current = flags[index];
      if (current === undefined) throw new Error('the flag row is missing');
      const capability = FEATURE_FLAG_DECLARATIONS[input.name].capability;
      const updated: FeatureFlagRecord = {
        id: current.id,
        name: current.name,
        enabled: input.enabled,
        ...(capability === null ? {} : { capability }),
        // `schema.md`: the pinned version and the authorising run exist only while a model flag is on.
        ...(input.enabled && input.modelVersion !== undefined
          ? { modelVersion: input.modelVersion }
          : {}),
        ...(input.enabled && input.modelEvaluationId !== undefined
          ? { modelEvaluationId: input.modelEvaluationId }
          : {}),
        lastChangedById: input.changedById,
        lastChangedAt: input.changedAt,
      };
      flags[index] = updated;
      return { ...updated };
    },
  };

  const append: AuditAppendPort = {
    async append(record) {
      if (options.auditUnavailable === true) throw new Error('the audit log is unavailable');
      sequence += 1;
      audit.push({ ...record, id: record.id ?? `aud_${sequence.toString(36).toUpperCase()}` });
      return { sequence };
    },
  };

  const ports: FeatureFlagPorts = {
    flags: store,
    evaluations: {
      async get(id) {
        return evaluations.find((row) => row.id === id) ?? null;
      },
      async latestPassing(input) {
        const candidates = evaluations
          .filter(
            (row) =>
              row.capability === input.capability &&
              row.modelVersion === input.modelVersion &&
              row.passed,
          )
          .sort((left, right) => Date.parse(right.runAt) - Date.parse(left.runAt));
        return candidates[0] ?? null;
      },
      async latestPassingFor(capability) {
        const candidates = evaluations
          .filter((row) => row.capability === capability && row.passed)
          .sort((left, right) => Date.parse(right.runAt) - Date.parse(left.runAt));
        return candidates[0] ?? null;
      },
    },
    staff: {
      async get(staffId) {
        return staffId === FAKE_OPERATOR.id
          ? { id: FAKE_OPERATOR.id, fullName: FAKE_OPERATOR.fullName }
          : null;
      },
    },
    audit: append,
    clock: { now: () => new Date(now) },
    identifiers: { next: (prefix) => `${prefix}_${String(++sequence).padStart(4, '0')}` },
  };

  return { ports, flags, audit };
}
