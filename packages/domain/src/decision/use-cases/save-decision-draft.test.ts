/**
 * Saving a decision draft (`C-041`, `FEAT-007`, `EVT-048`).
 */
import { describe, expect, it } from 'vitest';
import { createDecisionHarness, FAKE_NOW, fakeCase, fakeDecision } from '../fakes.ts';
import { saveDecisionDraft } from './save-decision-draft.ts';

const caller = { staffId: 'stf_0001', role: 'response_staff' as const };
const reference = 'ODP-004821';

describe('saveDecisionDraft', () => {
  it('reserves the case for twenty-four hours and audits and reports it', async () => {
    const harness = createDecisionHarness({
      cases: [fakeCase({ submissionId: 'sub_0001', reference })],
    });

    const result = await saveDecisionDraft(caller, harness.ports, {
      reference,
      type: 'commit',
      owner: 'Director, Water Resources',
      costBand: '5m_to_20m',
      targetDate: '2027-03-31',
      pillar: 'infrastructure',
      reason: 'The borehole is on the 2027 water programme.',
    });

    expect(result).toMatchObject({
      ok: true,
      decisionDraft: {
        submissionId: 'sub_0001',
        staffId: 'stf_0001',
        type: 'commit',
        reservedUntil: '2026-11-26T10:00:00Z',
      },
    });
    expect(harness.drafts).toHaveLength(1);
    expect(harness.audit).toHaveLength(1);
    expect(harness.audit[0]).toMatchObject({
      actorId: 'stf_0001',
      action: 'decision.draft_saved',
      entityType: 'DecisionDraft',
      reason: 'RESERVED',
    });
    expect(harness.analytics).toEqual([
      {
        name: 'decision_draft_saved',
        properties: { outcome: 'reserved', reserved_hours: 24 },
        subject: { kind: 'staff', staffId: 'stf_0001' },
      },
    ]);
  });

  it('reports a colleague who holds a live reservation', async () => {
    const harness = createDecisionHarness({
      cases: [fakeCase({ submissionId: 'sub_0001', reference })],
      drafts: [
        {
          id: 'ddr_0001',
          submissionId: 'sub_0001',
          staffId: 'stf_0002',
          type: 'commit',
          reservedUntil: '2026-11-26T09:00:00Z',
          createdAt: FAKE_NOW,
          updatedAt: FAKE_NOW,
        },
      ],
      staffNames: { stf_0002: 'A. Balogun' },
    });

    const result = await saveDecisionDraft(caller, harness.ports, { reference, type: 'decline' });

    expect(result).toMatchObject({
      ok: false,
      code: 'CONFLICT_RESERVED',
      fields: { submissionId: 'ALREADY_SET' },
      meta: {
        holderStaffId: 'stf_0002',
        holderDisplayName: 'A. Balogun',
        reservedUntil: '2026-11-26T09:00:00Z',
      },
    });
    expect(harness.drafts).toHaveLength(1);
  });

  it('takes the case once the colleague reservation has expired', async () => {
    const harness = createDecisionHarness({
      cases: [fakeCase({ submissionId: 'sub_0001', reference })],
      drafts: [
        {
          id: 'ddr_0001',
          submissionId: 'sub_0001',
          staffId: 'stf_0002',
          type: 'commit',
          reservedUntil: '2026-11-25T09:00:00Z',
          createdAt: FAKE_NOW,
          updatedAt: FAKE_NOW,
        },
      ],
    });

    const result = await saveDecisionDraft(caller, harness.ports, { reference, type: 'decline' });

    expect(result).toMatchObject({ ok: true, decisionDraft: { staffId: 'stf_0001' } });
  });

  it('refuses a case that already has a live decision', async () => {
    const harness = createDecisionHarness({
      cases: [fakeCase({ submissionId: 'sub_0001', reference, liveDecisionId: 'dec_0001' })],
      decisions: [fakeDecision({ id: 'dec_0001', submissionId: 'sub_0001' })],
    });

    const result = await saveDecisionDraft(caller, harness.ports, { reference, type: 'decline' });

    expect(result).toMatchObject({
      ok: false,
      code: 'CONFLICT_ALREADY_DECIDED',
      meta: { existingDecisionId: 'dec_0001' },
    });
  });

  it('refuses a withheld or withdrawn case and names the field that failed', async () => {
    const withheld = createDecisionHarness({
      cases: [fakeCase({ submissionId: 'sub_0001', reference, status: 'withheld' })],
    });
    expect(
      await saveDecisionDraft(caller, withheld.ports, { reference, type: 'decline' }),
    ).toMatchObject({ ok: false, code: 'LEGAL_HOLD' });

    const withdrawn = createDecisionHarness({
      cases: [fakeCase({ submissionId: 'sub_0001', reference, status: 'withdrawn' })],
    });
    expect(
      await saveDecisionDraft(caller, withdrawn.ports, { reference, type: 'decline' }),
    ).toMatchObject({ ok: false, code: 'POLICY_VIOLATION', cause: 'SUBMISSION_WITHDRAWN' });

    const invalid = await saveDecisionDraft(caller, withdrawn.ports, {
      reference,
      type: undefined,
    });
    expect(invalid).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { type: 'REQUIRED' },
    });
  });

  it('refuses the draft when the audit append fails', async () => {
    const harness = createDecisionHarness({
      cases: [fakeCase({ submissionId: 'sub_0001', reference })],
      auditUnavailable: true,
    });

    const result = await saveDecisionDraft(caller, harness.ports, { reference, type: 'decline' });

    expect(result).toMatchObject({ ok: false, code: 'SERVICE_DEGRADED' });
  });

  it('replays the recorded answer for the same idempotency key', async () => {
    const harness = createDecisionHarness({
      cases: [fakeCase({ submissionId: 'sub_0001', reference })],
    });

    const first = await saveDecisionDraft(caller, harness.ports, {
      reference,
      type: 'decline',
      idempotencyKey: '9f1c0d3a-1a2b-4c5d-8e9f-0a1b2c3d4e5f',
    });
    const second = await saveDecisionDraft(caller, harness.ports, {
      reference,
      type: 'decline',
      idempotencyKey: '9f1c0d3a-1a2b-4c5d-8e9f-0a1b2c3d4e5f',
    });

    expect(second).toEqual(first);
    expect(harness.audit).toHaveLength(1);
  });
});
