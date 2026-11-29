/**
 * Reading one commitment (`C-074` `getCommitment`, `FEAT-007`).
 */
import { describe, expect, it } from 'vitest';
import { createCommitmentHarness, fakeCommitment } from '../fakes.ts';
import { getCommitment } from './get-commitment.ts';

const caller = { staffId: 'stf_0001', role: 'response_staff' as const };

describe('getCommitment', () => {
  it('carries the withdrawal marker the register keeps', async () => {
    const harness = createCommitmentHarness({
      commitments: [
        fakeCommitment({
          id: 'com_0001',
          decisionId: 'dec_0001',
          submissionId: 'sub_0001',
          withdrawnByAuthor: true,
          authorWithdrawnAt: '2026-12-01T10:00:00Z',
        }),
      ],
    });

    const result = await getCommitment(caller, harness.ports, { commitmentId: 'com_0001' });

    expect(result).toMatchObject({
      ok: true,
      commitment: {
        id: 'com_0001',
        withdrawnByAuthor: true,
        authorWithdrawnAt: '2026-12-01T10:00:00Z',
      },
    });
  });

  it('answers NOT_FOUND for an unknown commitment and refuses a reader without the surface', async () => {
    const harness = createCommitmentHarness();
    expect(await getCommitment(caller, harness.ports, { commitmentId: 'com_9999' })).toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
    });

    expect(
      await getCommitment({ staffId: 'stf_0009', role: 'moderator' }, harness.ports, {
        commitmentId: 'com_0001',
      }),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN_ROLE' });
  });
});
