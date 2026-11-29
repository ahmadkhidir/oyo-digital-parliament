/**
 * Creating a commitment against a live commit decision (`C-074` `createCommitment`).
 */
import { describe, expect, it } from 'vitest';
import { createCommitmentHarness, fakeCommitment } from '../fakes.ts';
import { createCommitment } from './create-commitment.ts';

const caller = { staffId: 'stf_0001', role: 'response_staff' as const };
const caseRow = {
  submissionId: 'sub_0001',
  reference: 'ODP-004821',
  wardId: 'wrd_0001',
  status: 'decided' as const,
  submittedAt: '2026-11-18T10:00:00Z',
};
const fields = {
  submissionId: 'sub_0001',
  owner: 'Director, Water Resources, Ibadan North',
  costBand: '5m_to_20m',
  targetDate: '2027-03-31',
  pillar: 'infrastructure',
};

function harness(existing = false) {
  return createCommitmentHarness({
    cases: [caseRow],
    decisions: [{ id: 'dec_0001', submissionId: 'sub_0001', type: 'commit' }],
    commitments: existing
      ? [fakeCommitment({ id: 'com_0001', decisionId: 'dec_0001', submissionId: 'sub_0001' })]
      : [],
  });
}

describe('createCommitment', () => {
  it('creates the register entry under the live commit decision', async () => {
    const fixture = harness();
    const result = await createCommitment(caller, fixture.ports, fields);

    expect(result).toMatchObject({
      ok: true,
      commitment: {
        decisionId: 'dec_0001',
        submissionId: 'sub_0001',
        wardId: 'wrd_0001',
        status: 'committed',
        withdrawnByAuthor: false,
      },
    });
    expect(fixture.audit[0]).toMatchObject({
      action: 'commitment.created',
      entityType: 'Commitment',
    });
  });

  it('refuses a promise with a missing or malformed field', async () => {
    const fixture = harness();
    expect(
      await createCommitment(caller, fixture.ports, {
        submissionId: 'sub_0001',
        owner: undefined,
        costBand: undefined,
        targetDate: undefined,
        pillar: undefined,
      }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: {
        owner: 'REQUIRED',
        costBand: 'REQUIRED',
        targetDate: 'REQUIRED',
        pillar: 'REQUIRED',
      },
    });
  });

  it('refuses a second commitment and a decision that is not a commit', async () => {
    expect(await createCommitment(caller, harness(true).ports, fields)).toMatchObject({
      ok: false,
      code: 'CONFLICT_ALREADY_DECIDED',
      cause: 'COMMITMENT_EXISTS',
    });

    const decline = createCommitmentHarness({
      cases: [caseRow],
      decisions: [{ id: 'dec_0001', submissionId: 'sub_0001', type: 'decline' }],
    });
    expect(await createCommitment(caller, decline.ports, fields)).toMatchObject({
      ok: false,
      code: 'POLICY_VIOLATION',
      cause: 'DECISION_NOT_COMMIT',
    });
  });

  it('refuses a target date in the past', async () => {
    const fixture = harness();
    expect(
      await createCommitment(caller, fixture.ports, { ...fields, targetDate: '2026-11-01' }),
    ).toMatchObject({ ok: false, code: 'POLICY_VIOLATION', cause: 'TARGET_DATE_IN_PAST' });
  });
});
