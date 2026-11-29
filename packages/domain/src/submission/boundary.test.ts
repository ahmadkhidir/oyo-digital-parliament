/**
 * `C-072` boundary tests: every declared operation resolves, an unknown one is a validation failure,
 * and the four operations another module owns are relayed to that module's handler.
 */
import { describe, expect, it } from 'vitest';
import { SUBMISSION_BOUNDARY_OPERATIONS, handleSubmissionBoundary } from './boundary.ts';
import { createSubmissionHarness, fakeSubmission } from './fakes.ts';

const member = { id: 'mbr_MEMBER1', wardId: 'wrd_AGBOWO', wardStatus: 'resolved' as const };
const caller = { memberId: 'mbr_MEMBER1' };
const body =
  'The borehole at Agbowo market has been dry since March and the women selling there buy water from vendors.';

function harness() {
  return createSubmissionHarness({
    members: [member],
    submissions: [
      fakeSubmission({
        id: 'sub_0001',
        reference: 'ODP-004801',
        authorId: 'mbr_MEMBER2',
        wardId: 'wrd_AGBOWO',
      }),
    ],
  });
}

const delegated = {
  applyWardResolution: async () => ({ moved: 2 }),
  recordBacking: async () => ({ state: 'active' }),
  withdrawBacking: async () => ({ state: 'withdrawn' }),
  countBackings: async () => ({
    backingCount: 55,
    checkedBackingCount: 22,
    countState: 'published',
  }),
};

describe('handleSubmissionBoundary', () => {
  it('declares the nine operations C-072 names', () => {
    expect([...SUBMISSION_BOUNDARY_OPERATIONS]).toHaveLength(9);
  });

  it('creates a submission and reads it back', async () => {
    const fakes = harness();
    const created = await handleSubmissionBoundary({ ports: fakes.ports, delegated }, caller, {
      operation: 'createSubmission',
      args: {
        type: 'proposal',
        body,
        pillar: 'infrastructure',
        locationText: 'Agbowo market',
        locationScope: 'in_state',
        costBand: '5m_to_20m',
        responsibleAuthority: 'Ibadan North Local Government',
      },
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const reference = (created.result as { submission: { reference: string } }).submission
      .reference;

    const read = await handleSubmissionBoundary({ ports: fakes.ports, delegated }, caller, {
      operation: 'getSubmission',
      args: { reference },
    });
    expect(read.ok).toBe(true);
  });

  it('lists a ward and finds similar submissions', async () => {
    const fakes = harness();
    const listed = await handleSubmissionBoundary({ ports: fakes.ports, delegated }, caller, {
      operation: 'listByWard',
      args: { wardId: 'wrd_AGBOWO' },
    });
    expect(listed.ok).toBe(true);

    const similar = await handleSubmissionBoundary({ ports: fakes.ports, delegated }, caller, {
      operation: 'findSimilar',
      args: { body },
    });
    expect(similar.ok).toBe(true);
  });

  it('relays the operations another module owns', async () => {
    const fakes = harness();
    for (const operation of [
      'applyWardResolution',
      'recordBacking',
      'withdrawBacking',
      'countBackings',
    ] as const) {
      const answer = await handleSubmissionBoundary({ ports: fakes.ports, delegated }, caller, {
        operation,
        args: { reference: 'ODP-004801' },
      });
      expect(answer.ok).toBe(true);
    }
  });

  it('refuses an operation outside the surface', async () => {
    const fakes = harness();
    const answer = await handleSubmissionBoundary({ ports: fakes.ports, delegated }, caller, {
      operation: 'deleteSubmission',
      args: {},
    });
    expect(answer).toMatchObject({
      ok: false,
      status: 400,
      error: { code: 'VALIDATION_FAILED', cause: 'OPERATION_UNKNOWN' },
    });
  });

  it('requires the reference an operation names', async () => {
    const fakes = harness();
    const answer = await handleSubmissionBoundary({ ports: fakes.ports, delegated }, caller, {
      operation: 'withdrawSubmission',
      args: {},
    });
    expect(answer).toMatchObject({
      ok: false,
      status: 400,
      error: { code: 'VALIDATION_FAILED', fields: { reference: 'REQUIRED' } },
    });
  });
});
