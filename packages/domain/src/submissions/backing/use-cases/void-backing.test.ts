/**
 * `C-085` anomaly adjudication (`FEAT-005`, `EVT-017`): a reviewer voids a confirmed backing as a state
 * change, the audit names the reviewer, and the event carries only the reason code.
 */
import { describe, expect, it } from 'vitest';
import { voidBacking } from './void-backing.ts';
import { createBackingHarness, fakeBacking, fakeBackingSubmission } from '../fakes.ts';
import type { SubmissionCaller } from '../../entities.ts';

const reviewer: SubmissionCaller = {
  kind: 'staff',
  staffId: 'stf_REVIEWER',
  role: 'moderator',
};
const submission = fakeBackingSubmission({
  id: 'sub_0001',
  reference: 'ODP-004821',
  authorId: 'mbr_AUTHOR',
});

describe('voidBacking', () => {
  it('voids an active backing, records the reviewer and emits EVT-017', async () => {
    const fakes = createBackingHarness({
      submissions: [submission],
      backings: [
        fakeBacking({ id: 'bkg_1001' }),
        fakeBacking({ id: 'bkg_1002', memberId: 'mbr_OTHER' }),
      ],
    });

    const result = await voidBacking(reviewer, fakes.ports, {
      backingId: 'bkg_1001',
      reasonCode: 'CONCENTRATED_NEW_ACCOUNTS',
    });

    expect(result).toMatchObject({
      ok: true,
      backing: { id: 'bkg_1001', submissionId: 'sub_0001', state: 'voided' },
      counts: { backingCount: 1, countState: 'published' },
    });
    expect(fakes.backings).toHaveLength(2);
    expect(fakes.audit[0]).toMatchObject({
      actorId: 'stf_REVIEWER',
      actorRole: 'moderator',
      action: 'backing.voided',
      reason: 'CONCENTRATED_NEW_ACCOUNTS',
    });
    expect(fakes.analytics).toEqual([
      {
        subject: { kind: 'member', memberId: 'mbr_MEMBER1' },
        name: 'backing_voided',
        properties: { reason_code: 'CONCENTRATED_NEW_ACCOUNTS' },
      },
    ]);
  });

  it('refuses a backing that is not active, and a backing that does not exist', async () => {
    const withdrawn = createBackingHarness({
      submissions: [submission],
      backings: [fakeBacking({ id: 'bkg_1001', state: 'withdrawn' })],
    });
    expect(
      await voidBacking(reviewer, withdrawn.ports, {
        backingId: 'bkg_1001',
        reasonCode: 'CONCENTRATED_WARD',
      }),
    ).toMatchObject({ ok: false, code: 'CONFLICT_ALREADY_DECIDED', cause: 'BACKING_NOT_ACTIVE' });

    const missing = createBackingHarness({ submissions: [submission] });
    expect(
      await voidBacking(reviewer, missing.ports, {
        backingId: 'bkg_9999',
        reasonCode: 'CONCENTRATED_WARD',
      }),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND', cause: 'BACKING_NOT_FOUND' });
  });

  it('needs a staff session and a stable reason code', async () => {
    const fakes = createBackingHarness({
      submissions: [submission],
      backings: [fakeBacking({ id: 'bkg_1001' })],
    });
    expect(
      await voidBacking({ kind: 'member', memberId: 'mbr_MEMBER1' }, fakes.ports, {
        backingId: 'bkg_1001',
        reasonCode: 'CONCENTRATED_WARD',
      }),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN_ROLE', cause: 'STAFF_SESSION_REQUIRED' });
    expect(
      await voidBacking({ kind: 'public' }, fakes.ports, {
        backingId: 'bkg_1001',
        reasonCode: 'CONCENTRATED_WARD',
      }),
    ).toMatchObject({ ok: false, code: 'UNAUTHENTICATED' });
    expect(
      await voidBacking(reviewer, fakes.ports, {
        backingId: 'bkg_1001',
        reasonCode: 'it looked odd',
      }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_FAILED' });
  });

  it('fails the void when the audit append fails', async () => {
    const fakes = createBackingHarness({
      submissions: [submission],
      backings: [fakeBacking({ id: 'bkg_1001' })],
      auditUnavailable: true,
    });
    expect(
      await voidBacking(reviewer, fakes.ports, {
        backingId: 'bkg_1001',
        reasonCode: 'CONCENTRATED_WARD',
      }),
    ).toMatchObject({ ok: false, code: 'SERVICE_DEGRADED', cause: 'AUDIT_APPEND_FAILED' });
  });
});
