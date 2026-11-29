/**
 * `C-072` `findSimilar` tests: the deterministic fallback ranks the ward's record, never offers the
 * member's own submission, and returns nothing rather than blocking publication.
 */
import { describe, expect, it } from 'vitest';
import { findSimilarSubmissions } from './find-similar-submissions.ts';
import { createSubmissionHarness, fakeSubmission } from '../fakes.ts';
import type { SubmissionCaller } from '../entities.ts';

const caller: SubmissionCaller = { kind: 'member', memberId: 'mbr_MEMBER1' };
const member = { id: 'mbr_MEMBER1', wardId: 'wrd_AGBOWO', wardStatus: 'resolved' as const };
const BODY =
  'The borehole at Agbowo market has been dry since March and the women selling there buy water from vendors.';

const related = fakeSubmission({
  id: 'sub_0001',
  reference: 'ODP-004801',
  authorId: 'mbr_MEMBER2',
  wardId: 'wrd_AGBOWO',
  body: 'The borehole at Agbowo market has been dry since March and the queue at the next one is long.',
});
const unrelated = fakeSubmission({
  id: 'sub_0002',
  reference: 'ODP-004802',
  authorId: 'mbr_MEMBER3',
  wardId: 'wrd_AGBOWO',
  type: 'proposal',
  body: 'The secondary school roof leaks during the rains and the classrooms flood.',
});
const otherWard = fakeSubmission({
  id: 'sub_0003',
  reference: 'ODP-004803',
  authorId: 'mbr_MEMBER4',
  wardId: 'wrd_ELSEWHERE',
  body: BODY,
});

describe('findSimilarSubmissions', () => {
  it('offers the related submission in the same ward, with its backing count and rank', async () => {
    const fakes = createSubmissionHarness({
      members: [member],
      submissions: [related, unrelated, otherWard],
      backings: { sub_0001: 12 },
    });
    const result = await findSimilarSubmissions(caller, fakes.ports, { body: BODY });
    expect(result).toMatchObject({
      ok: true,
      candidates: [
        {
          submissionId: 'sub_0001',
          reference: 'ODP-004801',
          backingCount: 12,
          rank: 1,
        },
      ],
    });
  });

  it('never offers the member’s own submission', async () => {
    const own = fakeSubmission({
      id: 'sub_0001',
      reference: 'ODP-004801',
      authorId: 'mbr_MEMBER1',
      wardId: 'wrd_AGBOWO',
      body: BODY,
    });
    const fakes = createSubmissionHarness({ members: [member], submissions: [own] });
    expect(await findSimilarSubmissions(caller, fakes.ports, { body: BODY })).toEqual({
      ok: true,
      candidates: [],
    });
  });

  it('returns nothing when the ward is unresolved, rather than refusing publication', async () => {
    const fakes = createSubmissionHarness({
      members: [{ id: 'mbr_MEMBER1', wardStatus: 'unresolved' }],
      submissions: [related],
    });
    expect(await findSimilarSubmissions(caller, fakes.ports, { body: BODY })).toEqual({
      ok: true,
      candidates: [],
    });
  });

  it('refuses a candidate ceiling above three', async () => {
    const fakes = createSubmissionHarness({ members: [member] });
    expect(
      await findSimilarSubmissions(caller, fakes.ports, { body: BODY, candidateLimit: 4 }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { candidateLimit: 'OUT_OF_BAND' },
    });
  });

  it('offers at most the ceiling, ranked', async () => {
    const second = fakeSubmission({
      id: 'sub_0004',
      reference: 'ODP-004804',
      authorId: 'mbr_MEMBER5',
      wardId: 'wrd_AGBOWO',
      body: 'The borehole at Agbowo market has been dry for months and the vendors are busy.',
    });
    const fakes = createSubmissionHarness({
      members: [member],
      submissions: [related, second],
    });
    const result = await findSimilarSubmissions(caller, fakes.ports, {
      body: BODY,
      candidateLimit: 1,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]?.rank).toBe(1);
  });
});
