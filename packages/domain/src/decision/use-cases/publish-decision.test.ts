/**
 * Publishing a decision (`C-043`, `FEAT-007`, `EVT-026`).
 */
import { describe, expect, it } from 'vitest';
import { createDecisionHarness, FAKE_NOW, fakeCase, fakeDecision } from '../fakes.ts';
import { publishDecision } from './publish-decision.ts';

const caller = { staffId: 'stf_0001', role: 'response_staff' as const };
const reference = 'ODP-004821';
const commitFields = {
  type: 'commit',
  reason: 'The borehole is on the 2027 water programme and the contractor is named.',
  owner: 'Director, Water Resources, Ibadan North',
  costBand: '5m_to_20m',
  targetDate: '2027-03-31',
  pillar: 'infrastructure',
};

describe('publishDecision', () => {
  it('writes the decision and the commitment, marks the case decided and consumes the draft', async () => {
    const harness = createDecisionHarness({
      cases: [
        fakeCase({
          submissionId: 'sub_0001',
          reference,
          submittedAt: '2026-11-18T10:00:00Z',
        }),
      ],
      drafts: [
        {
          id: 'ddr_0001',
          submissionId: 'sub_0001',
          staffId: 'stf_0001',
          type: 'commit',
          reservedUntil: '2026-11-26T09:00:00Z',
          createdAt: FAKE_NOW,
          updatedAt: FAKE_NOW,
        },
      ],
    });

    const result = await publishDecision(caller, harness.ports, {
      reference,
      ...commitFields,
    });

    expect(result).toMatchObject({
      ok: true,
      decision: {
        submissionId: 'sub_0001',
        version: 1,
        type: 'commit',
        signatoryId: 'stf_0001',
      },
      commitment: {
        submissionId: 'sub_0001',
        wardId: 'wrd_0001',
        status: 'committed',
        withdrawnByAuthor: false,
        owner: commitFields.owner,
      },
      notice: { queued: true, channel: 'sms', deliveryState: 'queued' },
    });
    expect(harness.cases[0]?.status).toBe('decided');
    expect(harness.drafts).toHaveLength(0);
    expect(harness.audit).toHaveLength(1);
    expect(harness.audit[0]).toMatchObject({
      action: 'decision.published',
      entityType: 'Decision',
      reason: 'COMMIT_V1',
    });
    expect(harness.analytics).toEqual([
      {
        name: 'decision_published',
        properties: { decision_type: 'commit', days_since_submission: 7, version: 1 },
        subject: { kind: 'staff', staffId: 'stf_0001' },
      },
    ]);
    expect(harness.notices[0]).toMatchObject({
      template: 'decision_published',
      recipient: { kind: 'member', id: 'mbr_0001' },
      // `C-076`: the payload carries the reference and the type, never the reason text.
      payload: { reference, decisionType: 'commit' },
      dedupeKey: `decision:${result.ok ? result.decision.id : ''}`,
    });
    expect(harness.invalidations.map((entry) => entry.family)).toEqual([
      'public_page',
      'commitment_register',
      'public_ledger',
      'search_results',
    ]);
  });

  it('publishes a decline with its reason and no commitment', async () => {
    const harness = createDecisionHarness({
      cases: [fakeCase({ submissionId: 'sub_0001', reference })],
    });

    const result = await publishDecision(caller, harness.ports, {
      reference,
      type: 'decline',
      reason: 'The work belongs to the local government and is already funded there.',
    });

    expect(result).toMatchObject({ ok: true, commitment: null });
    if (result.ok) expect(result.decision.type).toBe('decline');
  });

  it('names the authority a refer decision points to, and refuses one without it', async () => {
    const harness = createDecisionHarness({
      cases: [fakeCase({ submissionId: 'sub_0001', reference })],
    });

    expect(
      await publishDecision(caller, harness.ports, {
        reference,
        type: 'refer',
        reason: 'The state ministry holds this power.',
      }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { authority: 'REQUIRED' },
    });

    expect(
      await publishDecision(caller, harness.ports, {
        reference,
        type: 'refer',
        reason: 'The state ministry holds this power.',
        authority: 'Oyo State Ministry of Water Resources',
      }),
    ).toMatchObject({ ok: true, commitment: null });
  });

  it('refuses a commit with any of the four mandatory fields empty', async () => {
    const harness = createDecisionHarness({
      cases: [fakeCase({ submissionId: 'sub_0001', reference })],
    });

    const result = await publishDecision(caller, harness.ports, {
      reference,
      type: 'commit',
      reason: 'A promise with no owner, cost or date.',
    });

    expect(result).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: {
        owner: 'REQUIRED',
        costBand: 'REQUIRED',
        targetDate: 'REQUIRED',
        pillar: 'REQUIRED',
      },
    });
    expect(harness.decisions).toHaveLength(0);
  });

  it('refuses a target date in the past and gates one inside the submission quarter', async () => {
    const harness = createDecisionHarness({
      cases: [fakeCase({ submissionId: 'sub_0001', reference })],
    });

    expect(
      await publishDecision(caller, harness.ports, {
        reference,
        ...commitFields,
        targetDate: '2026-11-01',
      }),
    ).toMatchObject({ ok: false, code: 'POLICY_VIOLATION', cause: 'TARGET_DATE_IN_PAST' });

    expect(
      await publishDecision(caller, harness.ports, {
        reference,
        ...commitFields,
        targetDate: '2026-12-15',
      }),
    ).toMatchObject({
      ok: false,
      code: 'POLICY_VIOLATION',
      cause: 'DIRECTOR_APPROVAL_REQUIRED',
      meta: { approvalBy: 'campaign_director' },
    });
  });

  it('refuses a competing answer while a colleague reserves the case', async () => {
    const harness = createDecisionHarness({
      cases: [fakeCase({ submissionId: 'sub_0001', reference })],
      drafts: [
        {
          id: 'ddr_0001',
          submissionId: 'sub_0001',
          staffId: 'stf_0002',
          type: 'decline',
          reservedUntil: '2026-11-26T09:00:00Z',
          createdAt: FAKE_NOW,
          updatedAt: FAKE_NOW,
        },
      ],
      staffNames: { stf_0002: 'A. Balogun' },
    });

    expect(
      await publishDecision(caller, harness.ports, { reference, type: 'decline', reason: 'No.' }),
    ).toMatchObject({
      ok: false,
      code: 'CONFLICT_RESERVED',
      meta: { holderStaffId: 'stf_0002', holderDisplayName: 'A. Balogun' },
    });
    expect(harness.decisions).toHaveLength(0);
  });

  it('refuses a second live decision and a held submission', async () => {
    const decided = createDecisionHarness({
      cases: [fakeCase({ submissionId: 'sub_0001', reference })],
      decisions: [fakeDecision({ id: 'dec_0001', submissionId: 'sub_0001' })],
    });
    expect(
      await publishDecision(caller, decided.ports, { reference, type: 'decline', reason: 'No.' }),
    ).toMatchObject({
      ok: false,
      code: 'CONFLICT_ALREADY_DECIDED',
      meta: { existingDecisionId: 'dec_0001' },
    });

    const withheld = createDecisionHarness({
      cases: [fakeCase({ submissionId: 'sub_0001', reference, status: 'withheld' })],
    });
    expect(
      await publishDecision(caller, withheld.ports, { reference, type: 'decline', reason: 'No.' }),
    ).toMatchObject({ ok: false, code: 'LEGAL_HOLD' });
  });

  it('publishes even when the notice queue is unavailable', async () => {
    const harness = createDecisionHarness({
      cases: [fakeCase({ submissionId: 'sub_0001', reference })],
      noticeUnavailable: true,
    });

    const result = await publishDecision(caller, harness.ports, { reference, ...commitFields });

    expect(result).toMatchObject({
      ok: true,
      notice: { queued: false, channel: 'sms', deliveryState: 'failed' },
    });
    expect(harness.decisions).toHaveLength(1);
  });

  it('refuses a commit whose submission has no ward', async () => {
    const withoutWard = fakeCase({ submissionId: 'sub_0001', reference });
    delete (withoutWard as { wardId?: string }).wardId;
    const harness = createDecisionHarness({ cases: [withoutWard] });

    expect(
      await publishDecision(caller, harness.ports, { reference, ...commitFields }),
    ).toMatchObject({ ok: false, code: 'POLICY_VIOLATION', cause: 'WARD_UNRESOLVED' });
  });

  it('refuses a publication whose audit append fails', async () => {
    const harness = createDecisionHarness({
      cases: [fakeCase({ submissionId: 'sub_0001', reference })],
      auditUnavailable: true,
    });

    expect(
      await publishDecision(caller, harness.ports, { reference, type: 'decline', reason: 'No.' }),
    ).toMatchObject({ ok: false, code: 'SERVICE_DEGRADED' });
  });
});
