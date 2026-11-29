/**
 * `C-023` tests: the public record derives its overdue state, never shows a held body, and never shows
 * a removed or held comment.
 */
import { describe, expect, it } from 'vitest';
import { readSubmissionRecord } from './read-submission-record.ts';
import { createSubmissionHarness, fakeSubmission } from '../fakes.ts';
import type { SubmissionCaller, SubmissionRecordData } from '../entities.ts';

const publicCaller: SubmissionCaller = { kind: 'public' };

function record(overrides: Partial<SubmissionRecordData['submission']> = {}): SubmissionRecordData {
  return {
    submission: {
      id: 'sub_0001',
      reference: 'ODP-004821',
      authorDisplayName: 'Seun A.',
      ward: { id: 'wrd_AGBOWO', name: 'Ward IV, Agbowo', localGovernmentArea: 'Ibadan North' },
      type: 'proposal',
      body: 'The borehole at Agbowo market has been dry since March and the queue is long.',
      pillar: 'infrastructure',
      locationText: 'Agbowo market',
      locationScope: 'in_state',
      costBand: '5m_to_20m',
      responsibleAuthority: 'Ibadan North Local Government',
      status: 'awaiting_decision',
      source: 'web',
      submittedAt: '2026-11-01T09:00:00Z',
      backing: {
        backingCount: 55,
        checkedBackingCount: 22,
        countState: 'published',
        wardSpread: [],
      },
      ...overrides,
    },
    decision: null,
    supersededDecisions: [],
    commitment: null,
    legalNote: null,
    discussion: {
      locked: false,
      comments: [
        {
          id: 'cmt_0001',
          body: 'Same at the next street.',
          authorDisplayName: 'Bola',
          status: 'published',
          createdAt: '2026-11-02T09:00:00Z',
        },
        {
          id: 'cmt_0002',
          body: 'Removed text',
          authorDisplayName: 'Tunde',
          status: 'removed',
          createdAt: '2026-11-03T09:00:00Z',
        },
      ],
      nextCursor: null,
    },
  };
}

describe('readSubmissionRecord', () => {
  it('returns the record and derives overdue from the clock', async () => {
    const fakes = createSubmissionHarness({
      records: { 'ODP-004821': record() },
      submissions: [fakeSubmission({ id: 'sub_0001', reference: 'ODP-004821', authorId: 'mbr_1' })],
    });
    const result = await readSubmissionRecord(publicCaller, fakes.ports, {
      reference: 'ODP-004821',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // Submitted 1 November; the fake clock is 18 November, inside the twenty-one days.
    expect(result.record.submission.overdue).toBe(false);
    expect(result.record.submission.authorDisplayName).toBe('Seun A.');
    expect(result.record.discussion.comments.map((comment) => comment.id)).toEqual(['cmt_0001']);
    expect(result.page).toEqual({ nextCursor: null, hasMore: false });
  });

  it('marks a record past twenty-one days overdue', async () => {
    const fakes = createSubmissionHarness({
      records: { 'ODP-004821': record({ submittedAt: '2026-10-01T09:00:00Z' }) },
    });
    const result = await readSubmissionRecord(publicCaller, fakes.ports, {
      reference: 'ODP-004821',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.record.submission.overdue).toBe(true);
  });

  it('never returns a held body, and returns the legal note instead', async () => {
    const fakes = createSubmissionHarness({
      records: {
        'ODP-004821': {
          ...record({ status: 'withheld' }),
          legalNote: 'This submission is held for legal review before it is published.',
        },
      },
    });
    const result = await readSubmissionRecord(publicCaller, fakes.ports, {
      reference: 'ODP-004821',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.record.submission.body).toBe('');
    expect(result.record.legalNote).toContain('held for legal review');
  });

  it('answers NOT_FOUND for an unknown reference and refuses a malformed one the same way', async () => {
    const fakes = createSubmissionHarness({});
    expect(
      await readSubmissionRecord(publicCaller, fakes.ports, { reference: 'ODP-009999' }),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(
      await readSubmissionRecord(publicCaller, fakes.ports, { reference: 'wrong' }),
    ).toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
    });
  });

  it('refuses a comment page size above the maximum', async () => {
    const fakes = createSubmissionHarness({ records: { 'ODP-004821': record() } });
    expect(
      await readSubmissionRecord(publicCaller, fakes.ports, {
        reference: 'ODP-004821',
        commentLimit: 51,
      }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { commentLimit: 'OUT_OF_BAND' },
    });
  });
});
