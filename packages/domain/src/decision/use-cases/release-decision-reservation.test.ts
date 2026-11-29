/**
 * Releasing a reservation (`C-042`).
 */
import { describe, expect, it } from 'vitest';
import { createDecisionHarness, FAKE_NOW, fakeCase } from '../fakes.ts';
import { releaseDecisionReservation } from './release-decision-reservation.ts';

const draft = {
  id: 'ddr_0001',
  submissionId: 'sub_0001',
  staffId: 'stf_0001',
  type: 'decline' as const,
  reservedUntil: '2026-11-26T09:00:00Z',
  createdAt: FAKE_NOW,
  updatedAt: FAKE_NOW,
};

describe('releaseDecisionReservation', () => {
  it('releases the holder reservation and audits who did it', async () => {
    const harness = createDecisionHarness({
      cases: [fakeCase({ submissionId: 'sub_0001', reference: 'ODP-004821' })],
      drafts: [draft],
    });

    const result = await releaseDecisionReservation(
      { staffId: 'stf_0001', role: 'response_staff' },
      harness.ports,
      { decisionDraftId: 'ddr_0001' },
    );

    expect(result).toEqual({ ok: true, released: true });
    expect(harness.drafts).toHaveLength(0);
    expect(harness.audit[0]).toMatchObject({
      action: 'decision.reservation_released',
      reason: 'RELEASED_BY_HOLDER',
    });
  });

  it('lets the operator release it but refuses another staff member', async () => {
    const harness = createDecisionHarness({ drafts: [draft] });

    expect(
      await releaseDecisionReservation(
        { staffId: 'stf_0002', role: 'response_staff' },
        harness.ports,
        { decisionDraftId: 'ddr_0001' },
      ),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN_ROLE' });

    expect(
      await releaseDecisionReservation({ staffId: 'stf_0003', role: 'operator' }, harness.ports, {
        decisionDraftId: 'ddr_0001',
      }),
    ).toMatchObject({ ok: true, released: true });
    expect(harness.audit[0]).toMatchObject({ reason: 'RELEASED_BY_OPERATOR' });
  });

  it('answers NOT_FOUND for an expired or unknown reservation', async () => {
    const expired = createDecisionHarness({
      drafts: [{ ...draft, reservedUntil: '2026-11-24T09:00:00Z' }],
    });
    expect(
      await releaseDecisionReservation(
        { staffId: 'stf_0001', role: 'response_staff' },
        expired.ports,
        { decisionDraftId: 'ddr_0001' },
      ),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND' });

    const unknown = createDecisionHarness();
    expect(
      await releaseDecisionReservation(
        { staffId: 'stf_0001', role: 'response_staff' },
        unknown.ports,
        { decisionDraftId: 'ddr_9999' },
      ),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('refuses a role that cannot release anything', async () => {
    const harness = createDecisionHarness({ drafts: [draft] });
    expect(
      await releaseDecisionReservation({ staffId: 'stf_0001', role: 'moderator' }, harness.ports, {
        decisionDraftId: 'ddr_0001',
      }),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN_ROLE' });
  });
});
