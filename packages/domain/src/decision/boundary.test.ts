/**
 * The `C-074` decision and commitment boundary.
 */
import { describe, expect, it } from 'vitest';
import { createDecisionHarness, fakeCase } from './fakes.ts';
import { createCommitmentHarness, fakeCommitment } from '../commitment/fakes.ts';
import { handleDecisionBoundary } from './boundary.ts';

const caller = { staffId: 'stf_0001', role: 'response_staff' as const };

function boundaryFixture() {
  const decision = createDecisionHarness({
    cases: [fakeCase({ submissionId: 'sub_0001', reference: 'ODP-004821' })],
  });
  const commitment = createCommitmentHarness({
    commitments: [
      fakeCommitment({ id: 'com_0001', decisionId: 'dec_0001', submissionId: 'sub_0001' }),
    ],
  });
  return { decision, commitment };
}

describe('handleDecisionBoundary', () => {
  it('refuses an operation outside C-074', async () => {
    const fixture = boundaryFixture();
    const response = await handleDecisionBoundary(
      { decision: fixture.decision.ports, commitment: fixture.commitment.ports },
      caller,
      { operation: 'deleteDecision', args: {} },
    );
    expect(response).toMatchObject({
      ok: false,
      status: 400,
      error: { code: 'VALIDATION_FAILED', cause: 'OPERATION_UNKNOWN' },
    });
  });

  it('publishes through the boundary and reads the live decision back', async () => {
    const fixture = boundaryFixture();
    const deps = { decision: fixture.decision.ports, commitment: fixture.commitment.ports };

    const published = await handleDecisionBoundary(deps, caller, {
      operation: 'publishDecision',
      args: {
        reference: 'ODP-004821',
        type: 'decline',
        reason: 'The work belongs to the local government and is already funded there.',
      },
    });
    expect(published).toMatchObject({ ok: true, operation: 'publishDecision' });
    if (published.ok) {
      expect(published.result).toMatchObject({ ok: true, commitment: null });
    }

    const read = await handleDecisionBoundary(deps, caller, {
      operation: 'getLiveDecision',
      args: { submissionId: 'sub_0001' },
    });
    expect(read).toMatchObject({ ok: true, operation: 'getLiveDecision' });
    if (read.ok) expect(read.result).toMatchObject({ ok: true, decision: { version: 1 } });
  });

  it('maps a refusal to its C-001 status', async () => {
    const fixture = boundaryFixture();
    const response = await handleDecisionBoundary(
      { decision: fixture.decision.ports, commitment: fixture.commitment.ports },
      { staffId: 'stf_0009', role: 'moderator' },
      { operation: 'listOverdue', args: {} },
    );
    expect(response).toMatchObject({
      ok: false,
      operation: 'listOverdue',
      status: 403,
      error: { code: 'FORBIDDEN_ROLE' },
    });
  });

  it('reads one commitment and computes the answer rate', async () => {
    const fixture = boundaryFixture();
    const deps = { decision: fixture.decision.ports, commitment: fixture.commitment.ports };

    expect(
      await handleDecisionBoundary(deps, caller, {
        operation: 'getCommitment',
        args: { commitmentId: 'com_0001' },
      }),
    ).toMatchObject({ ok: true, operation: 'getCommitment' });

    expect(
      await handleDecisionBoundary(deps, caller, {
        operation: 'computeAnswerRate',
        args: { periodStart: '2026-11-01T00:00:00Z', periodEnd: '2026-11-30T23:59:59Z' },
      }),
    ).toMatchObject({ ok: true, operation: 'computeAnswerRate' });
  });
});
