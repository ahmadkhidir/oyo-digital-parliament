/**
 * `C-015` tests: withdrawal is a state change, the backings stay recorded, a commitment stays in the
 * register marked, an open legal review refuses the change and names its review date, and every
 * public copy the withdrawal makes stale is cleared on the next cached read (`C-075`).
 */
import { describe, expect, it } from 'vitest';
import { withdrawSubmission } from './withdraw-submission.ts';
import {
  createFakeGenerationCache,
  createSubmissionHarness,
  fakeSubmission,
  FAKE_NOW,
  type FakeGenerationCache,
  type SubmissionHarness,
} from '../fakes.ts';
import { ledgerOutcomeLabel } from '../../reporting/policies.ts';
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

/**
 * One cached ledger read, derived the way `C-025` derives it, through the family a withdrawal clears.
 *
 * The test keeps the copy in the same generation-keyed cache the deployable uses, so the second read
 * can only see the new label when the write bumped `public_ledger`.
 */
function readCachedLedger(fakes: SubmissionHarness, cache: FakeGenerationCache) {
  return cache.read({
    family: 'public_ledger',
    variant: 'ledger~w~all~n~20',
    load: async () => ({
      asAt: FAKE_NOW,
      entries: fakes.submissions
        .filter((row) => row.locationScope === 'in_state')
        .map((row) => ({
          reference: row.reference,
          outcomeLabel: ledgerOutcomeLabel({
            status: row.status,
            hasDeclineDecision: false,
            liveDecisionType: null,
          }),
        })),
    }),
  });
}

/** One cached register read, through the family a withdrawal with a commitment clears. */
function readCachedRegister(fakes: SubmissionHarness, cache: FakeGenerationCache) {
  return cache.read({
    family: 'commitment_register',
    variant: 'register~w~all~lga~all~p~all~s~all~n~20',
    load: async () => ({
      asAt: FAKE_NOW,
      rows: [...fakes.commitments.entries()].map(([submissionId, marker]) => ({
        submissionId,
        withdrawnByAuthor: marker.withdrawnByAuthor,
        authorWithdrawnAt: marker.authorWithdrawnAt,
      })),
    }),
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
      invalidated: [
        'public_ledger',
        'commitment_register',
        'search_results',
        'ward_report',
      ],
    });
    expect(fakes.invalidations).toEqual([
      { family: 'public_ledger' },
      { family: 'commitment_register' },
      { family: 'search_results' },
      { family: 'ward_report', scopeId: 'wrd_AGBOWO' },
    ]);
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

  it('clears the register only when the submission has a commitment', async () => {
    const without = harness();
    await withdrawSubmission(caller, without.ports, { reference: 'ODP-004821' });
    expect(without.invalidations).toEqual([
      { family: 'public_ledger' },
      { family: 'search_results' },
      { family: 'ward_report', scopeId: 'wrd_AGBOWO' },
    ]);

    const withCommitment = harness({
      commitments: {
        sub_0001: {
          id: 'com_0001',
          withdrawnByAuthor: true,
          authorWithdrawnAt: '2026-11-20T11:02:00Z',
        },
      },
    });
    await withdrawSubmission(caller, withCommitment.ports, { reference: 'ODP-004821' });
    expect(withCommitment.invalidations.map((scope) => scope.family)).toContain(
      'commitment_register',
    );
  });

  it('clears no ward report for a submission that names no ward', async () => {
    const fakes = createSubmissionHarness({
      members: [{ id: 'mbr_MEMBER1', wardStatus: 'unresolved' }],
      submissions: [
        fakeSubmission({
          id: 'sub_0001',
          reference: 'ODP-004821',
          authorId: 'mbr_MEMBER1',
          status: 'decided',
        }),
      ],
    });
    const result = await withdrawSubmission(caller, fakes.ports, { reference: 'ODP-004821' });
    expect(result).toMatchObject({ ok: true });
    expect(fakes.invalidations.map((scope) => scope.family)).not.toContain('ward_report');
  });

  it('succeeds when the cache refuses and states that nothing was invalidated', async () => {
    const fakes = harness({ cacheUnavailable: true });
    const result = await withdrawSubmission(caller, fakes.ports, { reference: 'ODP-004821' });
    expect(result).toMatchObject({ ok: true, invalidated: [] });
    expect(fakes.invalidations).toEqual([]);
    expect(fakes.submissions[0]).toMatchObject({ status: 'withdrawn' });
  });

  it('serves the withdrawn label and marker on the next cached read', async () => {
    const cache = createFakeGenerationCache();
    const fakes = createSubmissionHarness({
      members: [member],
      submissions: [
        fakeSubmission({
          id: 'sub_0001',
          reference: 'ODP-004821',
          authorId: 'mbr_MEMBER1',
          wardId: 'wrd_AGBOWO',
          status: 'awaiting_decision',
          submittedAt: '2026-10-20T09:00:00Z',
        }),
      ],
      commitments: {
        sub_0001: {
          id: 'com_0001',
          withdrawnByAuthor: true,
          authorWithdrawnAt: '2026-11-20T11:02:00Z',
        },
      },
      cache: cache.invalidator,
    });

    const ledgerBefore = await readCachedLedger(fakes, cache);
    const registerBefore = await readCachedRegister(fakes, cache);
    expect(ledgerBefore.entries[0]?.outcomeLabel).toBe('unanswered');
    expect(registerBefore.rows[0]?.authorWithdrawnAt).toBe('2026-11-20T11:02:00Z');

    const result = await withdrawSubmission(caller, fakes.ports, { reference: 'ODP-004821' });
    expect(result).toMatchObject({
      ok: true,
      invalidated: ['public_ledger', 'commitment_register', 'search_results', 'ward_report'],
    });

    const ledgerAfter = await readCachedLedger(fakes, cache);
    const registerAfter = await readCachedRegister(fakes, cache);
    // The copy that follows carries the label derived after the write, never the superseded one.
    expect(ledgerAfter.entries[0]?.outcomeLabel).toBe('withdrawn');
    expect(registerAfter.rows[0]?.authorWithdrawnAt).toBe(FAKE_NOW);
    // Every copy still states the instant its figures are true at (`C-025`).
    expect(ledgerAfter.asAt).toBe(FAKE_NOW);
    expect(registerAfter.asAt).toBe(FAKE_NOW);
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
