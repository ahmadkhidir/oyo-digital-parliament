/**
 * The `similar_submission` result rules (`C-079`, `FEAT-003`).
 */
import { describe, expect, it } from 'vitest';

import { readSimilarSubmissionResult, type SimilarSubmissionPayload } from './index.ts';

const A = 'sub_01J9Z4P1Q2R3S4T5V6W7X8Y9ZA';
const B = 'sub_01J9Z4Q2R3S4T5V6W7X8Y9ZAB';
const C = 'sub_01J9Z4R3S4T5V6W7X8Y9ZABC';

const payload: SimilarSubmissionPayload = {
  draftBody: 'The borehole at Agbowo market has been dry since March.',
  wardId: 'wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM',
  type: 'proposal',
  pillar: 'infrastructure',
  candidateLimit: 3,
};

describe('readSimilarSubmissionResult', () => {
  it('orders candidates by rank and allows an empty list', () => {
    expect(
      readSimilarSubmissionResult(
        {
          candidates: [
            { submissionId: B, similarityScore: 0.74, rank: 2 },
            { submissionId: A, similarityScore: 0.91, rank: 1 },
          ],
        },
        payload,
      ),
    ).toEqual({
      candidates: [
        { submissionId: A, similarityScore: 0.91, rank: 1 },
        { submissionId: B, similarityScore: 0.74, rank: 2 },
      ],
    });

    expect(readSimilarSubmissionResult({ candidates: [] }, payload)).toEqual({ candidates: [] });
  });

  it('accepts a list bounded by the requested limit rather than the ceiling', () => {
    expect(
      readSimilarSubmissionResult(
        { candidates: [{ submissionId: A, similarityScore: 0.5, rank: 1 }] },
        { ...payload, candidateLimit: 1 },
      ),
    ).toEqual({ candidates: [{ submissionId: A, similarityScore: 0.5, rank: 1 }] });
  });

  it('rejects an answer with more candidates than were asked for', () => {
    expect(
      readSimilarSubmissionResult(
        {
          candidates: [
            { submissionId: A, similarityScore: 0.9, rank: 1 },
            { submissionId: B, similarityScore: 0.8, rank: 2 },
            { submissionId: C, similarityScore: 0.7, rank: 3 },
          ],
        },
        { ...payload, candidateLimit: 2 },
      ),
    ).toBeNull();
  });

  it('rejects a repeated submission, an identifier outside the C-001 form and a rank gap', () => {
    expect(
      readSimilarSubmissionResult(
        {
          candidates: [
            { submissionId: A, similarityScore: 0.9, rank: 1 },
            { submissionId: A, similarityScore: 0.8, rank: 2 },
          ],
        },
        payload,
      ),
    ).toBeNull();

    expect(
      readSimilarSubmissionResult(
        { candidates: [{ submissionId: 'the market borehole', similarityScore: 0.9, rank: 1 }] },
        payload,
      ),
    ).toBeNull();

    expect(
      readSimilarSubmissionResult(
        { candidates: [{ submissionId: A, similarityScore: 0.9, rank: 2 }] },
        payload,
      ),
    ).toBeNull();
  });

  it('rejects a score outside zero to one and a rank that is not a positive whole number', () => {
    for (const similarityScore of [-0.1, 1.1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        readSimilarSubmissionResult(
          { candidates: [{ submissionId: A, similarityScore, rank: 1 }] },
          payload,
        ),
      ).toBeNull();
    }

    for (const rank of [0, 1.5]) {
      expect(
        readSimilarSubmissionResult(
          { candidates: [{ submissionId: A, similarityScore: 0.9, rank }] },
          payload,
        ),
      ).toBeNull();
    }
  });

  it('rejects anything that is not a candidates list', () => {
    expect(readSimilarSubmissionResult(null, payload)).toBeNull();
    expect(readSimilarSubmissionResult({ candidates: 'three good ones' }, payload)).toBeNull();
    expect(readSimilarSubmissionResult({ candidates: [null] }, payload)).toBeNull();
    expect(
      readSimilarSubmissionResult({ candidates: [{ submissionId: A, rank: 1 }] }, payload),
    ).toBeNull();
  });
});
