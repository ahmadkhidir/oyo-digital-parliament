/**
 * The submission invariants (`FEAT-003`, `C-012` to `C-015`, `C-023`, `C-072`).
 *
 * Everything here is pure and total: no I/O, no clock read, no mutation. The draft window, the
 * publication requirements, the status a publication starts in and the twenty-one-day overdue rule are
 * written down once so the draft save, the publication, the withdrawal and the public read cannot
 * disagree about them (`packages/domain/AGENTS.md` Discipline).
 */
import {
  COST_BANDS,
  LOCATION_SCOPES,
  SIMILAR_SUBMISSION_CHOICES,
  SUBMISSION_DRAFT_STATUSES,
  SUBMISSION_PILLARS,
  SUBMISSION_STATUSES,
  SUBMISSION_TYPES,
  type CostBand,
  type LocationScope,
  type SimilarSubmissionChoice,
  type SubmissionDraftStatus,
  type SubmissionFieldReason,
  type SubmissionPillar,
  type SubmissionStatus,
  type SubmissionType,
} from './entities.ts';

/** `schema.md` `Submission.body`: thirty characters is the shortest honest description. */
export const SUBMISSION_BODY_MIN_LENGTH = 30;
/** `schema.md` `Submission.body` maximum. */
export const SUBMISSION_BODY_MAX_LENGTH = 2000;
/** `schema.md` `Submission.locationText` maximum. */
export const SUBMISSION_LOCATION_MAX_LENGTH = 300;
/** `schema.md` `Submission.responsibleAuthority` maximum. */
export const SUBMISSION_AUTHORITY_MAX_LENGTH = 200;
/** `NFR` data lifecycle: a private submission draft is discarded after thirty days. */
export const DRAFT_RETENTION_DAYS = 30;
/** `FEAT-007`, `C-083`: the campaign answers within twenty-one days. */
export const DECISION_WINDOW_DAYS = 21;
/** `C-001` pagination: limit defaults to 20 and never exceeds 50. */
export const COMMENT_PAGE_DEFAULT_LIMIT = 20;
export const COMMENT_PAGE_MAX_LIMIT = 50;
/** `C-079`: the capability returns at most three candidates. */
export const SIMILAR_CANDIDATE_LIMIT = 3;
/** `schema.md` `Submission.reference`. */
export const SUBMISSION_REFERENCE_PATTERN = /^ODP-[0-9]{6}$/;

/** A value read from an untrusted payload, or the reason it could not be read. */
export type Reading<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly field: string; readonly reason: SubmissionFieldReason };

/** `C-001` timestamps are RFC 3339, UTC, second precision, suffix `Z`. */
export function toIsoSeconds(at: Date): string {
  return at.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** Adds whole days to an instant and renders it in `C-001` form. */
export function addDays(instant: string, days: number): string {
  return toIsoSeconds(new Date(Date.parse(instant) + days * 24 * 60 * 60 * 1000));
}

/** Whether a status is one of the five `schema.md` declares. */
export function isSubmissionStatus(value: unknown): value is SubmissionStatus {
  return typeof value === 'string' && (SUBMISSION_STATUSES as readonly string[]).includes(value);
}

/** Whether a value is one of the two submission types. */
export function isSubmissionType(value: unknown): value is SubmissionType {
  return typeof value === 'string' && (SUBMISSION_TYPES as readonly string[]).includes(value);
}

/** Whether a value is one of the seven pillars. */
export function isSubmissionPillar(value: unknown): value is SubmissionPillar {
  return typeof value === 'string' && (SUBMISSION_PILLARS as readonly string[]).includes(value);
}

/** Whether a value is one of the declared cost bands. */
export function isCostBand(value: unknown): value is CostBand {
  return typeof value === 'string' && (COST_BANDS as readonly string[]).includes(value);
}

/** Whether a value is `in_state` or `out_of_state`. */
export function isLocationScope(value: unknown): value is LocationScope {
  return typeof value === 'string' && (LOCATION_SCOPES as readonly string[]).includes(value);
}

/** Whether a value is a live draft status. */
export function isSubmissionDraftStatus(value: unknown): value is SubmissionDraftStatus {
  return (
    typeof value === 'string' && (SUBMISSION_DRAFT_STATUSES as readonly string[]).includes(value)
  );
}

/** Whether a value is a public submission reference. */
export function isSubmissionReference(value: unknown): value is string {
  return typeof value === 'string' && SUBMISSION_REFERENCE_PATTERN.test(value);
}

/** Reads the submission type; `FEAT-003` refuses anything outside the two. */
export function readSubmissionType(value: unknown): Reading<SubmissionType> {
  return isSubmissionType(value)
    ? { ok: true, value }
    : { ok: false, field: 'type', reason: 'ENUM_MISMATCH' };
}

/** Reads the pillar; it is the submission's category, so it is always required. */
export function readPillar(value: unknown): Reading<SubmissionPillar> {
  if (value === undefined || value === null || value === '') {
    return { ok: false, field: 'pillar', reason: 'REQUIRED' };
  }
  return isSubmissionPillar(value)
    ? { ok: true, value }
    : { ok: false, field: 'pillar', reason: 'ENUM_MISMATCH' };
}

/** Reads the location scope; required because the out-of-area rule depends on it. */
export function readLocationScope(value: unknown): Reading<LocationScope> {
  if (value === undefined || value === null || value === '') {
    return { ok: false, field: 'locationScope', reason: 'REQUIRED' };
  }
  return isLocationScope(value)
    ? { ok: true, value }
    : { ok: false, field: 'locationScope', reason: 'ENUM_MISMATCH' };
}

/** Reads a cost band. A proposal requires one; an issue may leave it out (`FEAT-003`). */
export function readCostBand(
  value: unknown,
  options: { readonly required: boolean },
): Reading<CostBand | undefined> {
  if (value === undefined || value === null || value === '') {
    return options.required
      ? { ok: false, field: 'costBand', reason: 'REQUIRED' }
      : { ok: true, value: undefined };
  }
  return isCostBand(value)
    ? { ok: true, value }
    : { ok: false, field: 'costBand', reason: 'ENUM_MISMATCH' };
}

/**
 * Reads the body against the 30-to-2,000 rule.
 *
 * `FEAT-003` enforces the bounds on publication and explains them before submission; a draft may be
 * shorter, because a resident saving half a sentence has not asked to publish it.
 */
export function readBody(
  value: unknown,
  options: { readonly enforceMinimum: boolean },
): Reading<string> {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return { ok: false, field: 'body', reason: 'REQUIRED' };
  }
  if (options.enforceMinimum && value.trim().length < SUBMISSION_BODY_MIN_LENGTH) {
    return { ok: false, field: 'body', reason: 'TOO_SHORT' };
  }
  if (value.length > SUBMISSION_BODY_MAX_LENGTH) {
    return { ok: false, field: 'body', reason: 'TOO_LONG' };
  }
  return { ok: true, value };
}

/** Reads the free-text location; required on publication, optional on a draft. */
export function readLocationText(
  value: unknown,
  options: { readonly required: boolean },
): Reading<string | undefined> {
  if (value === undefined || value === null || value === '') {
    return options.required
      ? { ok: false, field: 'locationText', reason: 'REQUIRED' }
      : { ok: true, value: undefined };
  }
  if (typeof value !== 'string')
    return { ok: false, field: 'locationText', reason: 'PATTERN_MISMATCH' };
  if (value.length > SUBMISSION_LOCATION_MAX_LENGTH) {
    return { ok: false, field: 'locationText', reason: 'TOO_LONG' };
  }
  return { ok: true, value };
}

/**
 * Reads the responsible authority.
 *
 * `FEAT-003` requires it for a proposal and not for an issue, and the screen refuses a proposal
 * missing only this field rather than filling it in.
 */
export function readResponsibleAuthority(
  value: unknown,
  options: { readonly required: boolean },
): Reading<string | undefined> {
  if (value === undefined || value === null || value === '') {
    return options.required
      ? { ok: false, field: 'responsibleAuthority', reason: 'REQUIRED' }
      : { ok: true, value: undefined };
  }
  if (typeof value !== 'string') {
    return { ok: false, field: 'responsibleAuthority', reason: 'PATTERN_MISMATCH' };
  }
  if (value.length > SUBMISSION_AUTHORITY_MAX_LENGTH) {
    return { ok: false, field: 'responsibleAuthority', reason: 'TOO_LONG' };
  }
  return { ok: true, value };
}

/** Reads the named-entity declaration; an absent value means the author declared nothing. */
export function readContainsNamedEntity(value: unknown): Reading<boolean> {
  if (value === undefined || value === null) return { ok: true, value: false };
  return typeof value === 'boolean'
    ? { ok: true, value }
    : { ok: false, field: 'containsNamedEntity', reason: 'PATTERN_MISMATCH' };
}

/** Reads the Similar Submission choice when the sheet was shown (`C-014`). */
export function readSimilarSubmissionChoice(
  value: unknown,
): Reading<SimilarSubmissionChoice | undefined> {
  if (value === undefined || value === null) return { ok: true, value: undefined };
  return typeof value === 'string' &&
    (SIMILAR_SUBMISSION_CHOICES as readonly string[]).includes(value)
    ? { ok: true, value: value as SimilarSubmissionChoice }
    : { ok: false, field: 'similarSubmissionChoice', reason: 'ENUM_MISMATCH' };
}

/** Reads the comment page size `C-023` allows: default 20, maximum 50. */
export function readCommentLimit(value: unknown): Reading<number> {
  if (value === undefined || value === null) return { ok: true, value: COMMENT_PAGE_DEFAULT_LIMIT };
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > COMMENT_PAGE_MAX_LIMIT
  ) {
    return { ok: false, field: 'commentLimit', reason: 'OUT_OF_BAND' };
  }
  return { ok: true, value };
}

/**
 * The status a publication starts in (`C-014`, `FEAT-003`).
 *
 * A declared named person or company holds the submission for legal review before publication; a
 * location outside Oyo State is recorded but promises no decision and stays out of ward reporting and
 * the answer-rate denominator. Every other submission starts the twenty-one-day clock awaiting an
 * answer.
 */
export function initialSubmissionStatus(input: {
  readonly containsNamedEntity: boolean;
  readonly locationScope: LocationScope;
}): SubmissionStatus {
  if (input.containsNamedEntity) return 'withheld';
  return input.locationScope === 'out_of_state' ? 'out_of_area' : 'awaiting_decision';
}

/** `FEAT-008`: an out-of-area submission never enters the ledger or the answer-rate denominator. */
export function countsInPublicRecord(status: SubmissionStatus): boolean {
  return status !== 'out_of_area';
}

/** The instant a publication's twenty-one-day clock runs out (`FEAT-007`, `C-083`). */
export function decisionDueAt(submittedAt: string): string {
  return addDays(submittedAt, DECISION_WINDOW_DAYS);
}

/** The instant a saved draft is discarded (`NFR` data lifecycle). */
export function draftExpiresAt(createdAt: string): string {
  return addDays(createdAt, DRAFT_RETENTION_DAYS);
}

/** Whether a draft's retention window has passed at the supplied instant. */
export function isDraftExpired(expiresAt: string, at: string): boolean {
  return Date.parse(expiresAt) <= Date.parse(at);
}

/**
 * Whether a submission is overdue (`FEAT-007`, `C-083`).
 *
 * Only an in-state submission still awaiting a decision can be overdue: a held or out-of-area record
 * is not on the answer clock, and a decided one has been answered. Never stored.
 */
export function isOverdue(input: {
  readonly submittedAt: string;
  readonly status: SubmissionStatus;
  readonly locationScope: LocationScope;
  readonly at: string;
}): boolean {
  if (input.status !== 'awaiting_decision' || input.locationScope !== 'in_state') return false;
  return Date.parse(input.at) > Date.parse(decisionDueAt(input.submittedAt));
}

/**
 * Normalises a submission's words for the deterministic similarity fallback (`C-079`).
 *
 * Case, accents and punctuation are noise: two residents describing the Agbowo borehole mean the same
 * thing whether or not they typed a comma.
 */
export function normaliseSubmissionText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Words too common to say anything about what a submission is about. */
const SIMILARITY_STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'that',
  'this',
  'with',
  'from',
  'have',
  'has',
  'been',
  'are',
  'was',
  'were',
  'there',
  'their',
  'they',
  'them',
  'but',
  'not',
  'you',
  'our',
  'its',
  'it',
  'is',
  'in',
  'on',
  'at',
  'to',
  'of',
  'a',
  'an',
  'by',
  'as',
  'be',
  'we',
  'us',
  'no',
  'so',
  'if',
  'or',
  'do',
  'does',
  'did',
  'can',
  'will',
  'would',
  'should',
  'could',
  'about',
  'into',
  'over',
  'more',
  'than',
  'when',
  'what',
  'which',
  'who',
  'how',
  'why',
  'where',
]);

/** The words that carry meaning, in order of first appearance. */
export function submissionTokens(value: string): readonly string[] {
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const token of normaliseSubmissionText(value).split(' ')) {
    if (token.length < 3 || SIMILARITY_STOP_WORDS.has(token) || seen.has(token)) continue;
    seen.add(token);
    tokens.push(token);
  }
  return tokens;
}

/**
 * The deterministic similarity between a draft and an existing submission, from 0 to 1.
 *
 * `C-079`'s fallback is exact and near-string matching. The score is the share of the draft's
 * meaningful words the existing text also uses, with a bonus when one text contains the other, so a
 * short draft that is entirely covered by a longer record still ranks highly. Nothing is merged or
 * hidden on the strength of it (`FEAT-003`).
 */
export function similarityScore(draftBody: string, candidateBody: string): number {
  const draft = normaliseSubmissionText(draftBody);
  const candidate = normaliseSubmissionText(candidateBody);
  if (draft.length === 0 || candidate.length === 0) return 0;
  if (draft === candidate) return 1;

  const draftTokens = submissionTokens(draftBody);
  const candidateTokens = new Set(submissionTokens(candidateBody));
  if (draftTokens.length === 0 || candidateTokens.size === 0) return 0;

  const shared = draftTokens.filter((token) => candidateTokens.has(token)).length;
  const overlap = shared / draftTokens.length;
  const containment = draft.length >= 20 && candidate.includes(draft) ? 0.15 : 0;
  return Math.min(1, Number((overlap + containment).toFixed(2)));
}

/** The lowest score that offers an existing record at all; below it there is no suggestion. */
export const SIMILARITY_THRESHOLD = 0.34;
