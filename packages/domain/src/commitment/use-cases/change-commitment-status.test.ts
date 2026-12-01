/**
 * Changing a commitment status (`C-045`, `FEAT-007`, `EVT-028`).
 */
import { describe, expect, it } from 'vitest';
import { createCommitmentHarness, fakeCommitment } from '../fakes.ts';
import { changeCommitmentStatus } from './change-commitment-status.ts';

const caller = { staffId: 'stf_0001', role: 'response_staff' as const };

function harness() {
  return createCommitmentHarness({
    commitments: [
      fakeCommitment({ id: 'com_0001', decisionId: 'dec_0001', submissionId: 'sub_0001' }),
    ],
  });
}

describe('changeCommitmentStatus', () => {
  it('moves the commitment, records the change and reports the movement', async () => {
    const fixture = harness();

    const result = await changeCommitmentStatus(caller, fixture.ports, {
      commitmentId: 'com_0001',
      toStatus: 'slipped',
      reason: 'The appropriation line was not released in the first quarter.',
    });

    expect(result).toMatchObject({
      ok: true,
      commitment: {
        id: 'com_0001',
        status: 'slipped',
        statusReason: 'The appropriation line was not released in the first quarter.',
        updatedAt: '2026-12-19T10:00:00Z',
      },
      statusChange: {
        commitmentId: 'com_0001',
        fromStatus: 'committed',
        toStatus: 'slipped',
        changedById: 'stf_0001',
      },
    });
    expect(fixture.commitments[0]?.status).toBe('slipped');
    expect(fixture.statusChanges).toHaveLength(1);
    expect(fixture.audit[0]).toMatchObject({
      action: 'commitment.status_changed',
      entityType: 'Commitment',
      entityId: 'com_0001',
    });
    expect(fixture.analytics[0]).toEqual({
      name: 'commitment_status_changed',
      properties: { from_status: 'committed', to_status: 'slipped', reason_present: true },
      subject: { kind: 'staff', staffId: 'stf_0001' },
    });
    expect(fixture.invalidations.map((entry) => entry.family)).toEqual([
      'commitment_register',
      'public_ledger',
      'ward_report',
    ]);
  });

  it('requires a stated reason on every destination, not only on a slip or a drop', async () => {
    for (const toStatus of ['delivered', 'slipped', 'dropped'] as const) {
      const fixture = harness();

      expect(
        await changeCommitmentStatus(caller, fixture.ports, {
          commitmentId: 'com_0001',
          toStatus,
        }),
      ).toMatchObject({
        ok: false,
        code: 'VALIDATION_FAILED',
        fields: { reason: 'REQUIRED' },
      });
      expect(fixture.commitments[0]?.status).toBe('committed');
      expect(fixture.statusChanges).toHaveLength(0);
      expect(fixture.audit).toHaveLength(0);
    }

    // A return to `committed` is a move like any other and states its reason too.
    const reopened = createCommitmentHarness({
      commitments: [
        fakeCommitment({
          id: 'com_0002',
          decisionId: 'dec_0002',
          submissionId: 'sub_0002',
          status: 'slipped',
        }),
      ],
    });
    expect(
      await changeCommitmentStatus(caller, reopened.ports, {
        commitmentId: 'com_0002',
        toStatus: 'committed',
      }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { reason: 'REQUIRED' },
    });
    expect(reopened.commitments[0]?.status).toBe('slipped');
  });

  it('refuses a reason that is only whitespace', async () => {
    const fixture = harness();

    expect(
      await changeCommitmentStatus(caller, fixture.ports, {
        commitmentId: 'com_0001',
        toStatus: 'delivered',
        reason: '   ',
      }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { reason: 'REQUIRED' },
    });
  });

  it('records the stated reason with a delivery', async () => {
    const fixture = harness();

    const result = await changeCommitmentStatus(caller, fixture.ports, {
      commitmentId: 'com_0001',
      toStatus: 'delivered',
      reason: 'The ward borehole was commissioned on 3 December.',
    });

    expect(result).toMatchObject({
      ok: true,
      commitment: {
        status: 'delivered',
        statusReason: 'The ward borehole was commissioned on 3 December.',
      },
      statusChange: { fromStatus: 'committed', toStatus: 'delivered' },
    });
    expect(fixture.analytics[0]?.properties.reason_present).toBe(true);
  });

  it('keeps a dropped commitment in the register with its reason', async () => {
    const fixture = harness();

    const result = await changeCommitmentStatus(caller, fixture.ports, {
      commitmentId: 'com_0001',
      toStatus: 'dropped',
      reason: 'The contractor withdrew and the line was reallocated.',
    });

    expect(result).toMatchObject({ ok: true, commitment: { status: 'dropped' } });
    expect(fixture.commitments).toHaveLength(1);
    expect(fixture.commitments[0]).toMatchObject({
      status: 'dropped',
      statusReason: 'The contractor withdrew and the line was reallocated.',
    });
  });

  it('refuses a same-status change and an unknown commitment', async () => {
    const fixture = harness();
    expect(
      await changeCommitmentStatus(caller, fixture.ports, {
        commitmentId: 'com_0001',
        toStatus: 'committed',
        reason: 'Nothing about the promise has changed.',
      }),
    ).toMatchObject({ ok: false, code: 'CONFLICT_ALREADY_DECIDED', cause: 'STATUS_UNCHANGED' });

    expect(
      await changeCommitmentStatus(caller, fixture.ports, {
        commitmentId: 'com_9999',
        toStatus: 'delivered',
        reason: 'The work finished on the promised date.',
      }),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('answers a store that cannot record the move as a degraded service', async () => {
    const fixture = createCommitmentHarness({
      commitments: [
        fakeCommitment({ id: 'com_0001', decisionId: 'dec_0001', submissionId: 'sub_0001' }),
      ],
      storeUnavailable: true,
    });

    expect(
      await changeCommitmentStatus(caller, fixture.ports, {
        commitmentId: 'com_0001',
        toStatus: 'delivered',
        reason: 'The work finished on the promised date.',
      }),
    ).toMatchObject({ ok: false, code: 'SERVICE_DEGRADED' });
    expect(fixture.commitments[0]?.status).toBe('committed');
  });

  it('refuses an unknown status and a role that cannot record it', async () => {
    const fixture = harness();
    expect(
      await changeCommitmentStatus(caller, fixture.ports, {
        commitmentId: 'com_0001',
        toStatus: 'forgotten',
      }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { toStatus: 'ENUM_MISMATCH' },
    });

    expect(
      await changeCommitmentStatus({ staffId: 'stf_0009', role: 'moderator' }, fixture.ports, {
        commitmentId: 'com_0001',
        toStatus: 'delivered',
      }),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN_ROLE' });
  });
});
