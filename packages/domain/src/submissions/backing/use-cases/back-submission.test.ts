/**
 * `C-017` backing creation (`FEAT-005`): one backing per member, the resolved-ward requirement, the
 * author's exclusion, the ward and identity snapshots, the held count and the two events it writes.
 */
import { describe, expect, it } from 'vitest';
import { backSubmission } from './back-submission.ts';
import {
  createBackingHarness,
  fakeBacking,
  fakeBackingMember,
  fakeBackingSubmission,
} from '../fakes.ts';
import type { SubmissionCaller } from '../../entities.ts';

const caller: SubmissionCaller = { kind: 'member', memberId: 'mbr_MEMBER1' };
const submission = fakeBackingSubmission({
  id: 'sub_0001',
  reference: 'ODP-004821',
  authorId: 'mbr_AUTHOR',
});

describe('backSubmission', () => {
  it('records one backing with the ward and identity state it was given at', async () => {
    const fakes = createBackingHarness({
      members: [fakeBackingMember({ id: 'mbr_MEMBER1', identityState: 'checked' })],
      submissions: [submission],
    });

    const result = await backSubmission(caller, fakes.ports, { reference: 'ODP-004821' });

    expect(result).toMatchObject({
      ok: true,
      backing: {
        submissionId: 'sub_0001',
        memberId: 'mbr_MEMBER1',
        identityStateAtBacking: 'checked',
        wardIdAtBacking: 'wrd_AGBOWO',
        state: 'active',
        createdAt: '2026-11-18T09:00:00Z',
      },
      counts: {
        backingCount: 1,
        checkedBackingCount: 1,
        countState: 'published',
        wardSpread: [{ wardId: 'wrd_AGBOWO', count: 1 }],
      },
    });
    expect(fakes.audit).toHaveLength(1);
    expect(fakes.audit[0]).toMatchObject({
      actorId: 'mbr_MEMBER1',
      actorRole: 'member',
      action: 'backing.created',
      entityType: 'Backing',
    });
    expect(fakes.analytics).toEqual([
      {
        subject: { kind: 'member', memberId: 'mbr_MEMBER1' },
        locale: 'en-NG',
        name: 'backing_recorded',
        properties: {
          submission_id: 'sub_0001',
          identity_state_at_backing: 'checked',
        },
      },
    ]);
  });

  it('refuses a second active backing from the same member', async () => {
    const fakes = createBackingHarness({
      members: [fakeBackingMember({ id: 'mbr_MEMBER1' })],
      submissions: [submission],
      backings: [fakeBacking({ id: 'bkg_1001' })],
    });

    expect(await backSubmission(caller, fakes.ports, { reference: 'ODP-004821' })).toMatchObject({
      ok: false,
      code: 'CONFLICT_DUPLICATE_BACKING',
      fields: { submissionId: 'ALREADY_SET' },
    });
    expect(fakes.backings).toHaveLength(1);
  });

  it('lets a member back again after withdrawing, because the withdrawn row stays recorded', async () => {
    const fakes = createBackingHarness({
      members: [fakeBackingMember({ id: 'mbr_MEMBER1' })],
      submissions: [submission],
      backings: [fakeBacking({ id: 'bkg_1001', state: 'withdrawn' })],
    });

    const result = await backSubmission(caller, fakes.ports, { reference: 'ODP-004821' });
    expect(result).toMatchObject({ ok: true, counts: { backingCount: 1 } });
    expect(fakes.backings).toHaveLength(2);
  });

  it('never lets the author back their own submission', async () => {
    const fakes = createBackingHarness({
      members: [fakeBackingMember({ id: 'mbr_AUTHOR' })],
      submissions: [submission],
    });

    expect(
      await backSubmission({ kind: 'member', memberId: 'mbr_AUTHOR' }, fakes.ports, {
        reference: 'ODP-004821',
      }),
    ).toMatchObject({
      ok: false,
      code: 'POLICY_VIOLATION',
      cause: 'AUTHOR_CANNOT_BACK_OWN_SUBMISSION',
    });
  });

  it('refuses a member whose ward is unresolved, with the reason stated', async () => {
    const fakes = createBackingHarness({
      members: [fakeBackingMember({ id: 'mbr_MEMBER1', wardStatus: 'unresolved' })],
      submissions: [submission],
    });

    expect(await backSubmission(caller, fakes.ports, { reference: 'ODP-004821' })).toMatchObject({
      ok: false,
      code: 'POLICY_VIOLATION',
      cause: 'WARD_UNRESOLVED',
    });
    expect(fakes.backings).toHaveLength(0);
  });

  it('refuses a withdrawn submission and an unknown reference', async () => {
    const withdrawn = createBackingHarness({
      members: [fakeBackingMember({ id: 'mbr_MEMBER1' })],
      submissions: [{ ...submission, status: 'withdrawn' }],
    });
    expect(
      await backSubmission(caller, withdrawn.ports, { reference: 'ODP-004821' }),
    ).toMatchObject({ ok: false, code: 'POLICY_VIOLATION', cause: 'SUBMISSION_WITHDRAWN' });

    const missing = createBackingHarness({
      members: [fakeBackingMember({ id: 'mbr_MEMBER1' })],
    });
    expect(await backSubmission(caller, missing.ports, { reference: 'ODP-004821' })).toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
      cause: 'SUBMISSION_NOT_FOUND',
    });
    expect(
      await backSubmission(caller, missing.ports, { reference: 'not-a-reference' }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { reference: 'PATTERN_MISMATCH' },
    });
  });

  it('records the backing but holds the count when the day trips the concentration rule', async () => {
    const recent = Array.from({ length: 51 }, (_, index) =>
      fakeBackingMember({ id: `mbr_RECENT${index}`, createdAt: '2026-11-17T12:00:00Z' }),
    );
    const fakes = createBackingHarness({
      members: [fakeBackingMember({ id: 'mbr_MEMBER1' }), ...recent],
      submissions: [submission],
      backings: recent.map((member, index) =>
        fakeBacking({
          id: `bkg_${String(1000 + index)}`,
          memberId: member.id,
          createdAt: '2026-11-17T18:00:00Z',
        }),
      ),
    });

    const result = await backSubmission(caller, fakes.ports, { reference: 'ODP-004821' });
    expect(result).toMatchObject({
      ok: true,
      counts: { backingCount: 52, countState: 'under_review' },
    });
    expect(fakes.backings).toHaveLength(52);
  });

  it('refuses the two rate-limited buckets with the wait they name', async () => {
    const member = createBackingHarness({
      members: [fakeBackingMember({ id: 'mbr_MEMBER1' })],
      submissions: [submission],
      rateLimited: 'member',
    });
    expect(await backSubmission(caller, member.ports, { reference: 'ODP-004821' })).toMatchObject({
      ok: false,
      code: 'RATE_LIMITED',
      cause: 'BACKING_LIMITED',
      meta: { retryAfterSeconds: 3600 },
    });

    const ward = createBackingHarness({
      members: [fakeBackingMember({ id: 'mbr_MEMBER1' })],
      submissions: [submission],
      rateLimited: 'ward',
    });
    expect(await backSubmission(caller, ward.ports, { reference: 'ODP-004821' })).toMatchObject({
      ok: false,
      code: 'RATE_LIMITED',
      cause: 'WARD_BACKING_LIMITED',
    });
  });

  it('replays the recorded answer for the same key and refuses the same key for a new payload', async () => {
    const fakes = createBackingHarness({
      members: [fakeBackingMember({ id: 'mbr_MEMBER1' })],
      submissions: [submission, fakeBackingSubmission({ id: 'sub_0002', reference: 'ODP-004822' })],
    });

    const first = await backSubmission(caller, fakes.ports, {
      reference: 'ODP-004821',
      idempotencyKey: '8d0f3a38-8f1f-4e3b-9c4e-1c2a5b6d7e8f',
    });
    const replay = await backSubmission(caller, fakes.ports, {
      reference: 'ODP-004821',
      idempotencyKey: '8d0f3a38-8f1f-4e3b-9c4e-1c2a5b6d7e8f',
    });
    expect(replay).toEqual(first);
    expect(fakes.backings).toHaveLength(1);
    expect(fakes.audit).toHaveLength(1);

    expect(
      await backSubmission(caller, fakes.ports, {
        reference: 'ODP-004822',
        idempotencyKey: '8d0f3a38-8f1f-4e3b-9c4e-1c2a5b6d7e8f',
      }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      cause: 'IDEMPOTENCY_KEY_REUSED',
    });
  });

  it('queues the write durably when the primary store refuses, rather than losing the action', async () => {
    const fakes = createBackingHarness({
      members: [fakeBackingMember({ id: 'mbr_MEMBER1' })],
      submissions: [submission],
      storeUnavailable: true,
    });

    expect(
      await backSubmission(caller, fakes.ports, {
        reference: 'ODP-004821',
        idempotencyKey: '8d0f3a38-8f1f-4e3b-9c4e-1c2a5b6d7e8f',
      }),
    ).toMatchObject({ ok: true, queued: true, durable: true, queuedWriteId: 'qwr_0001' });
    expect(fakes.queued).toEqual([
      { kind: 'backing.create', idempotencyKey: '8d0f3a38-8f1f-4e3b-9c4e-1c2a5b6d7e8f' },
    ]);
  });

  it('fails the write when the audit append fails and keeps the analytics failure harmless', async () => {
    const auditDown = createBackingHarness({
      members: [fakeBackingMember({ id: 'mbr_MEMBER1' })],
      submissions: [submission],
      auditUnavailable: true,
    });
    expect(
      await backSubmission(caller, auditDown.ports, { reference: 'ODP-004821' }),
    ).toMatchObject({ ok: false, code: 'SERVICE_DEGRADED', cause: 'AUDIT_APPEND_FAILED' });

    const analyticsDown = createBackingHarness({
      members: [fakeBackingMember({ id: 'mbr_MEMBER1' })],
      submissions: [submission],
      analyticsUnavailable: true,
    });
    expect(
      await backSubmission(caller, analyticsDown.ports, { reference: 'ODP-004821' }),
    ).toMatchObject({ ok: true });
  });

  it('needs a member session', async () => {
    const fakes = createBackingHarness({ submissions: [submission] });
    expect(
      await backSubmission({ kind: 'public' }, fakes.ports, { reference: 'ODP-004821' }),
    ).toMatchObject({ ok: false, code: 'UNAUTHENTICATED' });
    expect(
      await backSubmission({ kind: 'staff', staffId: 'stf_1', role: 'moderator' }, fakes.ports, {
        reference: 'ODP-004821',
      }),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN_ROLE' });
  });
});
