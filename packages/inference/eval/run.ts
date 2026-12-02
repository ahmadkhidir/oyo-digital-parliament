/**
 * The evaluation harness entry point (`pnpm --filter @odp/inference eval -- --capability <name>`).
 *
 * It runs a capability's fixed labelled set through the real gateway, stores the `ModelEvaluation`
 * and its failing cases as a run artefact, prints the result and exits non-zero when the bar is
 * missed. It never invents a labelled set: `NFR-051`'s two hundred real descriptions and `NFR-050`'s
 * three hundred real pairs are collected and labelled by people, and the run refuses to start until
 * the set exists.
 *
 * The pinned capability is enabled in the run's own configuration, because the harness measures a
 * version before promotion; no production flag is touched (`C-069`).
 *
 * Run from the package root, which `pnpm --filter` sets:
 *
 *   pnpm --filter @odp/inference eval -- --capability ward_candidate
 *   pnpm --filter @odp/inference eval -- --capability similar_submission
 *   pnpm --filter @odp/inference eval -- --capability similar_submission --set eval/similar_submission/labelled-set.json
 *
 * @module eval/run
 */
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import {
  createInferenceGateway,
  createJsonFileEvaluationStore,
  defineInferenceConfig,
  runWardCandidateEvaluation,
  wardCandidateCapability,
  type InferenceAuditEvent,
  type InferenceGateway,
  type ModelFallbackTriggeredEvent,
  type ModelRequestCompletedEvent,
  type WardCandidateLabelledSet,
} from '../src/index.ts';
import {
  createJsonFileModerationRoutingStore,
  runModerationRoutingEvaluation,
} from './moderation_routing/run.ts';
import {
  assertModerationRoutingLabelledSet,
  MODERATION_ROUTING_SCORING,
  readModerationRoutingLabelledSet,
} from './moderation_routing/scoring.ts';
import {
  createJsonFileSimilarSubmissionStore,
  runSimilarSubmissionEvaluation,
} from './similar_submission/run.ts';
import {
  assertSimilarSubmissionLabelledSet,
  readSimilarSubmissionLabelledSet,
  SIMILAR_SUBMISSION_SCORING,
} from './similar_submission/scoring.ts';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** The capabilities this entry point can measure. */
const MEASURABLE = ['ward_candidate', 'similar_submission', 'moderation_routing'] as const;

/** The feature flag that turns each measurable capability on for the run's own configuration. */
const MEASURED_FLAGS = {
  ward_candidate: 'ward_candidate_suggestions',
  similar_submission: 'similar_submission_suggestions',
  moderation_routing: 'moderation_routing',
} as const;

/** Mints a `mev_` identifier: the prefix `C-001` records, then 26 opaque characters. */
function mintEvaluationId(): string {
  const bytes = randomBytes(26);
  let body = '';
  for (const byte of bytes) body += CROCKFORD[byte % CROCKFORD.length];
  return `mev_${body}`;
}

interface Arguments {
  readonly capability: string;
  readonly setPath: string;
  readonly runsDirectory: string;
}

function parseArguments(argv: readonly string[]): Arguments | string {
  let capability = 'ward_candidate';
  let setPath: string | null = null;
  let runsDirectory = 'eval/runs';

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    const value = argv[index + 1];
    if (argument === '--capability' && value !== undefined) {
      capability = value;
      index += 1;
    } else if (argument === '--set' && value !== undefined) {
      setPath = value;
      index += 1;
    } else if (argument === '--runs' && value !== undefined) {
      runsDirectory = value;
      index += 1;
    } else if (argument === '--help' || argument === '-h') {
      return 'help';
    } else {
      return `unknown or incomplete argument: ${argument ?? ''}`;
    }
  }

  return {
    capability,
    setPath: setPath ?? `eval/${capability}/labelled-set.json`,
    runsDirectory,
  };
}

function envValue(name: string): string | null {
  const value = process.env[name];
  return value === undefined || value === '' ? null : value;
}

function envInteger(name: string, fallback: number): number {
  const raw = envValue(name);
  if (raw === null) return fallback;
  const value = Number(raw);
  return Number.isInteger(value) ? value : Number.NaN;
}

/** Reads a labelled set as JSON; each capability's reader validates the shape it expects. */
async function readLabelledSet(path: string): Promise<unknown> {
  const text = await readFile(path, 'utf8');
  return JSON.parse(text) as unknown;
}

/** Builds the gateway the run measures through, with the measured capability enabled for the run. */
function buildGateway(capability: string): {
  readonly gateway: InferenceGateway;
  readonly version: string;
  readonly requests: readonly ModelRequestCompletedEvent[];
  readonly fallbacks: readonly ModelFallbackTriggeredEvent[];
  readonly auditRecords: readonly InferenceAuditEvent[];
} {
  const measuredFlag = MEASURED_FLAGS[capability as keyof typeof MEASURED_FLAGS];

  const config = defineInferenceConfig({
    provider: 'http',
    apiUrl: envValue('MODEL_API_URL'),
    apiKey: envValue('MODEL_API_KEY'),
    region: envValue('MODEL_REGION'),
    capabilities: {
      similar_submission: {
        version: envValue('MODEL_VERSION_SIMILAR_SUBMISSION'),
        timeoutMs: envInteger('MODEL_TIMEOUT_MS_SIMILAR_SUBMISSION', 1500),
        costCeilingMicrosPerThousand: envInteger(
          'MODEL_COST_CEILING_MICROS_PER_THOUSAND_SIMILAR_SUBMISSION',
          50000,
        ),
      },
      ward_candidate: {
        version: envValue('MODEL_VERSION_WARD_CANDIDATE'),
        timeoutMs: envInteger('MODEL_TIMEOUT_MS_WARD_CANDIDATE', 1500),
        costCeilingMicrosPerThousand: envInteger(
          'MODEL_COST_CEILING_MICROS_PER_THOUSAND_WARD_CANDIDATE',
          50000,
        ),
      },
      moderation_routing: {
        version: envValue('MODEL_VERSION_MODERATION_ROUTING'),
        timeoutMs: envInteger('MODEL_TIMEOUT_MS_MODERATION_ROUTING', 30000),
        costCeilingMicrosPerThousand: envInteger(
          'MODEL_COST_CEILING_MICROS_PER_THOUSAND_MODERATION_ROUTING',
          100000,
        ),
      },
      budget_line_extraction: {
        version: envValue('MODEL_VERSION_BUDGET_LINE_EXTRACTION'),
        timeoutMs: envInteger('MODEL_TIMEOUT_MS_BUDGET_LINE_EXTRACTION', 1500),
        costCeilingMicrosPerThousand: envInteger(
          'MODEL_COST_CEILING_MICROS_PER_THOUSAND_BUDGET_LINE_EXTRACTION',
          500000,
        ),
      },
    },
    // The harness measures a version before promotion, so the measured capability is enabled for
    // this config object only. The production flag is unchanged (`C-069`).
    featureFlags: { [measuredFlag]: true },
  });

  const requests: ModelRequestCompletedEvent[] = [];
  const fallbacks: ModelFallbackTriggeredEvent[] = [];
  const auditRecords: InferenceAuditEvent[] = [];

  const gateway = createInferenceGateway({
    config,
    telemetry: {
      modelRequestCompleted: (event) => {
        requests.push(event);
      },
      modelFallbackTriggered: (event) => {
        fallbacks.push(event);
      },
    },
    audit: {
      record: (event) => {
        auditRecords.push(event);
      },
    },
  });

  const version = config.capabilities[capability as keyof typeof MEASURED_FLAGS].version;

  return { gateway, version, requests, fallbacks, auditRecords };
}

async function main(): Promise<number> {
  const parsed = parseArguments(process.argv.slice(2));
  if (parsed === 'help') {
    console.log(
      [
        'Usage: pnpm --filter @odp/inference eval -- --capability <name> [--set <path>] [--runs <dir>]',
        '',
        `Measurable capabilities: ${MEASURABLE.join(', ')}.`,
        'Reads the provider settings from MODEL_* in the environment, runs the fixed labelled set',
        'through the gateway, stores the ModelEvaluation and exits 1 when the bar is missed.',
      ].join('\n'),
    );
    return 0;
  }
  if (typeof parsed === 'string') {
    console.error(parsed);
    return 2;
  }
  if (!(MEASURABLE as readonly string[]).includes(parsed.capability)) {
    console.error(
      `${parsed.capability} is not carried by this build; only ${MEASURABLE.join(', ')} have a pinned capability and a judged bar.`,
    );
    return 2;
  }

  const provider = envValue('MODEL_PROVIDER') ?? 'none';
  if (provider !== 'http') {
    console.error(
      'No model provider is configured (MODEL_PROVIDER is not http). There is nothing to measure; the deterministic path is the current behaviour.',
    );
    return 2;
  }

  let setBody: unknown;
  try {
    setBody = await readLabelledSet(resolve(parsed.setPath));
  } catch (error) {
    console.error(
      `The labelled set could not be read from ${parsed.setPath}: ${(error as Error).message}`,
    );
    console.error(
      parsed.capability === 'similar_submission'
        ? 'The three hundred real pairs are labelled by two staff and one reviewer from outside the campaign; the harness never fabricates a set.'
        : parsed.capability === 'moderation_routing'
          ? 'The four hundred real comments, at least a hundred of them deliberate criticism, are labelled by the external reviewer; the harness never fabricates a set.'
          : 'The two hundred real descriptions are collected during assisted intake and checked by the ward-reference reviewer; the harness never fabricates a set.',
    );
    return 2;
  }

  let built;
  try {
    built = buildGateway(parsed.capability);
  } catch (error) {
    console.error((error as Error).message);
    return 2;
  }

  const evaluationId = mintEvaluationId();

  if (parsed.capability === 'similar_submission') {
    let set;
    try {
      set = readSimilarSubmissionLabelledSet(setBody);
      assertSimilarSubmissionLabelledSet(set);
    } catch (error) {
      console.error(`The NFR-050 labelled set is not usable: ${(error as Error).message}`);
      return 2;
    }

    const run = await runSimilarSubmissionEvaluation(
      {
        gateway: built.gateway,
        store: createJsonFileSimilarSubmissionStore(resolve(parsed.runsDirectory)),
        modelVersion: built.version,
        newEvaluationId: () => evaluationId,
        now: () => new Date(),
      },
      set,
    );

    const evaluation = run.evaluation;
    console.log(`Evaluation ${evaluation.id}`);
    console.log(`  capability   ${evaluation.capability} ${evaluation.modelVersion}`);
    console.log(
      `  measured     ${evaluation.metric} ${(evaluation.result * 100).toFixed(1)}%, recall ${(run.recall * 100).toFixed(1)}% over ${evaluation.datasetSize} cases`,
    );
    console.log(
      `  bar          ${(SIMILAR_SUBMISSION_SCORING.threshold * 100).toFixed(1)}% precision and ${(SIMILAR_SUBMISSION_SCORING.recallThreshold * 100).toFixed(1)}% recall over ${SIMILAR_SUBMISSION_SCORING.minimumDatasetSize}`,
    );
    console.log(`  yoruba       ${(run.yorubaShare * 100).toFixed(1)}% of the set`);
    console.log(`  passed       ${evaluation.passed ? 'yes' : 'NO'}`);
    console.log(
      `  requests     ${built.requests.length}, fallbacks ${built.fallbacks.length}, audit records ${built.auditRecords.length}`,
    );
    console.log(`  artefact     ${resolve(parsed.runsDirectory, `${evaluation.id}.json`)}`);
    if (run.failingCases.length > 0) {
      console.log(`  failing cases (${run.failingCases.length}):`);
      for (const failing of run.failingCases) {
        console.log(
          `    ${failing.caseId} expected ${failing.expectedSubmissionIds.join(', ')} got ${failing.returnedSubmissionIds.join(', ') || 'nothing'} (${failing.outcome}${failing.reasonCode === null ? '' : `, ${failing.reasonCode}`})`,
        );
      }
    }
    if (evaluation.datasetSize < SIMILAR_SUBMISSION_SCORING.minimumDatasetSize) {
      console.log(
        `  note: ${evaluation.datasetSize} cases is below the ${SIMILAR_SUBMISSION_SCORING.minimumDatasetSize} NFR-050 requires; the run cannot pass.`,
      );
    }

    return evaluation.passed ? 0 : 1;
  }

  if (parsed.capability === 'moderation_routing') {
    let set;
    try {
      set = readModerationRoutingLabelledSet(setBody);
      assertModerationRoutingLabelledSet(set);
    } catch (error) {
      console.error(`The NFR-052 labelled set is not usable: ${(error as Error).message}`);
      return 2;
    }

    const run = await runModerationRoutingEvaluation(
      {
        gateway: built.gateway,
        store: createJsonFileModerationRoutingStore(resolve(parsed.runsDirectory)),
        modelVersion: built.version,
        newEvaluationId: () => evaluationId,
        now: () => new Date(),
      },
      set,
    );

    const evaluation = run.evaluation;
    console.log(`Evaluation ${evaluation.id}`);
    console.log(`  capability   ${evaluation.capability} ${evaluation.modelVersion}`);
    console.log(
      `  measured     ${evaluation.metric} ${(evaluation.result * 100).toFixed(1)}%, false positives on criticism ${(run.falsePositiveRate * 100).toFixed(1)}% over ${evaluation.datasetSize} cases`,
    );
    console.log(
      `  bar          ${(MODERATION_ROUTING_SCORING.threshold * 100).toFixed(1)}% abuse recall and ${(MODERATION_ROUTING_SCORING.falsePositiveThreshold * 100).toFixed(1)}% false positives or lower over ${MODERATION_ROUTING_SCORING.minimumDatasetSize}`,
    );
    console.log(`  criticism    ${run.criticismCases} of the set`);
    console.log(`  passed       ${evaluation.passed ? 'yes' : 'NO'}`);
    console.log(
      `  requests     ${built.requests.length}, fallbacks ${built.fallbacks.length}, audit records ${built.auditRecords.length}`,
    );
    console.log(`  artefact     ${resolve(parsed.runsDirectory, `${evaluation.id}.json`)}`);
    if (run.failingCases.length > 0) {
      console.log(`  failing cases (${run.failingCases.length}):`);
      for (const failing of run.failingCases) {
        console.log(
          `    ${failing.caseId} expected ${failing.expectedFlag} got ${failing.returnedFlag ?? 'nothing'} (${failing.outcome}${failing.reasonCode === null ? '' : `, ${failing.reasonCode}`})`,
        );
      }
    }
    if (evaluation.datasetSize < MODERATION_ROUTING_SCORING.minimumDatasetSize) {
      console.log(
        `  note: ${evaluation.datasetSize} cases is below the ${MODERATION_ROUTING_SCORING.minimumDatasetSize} NFR-052 requires; the run cannot pass.`,
      );
    }

    return evaluation.passed ? 0 : 1;
  }

  const set = setBody as WardCandidateLabelledSet;
  const run = await runWardCandidateEvaluation(
    {
      gateway: built.gateway,
      store: createJsonFileEvaluationStore(resolve(parsed.runsDirectory)),
      metric: wardCandidateCapability.metric,
      modelVersion: built.version,
      newEvaluationId: () => evaluationId,
      now: () => new Date(),
    },
    set,
  );

  const evaluation = run.evaluation;
  const percent = (evaluation.result * 100).toFixed(1);
  console.log(`Evaluation ${evaluation.id}`);
  console.log(`  capability   ${evaluation.capability} ${evaluation.modelVersion}`);
  console.log(
    `  measured     ${evaluation.metric} ${percent}% over ${evaluation.datasetSize} cases`,
  );
  console.log(
    `  bar          ${(evaluation.threshold * 100).toFixed(1)}% over ${wardCandidateCapability.metric.minimumDatasetSize}`,
  );
  console.log(`  passed       ${evaluation.passed ? 'yes' : 'NO'}`);
  console.log(
    `  requests     ${built.requests.length}, fallbacks ${built.fallbacks.length}, audit records ${built.auditRecords.length}`,
  );
  console.log(`  artefact     ${resolve(parsed.runsDirectory, `${evaluation.id}.json`)}`);
  if (run.failingCases.length > 0) {
    console.log(`  failing cases (${run.failingCases.length}):`);
    for (const failing of run.failingCases) {
      console.log(
        `    ${failing.caseId} expected ${failing.expectedWardId ?? 'nothing'} got ${failing.topWardId ?? 'nothing'} (${failing.outcome}${failing.reasonCode === null ? '' : `, ${failing.reasonCode}`})`,
      );
    }
  }
  if (evaluation.datasetSize < wardCandidateCapability.metric.minimumDatasetSize) {
    console.log(
      `  note: ${evaluation.datasetSize} cases is below the ${wardCandidateCapability.metric.minimumDatasetSize} NFR-051 requires; the run cannot pass.`,
    );
  }

  return evaluation.passed ? 0 : 1;
}

process.exitCode = await main();
