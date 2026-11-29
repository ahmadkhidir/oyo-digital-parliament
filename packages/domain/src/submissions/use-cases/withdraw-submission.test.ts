/**
 * `C-015` tests: withdrawal is a state change, the backings stay recorded, a commitment stays in the
 * register marked, an open legal review refuses the change and names its review date.
 */
import { describe, expect, it } from 'vitest';
import { withdrawSubmission } from './withdraw-submission.ts';
import { createSubmissionHarness, fakeSubmission } from '../fakes.ts';
import type { SubmissionCaller } from '../entities.ts';

const caller: SubmissionCaller = { kind: 'member', memberId: 'mbr_MEMBER1' };
const member = { id: 'mbr_MEMBER1', wardStatus: 'resolved' as const, wardId: 'wrd_AGBOWO' };
const submission = fakeSubmission({
  id: 'sub_0001',
  reference: 'ODP-004821',
  authorId: 'mbr_MEMBER1',
  wardId: 'wrd_AGBOWO',
  status: 'decided',
});

function harness(overrides: Parameters<typeof createSubmissionHarness>[0] = {}) {
  return createSubmissionHarness({
    members: [member],
    submissions: [submission],
    ...overrides,
  });
}

describe('withdrawSubmission', () => {
  it('marks the submission withdrawn, keeps its backings and removes it from search', async () => {
    const fakes = harness({
      backings: { sub_0001: 37 },
      commitments: {
        sub_0001: {
          id: 'com_0001',
          withdrawnByAuthor: true,
          authorWithdrawnAt: '2026-11-20T11:02:00Z',
        },
      },
    });
    const result = await withdrawSubmission(caller, fakes.ports, { reference: 'ODP-004821' });

    expect(result).toEqual({
      ok: true,
      submission: {
        reference: 'ODP-004821',
        status: 'withdrawn',
        withdrawnAt: '2026-11-18T09:00:00Z',
      },
      backingsRetained: 37,
      commitment: {
        id: 'com_0001',
        withdrawnByAuthor: true,
        authorWithdrawnAt: '2026-11-18T09:00:00Z',
      },
    });
    expect(fakes.submissions[0]).toMatchObject({
      status: 'withdrawn',
      withdrawnAt: '2026-11-18T09:00:00Z',
    });
    expect(fakes.removedFromIndex).toEqual(['sub_0001']);
    expect(fakes.audit).toHaveLength(1);
    expect(fakes.audit[0]).toMatchObject({
      action: 'submission.withdrawn',
      entityId: 'sub_0001',
      reason: 'WITHDRAWN_BY_AUTHOR',
    });
  });

  it('leaves no commitment marker when no commitment exists', async () => {
    const fakes = harness();
    const result = await withdrawSubmission(caller, fakes.ports, { reference: 'ODP-004821' });
    expect(result).toMatchObject({ ok: true, commitment: null });
  });

  it('is a conflict when the submission is already withdrawn', async () => {
    const fakes = createSubmissionHarness({
      members: [member],
      submissions: [{ ...submission, status: 'withdrawn', withdrawnAt: '2026-11-17T00:00:00Z' }],
    });
    expect(
      await withdrawSubmission(caller, fakes.ports, { reference: 'ODP-004821' }),
    ).toMatchObject({
      ok: false,
      code: 'CONFLICT_ALREADY_DECIDED',
      cause: 'ALREADY_WITHDRAWN',
    });
    expect(fakes.audit).toEqual([]);
  });

  it('refuses a caller who is not the author', async () => {
    const fakes = harness();
    const other: SubmissionCaller = { kind: 'member', memberId: 'mbr_MEMBER2' };
    expect(await withdrawSubmission(other, fakes.ports, { reference: 'ODP-004821' })).toMatchObject(
      {
        ok: false,
        code: 'FORBIDDEN_ROLE',
        cause: 'NOT_THE_AUTHOR',
      },
    );
  });

  it('refuses while a legal review is open and names the review date', async () => {
    const fakes = harness({
      legalHolds: {
        sub_0001: { reviewId: 'lrv_0001', reviewAt: '2026-12-18T09:00:00Z' },
      },
    });
    const result = await withdrawSubmission(caller, fakes.ports, { reference: 'ODP-004821' });
    expect(result).toMatchObject({
      ok: false,
      code: 'LEGAL_HOLD',
      cause: 'LEGAL_REVIEW_OPEN',
      meta: { reviewDate: '2026-12-18T09:00:00Z' },
    });
    expect(fakes.submissions[0]?.status).toBe('decided');
  });

  it('answers NOT_FOUND for an unknown or malformed reference', async () => {
    const fakes = harness();
    expect(
      await withdrawSubmission(caller, fakes.ports, { reference: 'ODP-999999' }),
    ).toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
    });
    expect(await withdrawSubmission(caller, fakes.ports, { reference: 'nonsense' })).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
    });
  });

  it('keeps the author’s stated reason on the audit entry', async () => {
    const fakes = harness();
    await withdrawSubmission(caller, fakes.ports, {
      reference: 'ODP-004821',
      reason: 'The repair was completed privately.',
    });
    expect(fakes.audit[0]).toMatchObject({ reason: 'The repair was completed privately.' });
  });

  it('replays one answer for the same idempotency key', async () => {
    const fakes = harness();
    const input = {
      reference: 'ODP-004821',
      idempotencyKey: '66666666-6666-4666-8666-666666666666',
    };
    const first = await withdrawSubmission(caller, fakes.ports, input);
    const second = await withdrawSubmission(caller, fakes.ports, input);
    expect(second).toEqual(first);
    expect(fakes.audit).toHaveLength(1);
  });

  it('refuses the write when the audit append fails', async () => {
    const fakes = harness({ auditUnavailable: true });
    expect(
      await withdrawSubmission(caller, fakes.ports, { reference: 'ODP-004821' }),
    ).toMatchObject({
      ok: false,
      code: 'SERVICE_DEGRADED',
      cause: 'AUDIT_APPEND_FAILED',
    });
  });
});
