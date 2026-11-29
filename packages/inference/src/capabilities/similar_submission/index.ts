/**
 * The `similar_submission` capability (`C-079`, `FEAT-003`, `NFR-050`).
 *
 * It ranks up to three existing published submissions in the same ward and stops there. It never
 * merges a draft into an existing submission, never hides one, never blocks publication and never
 * edits a record: the author either backs an existing submission or continues, and the choice is
 * recorded by the calling feature.
 *
 * When the capability is switched off, times out, is refused or returns an answer that does not meet
 * the result contract, the caller runs the deterministic exact and near-string matching `FEAT-003`
 * names. When that returns nothing, the draft publishes with no suggestion shown.
 *
 * @module capabilities/similar_submission
 */
import type { CapabilityDefinition } from '../definition.ts';
import {
  SIMILAR_SUBMISSION_INSTRUCTION,
  SIMILAR_SUBMISSION_INSTRUCTION_VERSION,
} from './instruction.ts';
import { readSimilarSubmissionPayload, type SimilarSubmissionPayload } from './payload.ts';
import { readSimilarSubmissionResult, type SimilarSubmissionResult } from './result.ts';

export {
  MANIFESTO_PILLARS,
  readSimilarSubmissionPayload,
  SIMILAR_CANDIDATE_LIMIT_MAX,
  SIMILAR_DRAFT_BODY_MAX_LENGTH,
  SUBMISSION_TYPES,
  type ManifestoPillar,
  type SimilarSubmissionPayload,
  type SubmissionType,
} from './payload.ts';
export {
  readSimilarSubmissionResult,
  type SimilarSubmissionCandidate,
  type SimilarSubmissionResult,
} from './result.ts';
export {
  SIMILAR_SUBMISSION_INSTRUCTION,
  SIMILAR_SUBMISSION_INSTRUCTION_VERSION,
} from './instruction.ts';

/** The pinned `similar_submission` declaration. */
export const similarSubmissionCapability: CapabilityDefinition<
  SimilarSubmissionPayload,
  SimilarSubmissionResult
> = {
  name: 'similar_submission',
  flag: 'similar_submission_suggestions',
  instructionVersion: SIMILAR_SUBMISSION_INSTRUCTION_VERSION,
  instruction: SIMILAR_SUBMISSION_INSTRUCTION,
  fallback:
    'Exact and near-string matching over the ward’s published submissions; when that returns nothing the submission publishes with no suggestion shown (FEAT-003).',
  // NFR-050 measures two figures; the record stores the top-ranked precision and the run artefact
  // stores recall beside it. The measured run cannot pass unless both clear their bars.
  metric: {
    id: 'top_suggestion_precision',
    threshold: 0.85,
    minimumDatasetSize: 300,
    anchor: 'NFR-050',
  },
  readPayload: readSimilarSubmissionPayload,
  readResult: readSimilarSubmissionResult,
};
