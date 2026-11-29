/**
 * Revising a decision (`C-044`, `FEAT-007`).
 */
import { describe, expect, it } from 'vitest';
import {
  createDecisionHarness,
  FAKE_NOW,
  fakeCase,
  fakeCommitment,
  fakeDecision,
} from '../fakes.ts';
import { reviseDecision } from './revise-decision.ts';

const caller = { staffId: 'stf_0001', role: 'response_staff' as const };
const fields = {
  type: 'commit',
  reason: 'The programme slipped to the second quarter; the revised date reflects the line.',
  owner: 'Director, Water Resources, Ibadan North',
  costBand: '5m_to_20m',
  targetDate: '2027-06-30',
  pillar: 'infrastructure',
};

function harnessWithDecision() {
  return createDecisionHarness({
    cases: [
      fakeCase({
        submissionId: 'sub_0001',
        reference: 'ODP-004821',
        status: 'decided',
        liveDecisionId: 'dec_0001',
      }),
    ],
    decisions: [
      fakeDecision({
        id: 'dec_0001',
        submissionId: 'sub_0001',
        type: 'commit',
        reason: 'The borehole is on the 2027 water programme.',
      }),
    ],
    commitments: [
      fakeCommitment({ id: 'com_0001', decisionId: 'dec_0001', submissionId: 'sub_0001' }),
    ],
  });
}

describe('reviseDecision', () => {
  it('publishes version two and updates the existing commitment rather than adding one', async () => {
    const harness = harnessWithDecision();

    const result = await reviseDecision(caller, harness.ports, {
      supersedesDecisionId: 'dec_0001',
      ...fields,
    });

    expect(result).toMatchObject({
      ok: true,
      decision: { version: 2, supersedesDecisionId: 'dec_0001' },
      commitment: { id: 'com_0001', targetDate: '2027-06-30' },
      supersededDecisionRetained: true,
    });
    expect(harness.decisions).toHaveLength(2);
    expect(harness.decisions[0]).toMatchObject({ id: 'dec_0001', version: 1 });
    expect(harness.commitments).toHaveLength(1);
    expect(harness.audit[0]).toMatchObject({
      action: 'decision.revised',
      reason: 'REVISION_V2',
    });
  });

  it('refuses a supersession that no longer names the tip', async () => {
    const harness = createDecisionHarness({
      cases: [fakeCase({ submissionId: 'sub_0001', reference: 'ODP-004821', status: 'decided' })],
      decisions: [
        fakeDecision({ id: 'dec_0001', submissionId: 'sub_0001' }),
        fakeDecision({
          id: 'dec_0002',
          submissionId: 'sub_0001',
          version: 2,
          supersedesDecisionId: 'dec_0001',
        }),
      ],
    });

    expect(
      await reviseDecision(caller, harness.ports, {
        supersedesDecisionId: 'dec_0001',
        ...fields,
      }),
    ).toMatchObject({
      ok: false,
      code: 'CONFLICT_ALREADY_DECIDED',
      cause: 'STALE_SUPERSESSION',
      meta: { existingDecisionId: 'dec_0002' },
    });
  });

  it('answers NOT_FOUND for a decision that does not exist', async () => {
    const harness = createDecisionHarness();
    expect(
      await reviseDecision(caller, harness.ports, {
        supersedesDecisionId: 'dec_9999',
        ...fields,
      }),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('leaves the register untouched when the revision is no longer a commit', async () => {
    const harness = harnessWithDecision();

    const result = await reviseDecision(caller, harness.ports, {
      supersedesDecisionId: 'dec_0001',
      type: 'decline',
      reason: 'The appropriation line was withdrawn, so the campaign cannot promise the work.',
    });

    expect(result).toMatchObject({ ok: true, commitment: null });
    expect(harness.commitments).toHaveLength(1);
    expect(harness.commitments[0]).toMatchObject({ id: 'com_0001', status: 'committed' });
  });

  it('creates the commitment when a decline is revised into a commit', async () => {
    const harness = createDecisionHarness({
      cases: [fakeCase({ submissionId: 'sub_0001', reference: 'ODP-004821', status: 'decided' })],
      decisions: [fakeDecision({ id: 'dec_0001', submissionId: 'sub_0001', type: 'decline' })],
    });

    const result = await reviseDecision(caller, harness.ports, {
      supersedesDecisionId: 'dec_0001',
      ...fields,
    });

    expect(result).toMatchObject({
      ok: true,
      commitment: { submissionId: 'sub_0001', status: 'committed' },
    });
    expect(harness.commitments).toHaveLength(1);
  });

  it('refuses a revision from a role that cannot sign it', async () => {
    const harness = harnessWithDecision();
    expect(
      await reviseDecision({ staffId: 'stf_0002', role: 'operator' }, harness.ports, {
        supersedesDecisionId: 'dec_0001',
        ...fields,
      }),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN_ROLE' });
  });

  it('keeps the earlier version visible after a revision', async () => {
    const harness = harnessWithDecision();
    await reviseDecision(caller, harness.ports, { supersedesDecisionId: 'dec_0001', ...fields });
    const older = harness.decisions.find((decision) => decision.id === 'dec_0001');
    expect(older).toMatchObject({ version: 1, publishedAt: FAKE_NOW });
  });
});
