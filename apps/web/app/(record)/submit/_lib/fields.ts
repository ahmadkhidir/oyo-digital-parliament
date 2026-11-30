/**
 * The Submission Form's values, read at the action boundary (`C-012`, `C-014`, `C-016`,
 * `screens/06-submission-form.md`).
 *
 * The browser may have rewritten anything it posted, so every value is read again here before a use
 * case sees it, and the shapes the domain takes are built in one place. A proposal carries its cost
 * band and authority; an issue carries neither, even when a proposal's values are still in the DOM
 * after the resident switched type without scripting.
 *
 * The empty value is the empty string throughout: the domain treats `''` as absent for a draft and
 * refuses it for a publication, so no second spelling of "missing" exists in this layer.
 */
import {
  COST_BANDS,
  SUBMISSION_BODY_MAX_LENGTH,
  SUBMISSION_BODY_MIN_LENGTH,
  SUBMISSION_LOCATION_MAX_LENGTH,
  SUBMISSION_AUTHORITY_MAX_LENGTH,
  SUBMISSION_PILLARS,
  SUBMISSION_TYPES,
  type CostBand,
  type SubmissionDraft,
  type SubmissionPillar,
  type SubmissionType,
} from '@odp/domain';

/** The seven pillars, in the order `schema.md` lists them. */
export const PILLARS = SUBMISSION_PILLARS;
/** The cost bands, in the order `schema.md` lists them. */
export const COST_BAND_VALUES = COST_BANDS;
/** The two submission types. */
export const TYPES = SUBMISSION_TYPES;

/** The one field-limit table the form and its count read. */
export const LIMITS = {
  body: SUBMISSION_BODY_MAX_LENGTH,
  location: SUBMISSION_LOCATION_MAX_LENGTH,
  authority: SUBMISSION_AUTHORITY_MAX_LENGTH,
  bodyMinimum: SUBMISSION_BODY_MIN_LENGTH,
} as const;

/** The three locations a returned draft or echo can take. */
export type LocationScopeValue = 'in_state' | 'out_of_state';

/** Everything the form holds, as the resident left it. */
export interface SubmissionFields {
  readonly type: string;
  readonly body: string;
  readonly pillar: string;
  readonly locationText: string;
  readonly locationScope: LocationScopeValue;
  readonly costBand: string;
  readonly responsibleAuthority: string;
  readonly containsNamedEntity: boolean;
  readonly draftId: string | null;
}

/** The form with nothing typed: the screen's empty state. */
export const EMPTY_FIELDS: SubmissionFields = {
  type: 'issue',
  body: '',
  pillar: '',
  locationText: '',
  locationScope: 'in_state',
  costBand: '',
  responsibleAuthority: '',
  containsNamedEntity: false,
  draftId: null,
};

/** One post from the form: the values beside the control the resident pressed. */
export interface SubmissionFormPost {
  readonly fields: SubmissionFields;
  /** The `C-001` key this render minted; a replay of the same post returns the recorded answer. */
  readonly idempotencyKey: string;
  /** The resident confirmed the out-of-area notice before publishing. */
  readonly confirmOutOfArea: boolean;
  /** The resident came from the Similar Submission sheet and chose to continue. */
  readonly continuedFromSuggestion: boolean;
  /** The opaque echo key the sheet's forms carry, when one was minted. */
  readonly echoKey: string | null;
}

/** One backing chosen from the Similar Submission sheet (`C-017`). */
export interface SuggestionBackingPost {
  readonly reference: string;
  /** Which candidate the resident backed, 1 to 3 (`C-079`); `EVT-039` records it. */
  readonly rank: number;
  readonly idempotencyKey: string;
  readonly echoKey: string | null;
}

/** Reads one value as the browser sent it; absent is the empty string. */
export function fieldValue(formData: FormData, name: string): string {
  const raw = formData.get(name);
  return typeof raw === 'string' ? raw : '';
}

/**
 * Reads one checkbox.
 *
 * A native checkbox sends `on` when checked whichever value the markup sets, so both spellings a
 * browser and a script produce are accepted and anything else is false.
 */
export function checkboxValue(formData: FormData, name: string): boolean {
  const raw = formData.get(name);
  return raw === 'on' || raw === 'true' || raw === '1';
}

/** A trimmed value, or the empty string; a location's surrounding whitespace is not content. */
function trimmed(value: string): string {
  return value.trim();
}

/** Whether a string is one of the seven pillars. */
function isPillar(value: string): value is SubmissionPillar {
  return (PILLARS as readonly string[]).includes(value);
}

/** Whether a string is one of the cost bands. */
function isCostBand(value: string): value is CostBand {
  return (COST_BAND_VALUES as readonly string[]).includes(value);
}

/** Whether a string is one of the two types. */
function isType(value: string): value is SubmissionType {
  return (TYPES as readonly string[]).includes(value);
}

/**
 * Reads the form's visible fields.
 *
 * The type falls back to the issue mode when a value is not one the schema names, because the issue
 * form is the smaller requirement; the domain refuses anything else it is handed.
 */
export function readSubmissionFields(formData: FormData): SubmissionFields {
  const rawType = fieldValue(formData, 'type');
  const type = isType(rawType) ? rawType : 'issue';
  const rawPillar = fieldValue(formData, 'pillar');
  const rawCostBand = fieldValue(formData, 'costBand');
  const draftId = fieldValue(formData, 'draftId');

  return {
    type,
    body: fieldValue(formData, 'body'),
    pillar: isPillar(rawPillar) ? rawPillar : '',
    locationText: trimmed(fieldValue(formData, 'locationText')),
    locationScope: checkboxValue(formData, 'outOfArea') ? 'out_of_state' : 'in_state',
    // `FEAT-003`: an issue publishes without a cost band or an authority. A stale proposal value in
    // the DOM is not smuggled onto an issue.
    costBand: type === 'proposal' && isCostBand(rawCostBand) ? rawCostBand : '',
    responsibleAuthority:
      type === 'proposal' ? trimmed(fieldValue(formData, 'responsibleAuthority')) : '',
    containsNamedEntity: checkboxValue(formData, 'containsNamedEntity'),
    draftId: isDraftIdentifier(draftId) ? draftId : null,
  };
}

/** Reads the form's whole post, including the control the resident pressed. */
export function readSubmissionForm(formData: FormData): SubmissionFormPost {
  const fields = readSubmissionFields(formData);
  const idempotencyKey = fieldValue(formData, 'idempotencyKey');
  const echoKey = fieldValue(formData, 'echoKey');
  return {
    fields,
    idempotencyKey: isUuid(idempotencyKey) ? idempotencyKey : '',
    confirmOutOfArea: checkboxValue(formData, 'confirmOutOfArea'),
    continuedFromSuggestion: fieldValue(formData, 'similarChoice') === 'continued',
    echoKey: isOpaqueKey(echoKey) ? echoKey : null,
  };
}

/** Reads the sheet's backing form (`C-017`). */
export function readSuggestionBackingForm(formData: FormData): SuggestionBackingPost {
  const idempotencyKey = fieldValue(formData, 'idempotencyKey');
  const echoKey = fieldValue(formData, 'echoKey');
  const rawRank = Number.parseInt(fieldValue(formData, 'rank'), 10);
  return {
    reference: fieldValue(formData, 'reference'),
    rank: Number.isInteger(rawRank) && rawRank >= 1 && rawRank <= 3 ? rawRank : 1,
    idempotencyKey: isUuid(idempotencyKey) ? idempotencyKey : '',
    echoKey: isOpaqueKey(echoKey) ? echoKey : null,
  };
}

/**
 * The `C-012` input a draft save builds from the fields.
 *
 * A select the resident has not reached posts `''`. That is an absent choice, not an empty member of an
 * enum, so it is left out of the request entirely: the merge keeps whatever the draft already held and a
 * first insert writes `null` rather than a value the enum column would refuse. An empty text field is
 * still the resident's own empty text and travels as it was typed.
 */
export function draftInput(fields: SubmissionFields, idempotencyKey: string) {
  return {
    ...(fields.draftId === null ? {} : { draftId: fields.draftId }),
    type: fields.type,
    body: fields.body,
    ...(fields.pillar === '' ? {} : { pillar: fields.pillar }),
    locationText: fields.locationText,
    locationScope: fields.locationScope,
    ...(fields.costBand === '' ? {} : { costBand: fields.costBand }),
    responsibleAuthority: fields.responsibleAuthority,
    containsNamedEntity: fields.containsNamedEntity,
    ...(idempotencyKey === '' ? {} : { idempotencyKey }),
  };
}

/** The `C-014` input a publication builds from the fields. */
export function publicationInput(
  fields: SubmissionFields,
  options: {
    readonly idempotencyKey: string;
    readonly similarSubmissionChoice?: 'backed' | 'continued';
  },
) {
  return {
    ...(fields.draftId === null ? {} : { draftId: fields.draftId }),
    type: fields.type,
    body: fields.body,
    pillar: fields.pillar,
    locationText: fields.locationText,
    locationScope: fields.locationScope,
    ...(fields.type === 'proposal' ? { costBand: fields.costBand } : {}),
    ...(fields.type === 'proposal' ? { responsibleAuthority: fields.responsibleAuthority } : {}),
    containsNamedEntity: fields.containsNamedEntity,
    ...(options.similarSubmissionChoice === undefined
      ? {}
      : { similarSubmissionChoice: options.similarSubmissionChoice }),
    ...(options.idempotencyKey === '' ? {} : { idempotencyKey: options.idempotencyKey }),
  };
}

/** Reads a returned draft into the form's fields. */
export function fieldsFromDraft(draft: SubmissionDraft): SubmissionFields {
  return {
    type: draft.type ?? 'issue',
    body: draft.body ?? '',
    pillar: draft.pillar ?? '',
    locationText: draft.locationText ?? '',
    locationScope: draft.locationScope === 'out_of_state' ? 'out_of_state' : 'in_state',
    costBand: draft.costBand ?? '',
    responsibleAuthority: draft.responsibleAuthority ?? '',
    containsNamedEntity: draft.containsNamedEntity === true,
    draftId: draft.id,
  };
}

/** The `sdr_` identifier form `C-001` gives a draft. */
export function isDraftIdentifier(value: string): boolean {
  return /^sdr_[0-9A-Z]{4,26}$/.test(value);
}

/** The opaque `echo` key form: 32 random bytes, hex. No person's value is ever in it. */
export function isOpaqueKey(value: string): boolean {
  return /^[0-9a-f]{64}$/.test(value);
}

/** A `C-001` public reference. */
export function isReference(value: string): boolean {
  return /^ODP-[0-9]{6}$/.test(value);
}

/** An `Idempotency-Key` is a UUID (`C-001`). */
export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}
