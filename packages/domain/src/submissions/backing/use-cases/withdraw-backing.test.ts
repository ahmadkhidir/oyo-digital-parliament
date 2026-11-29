/**
 * `C-018` backing withdrawal (`FEAT-005`): the count falls by one, the row stays recorded, a second
 * withdrawal is a conflict rather than an overwrite, and the event carries only the submission.
 */
import { describe, expect, it } from 'vitest';
import { withdrawBacking } from './withdraw-backing.ts';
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

describe('withdrawBacking', () => {
  it('changes the state to withdrawn, lowers the count and never deletes the row', async () => {
    const fakes = createBackingHarness({
      members: [fakeBackingMember({ id: 'mbr_MEMBER1' })],
      submissions: [submission],
      backings: [
        fakeBacking({ id: 'bkg_1001' }),
        fakeBacking({ id: 'bkg_1002', memberId: 'mbr_OTHER' }),
      ],
    });

    const result = await withdrawBacking(caller, fakes.ports, { reference: 'ODP-004821' });

    expect(result).toMatchObject({
      ok: true,
      backing: { id: 'bkg_1001', state: 'withdrawn' },
      counts: { backingCount: 1, countState: 'published' },
    });
    expect(fakes.backings).toHaveLength(2);
    expect(fakes.audit).toHaveLength(1);
    expect(fakes.audit[0]).toMatchObject({
      action: 'backing.withdrawn',
      entityType: 'Backing',
      entityId: 'bkg_1001',
    });
    expect(fakes.analytics).toEqual([
      {
        subject: { kind: 'member', memberId: 'mbr_MEMBER1' },
        name: 'backing_withdrawn',
        properties: { submission_id: 'sub_0001' },
      },
    ]);
  });

  it('answers NOT_FOUND when there is no active backing to withdraw', async () => {
    const none = createBackingHarness({
      members: [fakeBackingMember({ id: 'mbr_MEMBER1' })],
      submissions: [submission],
    });
    expect(await withdrawBacking(caller, none.ports, { reference: 'ODP-004821' })).toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
      cause: 'BACKING_NOT_FOUND',
    });

    const voided = createBackingHarness({
      members: [fakeBackingMember({ id: 'mbr_MEMBER1' })],
      submissions: [submission],
      backings: [fakeBacking({ id: 'bkg_1001', state: 'voided' })],
    });
    expect(await withdrawBacking(caller, voided.ports, { reference: 'ODP-004821' })).toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
      cause: 'BACKING_NOT_FOUND',
    });
  });

  it('refuses a second withdrawal as an already-decided conflict', async () => {
    const fakes = createBackingHarness({
      members: [fakeBackingMember({ id: 'mbr_MEMBER1' })],
      submissions: [submission],
      backings: [fakeBacking({ id: 'bkg_1001', state: 'withdrawn' })],
    });

    expect(await withdrawBacking(caller, fakes.ports, { reference: 'ODP-004821' })).toMatchObject({
      ok: false,
      code: 'CONFLICT_ALREADY_DECIDED',
      cause: 'BACKING_ALREADY_WITHDRAWN',
    });
  });

  it('replays the recorded answer for the same key', async () => {
    const fakes = createBackingHarness({
      members: [fakeBackingMember({ id: 'mbr_MEMBER1' })],
      submissions: [submission],
      backings: [fakeBacking({ id: 'bkg_1001' })],
    });
    const key = 'c1a2b3c4-d5e6-4f70-8a9b-0c1d2e3f4a5b';
    const first = await withdrawBacking(caller, fakes.ports, {
      reference: 'ODP-004821',
      idempotencyKey: key,
    });
    expect(
      await withdrawBacking(caller, fakes.ports, { reference: 'ODP-004821', idempotencyKey: key }),
    ).toEqual(first);
    expect(fakes.audit).toHaveLength(1);
  });

  it('keeps the count under review when the concentration rule still fires', async () => {
    const recent = Array.from({ length: 51 }, (_, index) =>
      fakeBackingMember({ id: `mbr_RECENT${index}`, createdAt: '2026-11-17T12:00:00Z' }),
    );
    const fakes = createBackingHarness({
      members: [fakeBackingMember({ id: 'mbr_MEMBER1' }), ...recent],
      submissions: [submission],
      backings: [
        fakeBacking({ id: 'bkg_1000' }),
        ...recent.map((member, index) =>
          fakeBacking({
            id: `bkg_${String(1001 + index)}`,
            memberId: member.id,
            createdAt: '2026-11-17T18:00:00Z',
          }),
        ),
      ],
    });

    expect(await withdrawBacking(caller, fakes.ports, { reference: 'ODP-004821' })).toMatchObject({
      ok: true,
      counts: { backingCount: 51, countState: 'under_review' },
    });
  });

  it('fails the withdrawal when the audit append fails', async () => {
    const fakes = createBackingHarness({
      members: [fakeBackingMember({ id: 'mbr_MEMBER1' })],
      submissions: [submission],
      backings: [fakeBacking({ id: 'bkg_1001' })],
      auditUnavailable: true,
    });
    expect(await withdrawBacking(caller, fakes.ports, { reference: 'ODP-004821' })).toMatchObject({
      ok: false,
      code: 'SERVICE_DEGRADED',
      cause: 'AUDIT_APPEND_FAILED',
    });
  });

  it('needs a member session and a real reference', async () => {
    const fakes = createBackingHarness({ submissions: [submission] });
    expect(
      await withdrawBacking({ kind: 'public' }, fakes.ports, { reference: 'ODP-004821' }),
    ).toMatchObject({ ok: false, code: 'UNAUTHENTICATED' });
    expect(await withdrawBacking(caller, fakes.ports, { reference: 'ODP-48' })).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
    });
  });
});
