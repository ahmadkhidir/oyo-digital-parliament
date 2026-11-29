/**
 * The `similar_submission` payload (`C-079`, `FEAT-003`).
 *
 * The resident's draft words, the ward it belongs to, its type and pillar, and how many existing
 * submissions to offer. The title, name, telephone number and member identifier never arrive here:
 * the de-identification boundary assembles the payload from these five fields only, so a field added
 * upstream cannot leak by default (`NFR-045`).
 *
 * The draft is validated at the length `schema.md` fixes for a submission body, without the thirty
 * character floor: a resident sees the suggestion sheet while the draft is still being written.
 *
 * @module capabilities/similar_submission/payload
 */
import type { AllowedValue } from '../../deidentification/deidentify.ts';
import type { PayloadRead } from '../definition.ts';

/** The submission body ceiling `schema.md` fixes for `Submission` and `SubmissionDraft`. */
export const SIMILAR_DRAFT_BODY_MAX_LENGTH = 2000;

/** The ceiling `C-079` fixes; a larger `candidateLimit` is refused rather than trimmed. */
export const SIMILAR_CANDIDATE_LIMIT_MAX = 3;

/** The two submission types `schema.md` records. */
export const SUBMISSION_TYPES = ['issue', 'proposal'] as const;

/** One submission type. */
export type SubmissionType = (typeof SUBMISSION_TYPES)[number];

/** The seven manifesto pillars, which are also the submission categories (`schema.md`). */
export const MANIFESTO_PILLARS = [
  'local_government_autonomy',
  'infrastructure',
  'health',
  'education',
  'economy_and_jobs',
  'agriculture_and_minerals',
  'security',
] as const;

/** One manifesto pillar. */
export type ManifestoPillar = (typeof MANIFESTO_PILLARS)[number];

/** The `C-001` identifier form for a ward. */
const WARD_ID_PATTERN = /^wrd_[0-9A-Z]{4,26}$/;

/** The de-identified `C-079` payload. */
export interface SimilarSubmissionPayload {
  /** The resident's draft wording, retained verbatim. */
  readonly draftBody: string;
  /** The ward whose published submissions are being compared. */
  readonly wardId: string;
  readonly type: SubmissionType;
  readonly pillar: ManifestoPillar;
  /** How many candidates to ask for; `C-079` caps it at three. */
  readonly candidateLimit: number;
}

function isSubmissionType(value: unknown): value is SubmissionType {
  return typeof value === 'string' && (SUBMISSION_TYPES as readonly string[]).includes(value);
}

function isManifestoPillar(value: unknown): value is ManifestoPillar {
  return typeof value === 'string' && (MANIFESTO_PILLARS as readonly string[]).includes(value);
}

/**
 * Reads the payload the boundary assembled.
 *
 * @param payload - The allow-listed, scalar payload.
 * @returns The validated payload, or the field map `C-001` defines.
 */
export function readSimilarSubmissionPayload(
  payload: Readonly<Record<string, AllowedValue>>,
): PayloadRead<SimilarSubmissionPayload> {
  const fields: Record<string, string> = {};

  const body = payload.draftBody;
  let draftBody = '';
  if (typeof body !== 'string' || body.trim() === '') {
    fields.draftBody = 'REQUIRED';
  } else if (body.length > SIMILAR_DRAFT_BODY_MAX_LENGTH) {
    fields.draftBody = 'TOO_LONG';
  } else {
    draftBody = body;
  }

  const wardIdValue = payload.wardId;
  let wardId = '';
  if (typeof wardIdValue !== 'string' || wardIdValue.trim() === '') {
    fields.wardId = 'REQUIRED';
  } else if (!WARD_ID_PATTERN.test(wardIdValue)) {
    fields.wardId = 'PATTERN_MISMATCH';
  } else {
    wardId = wardIdValue;
  }

  const typeValue = payload.type;
  let type: SubmissionType = 'proposal';
  if (typeValue === undefined) {
    fields.type = 'REQUIRED';
  } else if (!isSubmissionType(typeValue)) {
    fields.type = 'ENUM_MISMATCH';
  } else {
    type = typeValue;
  }

  const pillarValue = payload.pillar;
  let pillar: ManifestoPillar = 'infrastructure';
  if (pillarValue === undefined) {
    fields.pillar = 'REQUIRED';
  } else if (!isManifestoPillar(pillarValue)) {
    fields.pillar = 'ENUM_MISMATCH';
  } else {
    pillar = pillarValue;
  }

  let candidateLimit = SIMILAR_CANDIDATE_LIMIT_MAX;
  const limit = payload.candidateLimit;
  if (limit !== undefined) {
    if (
      typeof limit !== 'number' ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > SIMILAR_CANDIDATE_LIMIT_MAX
    ) {
      fields.candidateLimit = 'OUT_OF_BAND';
    } else {
      candidateLimit = limit;
    }
  }

  if (Object.keys(fields).length > 0) return { ok: false, fields };

  return {
    ok: true,
    value: { draftBody, wardId, type, pillar, candidateLimit },
  };
}
