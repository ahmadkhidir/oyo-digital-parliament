/**
 * The `similar_submission` payload rules (`C-079`, `FEAT-003`).
 */
import { describe, expect, it } from 'vitest';

import { readSimilarSubmissionPayload, SIMILAR_DRAFT_BODY_MAX_LENGTH } from './index.ts';

const WARD = 'wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM';

const DRAFT =
  'The borehole at Agbowo market has been dry since March and the women selling there buy water from vendors.';

function payload(
  overrides: Record<string, string | number | boolean | undefined> = {},
): Record<string, string | number | boolean> {
  const fields: Record<string, string | number | boolean> = {
    draftBody: DRAFT,
    wardId: WARD,
    type: 'proposal',
    pillar: 'infrastructure',
  };
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete fields[key];
    else fields[key] = value;
  }
  return fields;
}

describe('readSimilarSubmissionPayload', () => {
  it('defaults the candidate limit to three', () => {
    expect(readSimilarSubmissionPayload(payload())).toEqual({
      ok: true,
      value: {
        draftBody: DRAFT,
        wardId: WARD,
        type: 'proposal',
        pillar: 'infrastructure',
        candidateLimit: 3,
      },
    });
  });

  it('keeps the resident wording verbatim and accepts a lower limit', () => {
    expect(
      readSimilarSubmissionPayload(payload({ draftBody: `  ${DRAFT}  `, candidateLimit: 2 })),
    ).toEqual({
      ok: true,
      value: {
        draftBody: `  ${DRAFT}  `,
        wardId: WARD,
        type: 'proposal',
        pillar: 'infrastructure',
        candidateLimit: 2,
      },
    });
  });

  it('accepts an issue as well as a proposal', () => {
    const read = readSimilarSubmissionPayload(payload({ type: 'issue', pillar: 'security' }));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.value.type).toBe('issue');
    expect(read.value.pillar).toBe('security');
  });

  it('refuses a missing or empty draft body', () => {
    expect(readSimilarSubmissionPayload(payload({ draftBody: undefined }))).toEqual({
      ok: false,
      fields: { draftBody: 'REQUIRED' },
    });
    expect(readSimilarSubmissionPayload(payload({ draftBody: '   ' }))).toEqual({
      ok: false,
      fields: { draftBody: 'REQUIRED' },
    });
  });

  it('refuses a draft longer than the body limit schema.md fixes', () => {
    expect(
      readSimilarSubmissionPayload(
        payload({ draftBody: 'a'.repeat(SIMILAR_DRAFT_BODY_MAX_LENGTH + 1) }),
      ),
    ).toEqual({ ok: false, fields: { draftBody: 'TOO_LONG' } });
  });

  it('refuses a missing or malformed ward identifier', () => {
    expect(readSimilarSubmissionPayload(payload({ wardId: undefined }))).toEqual({
      ok: false,
      fields: { wardId: 'REQUIRED' },
    });
    expect(readSimilarSubmissionPayload(payload({ wardId: 'Ibadan North' }))).toEqual({
      ok: false,
      fields: { wardId: 'PATTERN_MISMATCH' },
    });
  });

  it('refuses a type or pillar outside the schema enums', () => {
    expect(readSimilarSubmissionPayload(payload({ type: undefined }))).toEqual({
      ok: false,
      fields: { type: 'REQUIRED' },
    });
    expect(readSimilarSubmissionPayload(payload({ type: 'petition' }))).toEqual({
      ok: false,
      fields: { type: 'ENUM_MISMATCH' },
    });
    expect(readSimilarSubmissionPayload(payload({ pillar: undefined }))).toEqual({
      ok: false,
      fields: { pillar: 'REQUIRED' },
    });
    expect(readSimilarSubmissionPayload(payload({ pillar: 'sports' }))).toEqual({
      ok: false,
      fields: { pillar: 'ENUM_MISMATCH' },
    });
  });

  it('refuses a candidate limit above three, below one, or not a whole number', () => {
    expect(readSimilarSubmissionPayload(payload({ candidateLimit: 4 }))).toEqual({
      ok: false,
      fields: { candidateLimit: 'OUT_OF_BAND' },
    });
    expect(readSimilarSubmissionPayload(payload({ candidateLimit: 0 }))).toEqual({
      ok: false,
      fields: { candidateLimit: 'OUT_OF_BAND' },
    });
    expect(readSimilarSubmissionPayload(payload({ candidateLimit: 1.5 }))).toEqual({
      ok: false,
      fields: { candidateLimit: 'OUT_OF_BAND' },
    });
  });

  it('names every offending field at once', () => {
    expect(
      readSimilarSubmissionPayload({
        draftBody: '',
        wardId: 'wrd_',
        type: 'petition',
        pillar: 'sports',
        candidateLimit: 9,
      }),
    ).toEqual({
      ok: false,
      fields: {
        draftBody: 'REQUIRED',
        wardId: 'PATTERN_MISMATCH',
        type: 'ENUM_MISMATCH',
        pillar: 'ENUM_MISMATCH',
        candidateLimit: 'OUT_OF_BAND',
      },
    });
  });
});
