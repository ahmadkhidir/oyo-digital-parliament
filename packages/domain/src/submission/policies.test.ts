/**
 * `FEAT-003`, `C-014` and `FEAT-007` policy tests: the draft window, the publication start state,
 * the overdue derivation and the deterministic similarity fallback.
 */
import { describe, expect, it } from 'vitest';
import {
  DECISION_WINDOW_DAYS,
  DRAFT_RETENTION_DAYS,
  decisionDueAt,
  draftExpiresAt,
  initialSubmissionStatus,
  isDraftExpired,
  isOverdue,
  isSubmissionReference,
  readBody,
  readCostBand,
  readResponsibleAuthority,
  similarityScore,
} from './policies.ts';
import { readPublicationFields } from './use-cases/publish-submission.ts';

const BODY =
  'The borehole at Agbowo market has been dry since March and the queue at the next one is long.';

describe('draft retention', () => {
  it('keeps a draft for thirty days and no longer', () => {
    expect(DRAFT_RETENTION_DAYS).toBe(30);
    const expiresAt = draftExpiresAt('2026-11-18T09:30:00Z');
    expect(expiresAt).toBe('2026-12-18T09:30:00Z');
    expect(isDraftExpired(expiresAt, '2026-12-18T09:29:59Z')).toBe(false);
    expect(isDraftExpired(expiresAt, '2026-12-18T09:30:00Z')).toBe(true);
  });
});

describe('initial submission status', () => {
  it('holds a declared named person or company for legal review', () => {
    expect(initialSubmissionStatus({ containsNamedEntity: true, locationScope: 'in_state' })).toBe(
      'withheld',
    );
  });

  it('records a location outside Oyo State as out of area', () => {
    expect(
      initialSubmissionStatus({ containsNamedEntity: false, locationScope: 'out_of_state' }),
    ).toBe('out_of_area');
  });

  it('starts every other submission awaiting a decision', () => {
    expect(initialSubmissionStatus({ containsNamedEntity: false, locationScope: 'in_state' })).toBe(
      'awaiting_decision',
    );
  });
});

describe('overdue derivation', () => {
  const submittedAt = '2026-11-01T09:00:00Z';

  it('is derived, not stored: twenty-one days plus one instant is overdue', () => {
    expect(DECISION_WINDOW_DAYS).toBe(21);
    expect(decisionDueAt(submittedAt)).toBe('2026-11-22T09:00:00Z');
    expect(
      isOverdue({
        submittedAt,
        status: 'awaiting_decision',
        locationScope: 'in_state',
        at: '2026-11-22T09:00:00Z',
      }),
    ).toBe(false);
    expect(
      isOverdue({
        submittedAt,
        status: 'awaiting_decision',
        locationScope: 'in_state',
        at: '2026-11-22T09:00:01Z',
      }),
    ).toBe(true);
  });

  it('never marks a held, decided, withdrawn or out-of-area submission overdue', () => {
    const at = '2027-01-01T00:00:00Z';
    for (const status of ['withheld', 'decided', 'withdrawn', 'out_of_area'] as const) {
      expect(isOverdue({ submittedAt, status, locationScope: 'in_state', at })).toBe(false);
    }
    expect(
      isOverdue({ submittedAt, status: 'awaiting_decision', locationScope: 'out_of_state', at }),
    ).toBe(false);
  });
});

describe('publication requirements', () => {
  const proposal = {
    type: 'proposal',
    body: BODY,
    pillar: 'infrastructure',
    locationText: 'Agbowo market, Ibadan North',
    locationScope: 'in_state',
    costBand: '5m_to_20m',
    responsibleAuthority: 'Ibadan North Local Government',
    containsNamedEntity: false,
  };

  it('names every missing proposal field at once', () => {
    const fields = readPublicationFields({
      ...proposal,
      costBand: null,
      responsibleAuthority: null,
    });
    expect(fields).toEqual({ costBand: 'REQUIRED', responsibleAuthority: 'REQUIRED' });
  });

  it('publishes an issue without a cost band or an authority', () => {
    expect(
      readPublicationFields({
        type: 'issue',
        body: BODY,
        pillar: 'health',
        locationText: 'Agbowo market',
        locationScope: 'in_state',
      }),
    ).toEqual({});
  });

  it('refuses a body outside the 30 to 2,000 character rule', () => {
    expect(readBody('Too short.', { enforceMinimum: true })).toEqual({
      ok: false,
      field: 'body',
      reason: 'TOO_SHORT',
    });
    expect(readBody('x'.repeat(2001), { enforceMinimum: true })).toEqual({
      ok: false,
      field: 'body',
      reason: 'TOO_LONG',
    });
    expect(readBody(BODY, { enforceMinimum: true }).ok).toBe(true);
  });

  it('reads a proposal cost band as required and an issue cost band as optional', () => {
    expect(readCostBand(undefined, { required: true })).toEqual({
      ok: false,
      field: 'costBand',
      reason: 'REQUIRED',
    });
    expect(readCostBand(undefined, { required: false })).toEqual({ ok: true, value: undefined });
    expect(readCostBand('a_lot', { required: true })).toEqual({
      ok: false,
      field: 'costBand',
      reason: 'ENUM_MISMATCH',
    });
    expect(readResponsibleAuthority('x'.repeat(201), { required: true })).toEqual({
      ok: false,
      field: 'responsibleAuthority',
      reason: 'TOO_LONG',
    });
  });

  it('accepts only the public reference form', () => {
    expect(isSubmissionReference('ODP-004821')).toBe(true);
    expect(isSubmissionReference('ODP-4821')).toBe(false);
    expect(isSubmissionReference('sub_01J9Z')).toBe(false);
  });
});

describe('deterministic similarity fallback', () => {
  it('scores identical wording at one and unrelated wording below the offer threshold', () => {
    const same = similarityScore(BODY, BODY);
    expect(same).toBe(1);
    expect(similarityScore(BODY, 'The secondary school roof leaks during the rains.')).toBeLessThan(
      0.34,
    );
  });

  it('ranks a draft that reuses the record’s words highly', () => {
    const draft = 'The borehole at Agbowo market has been dry since March.';
    expect(similarityScore(draft, BODY)).toBeGreaterThan(0.34);
  });
});
