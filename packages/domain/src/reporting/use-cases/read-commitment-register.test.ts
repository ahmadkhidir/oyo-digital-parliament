/**
 * The commitment register read (`C-024`, `FEAT-007`, `NFR-001`).
 */
import { describe, expect, it } from 'vitest';
import { createReportingHarness, FAKE_NOW } from '../fakes.ts';
import { readCommitmentRegister } from './read-commitment-register.ts';

const caller = { kind: 'public' as const };

const row = {
  id: 'com_0001',
  reference: 'ODP-004821',
  pillar: 'infrastructure' as const,
  owner: 'Director, Water Resources, Ibadan North',
  costBand: '5m_to_20m' as const,
  targetDate: '2027-03-31',
  status: 'committed' as const,
  statusReason: null,
  withdrawnByAuthor: false,
  ward: { id: 'wrd_0001', name: 'Ward IV, Agbowo' },
  updatedAt: '2026-11-25T12:00:00Z',
};

describe('readCommitmentRegister', () => {
  it('returns the totals, the filtered count, the rows and the ledger path', async () => {
    const harness = createReportingHarness({
      knownWards: ['wrd_0001'],
      register: {
        totals: { committed: 41, delivered: 12, slipped: 5, dropped: 3 },
        resultCount: 41,
        commitments: [row],
        nextCursor: 'cur_01J9ZB3E',
        hasMore: true,
      },
    });

    const result = await readCommitmentRegister(caller, harness.ports, {
      wardId: 'wrd_0001',
      pillar: 'infrastructure',
      status: 'committed',
      limit: 20,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.totals).toEqual({
      committed: 41,
      delivered: 12,
      slipped: 5,
      dropped: 3,
      asAt: FAKE_NOW,
    });
    expect(result.resultCount).toBe(41);
    expect(result.commitments[0]).toMatchObject({
      reference: 'ODP-004821',
      ward: { name: 'Ward IV, Agbowo' },
    });
    expect(result.ledgerPath).toBe('/declined');
    expect(result.nextCursor).toBe('cur_01J9ZB3E');
    expect(harness.registerQueries[0]).toMatchObject({
      wardId: 'wrd_0001',
      pillar: 'infrastructure',
      status: 'committed',
      limit: 20,
      at: FAKE_NOW,
    });
  });

  it('refuses a page size outside the band and an enum it does not know', async () => {
    const harness = createReportingHarness();

    expect(await readCommitmentRegister(caller, harness.ports, { limit: 51 })).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { limit: 'OUT_OF_BAND' },
    });
    expect(await readCommitmentRegister(caller, harness.ports, { limit: 0 })).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { limit: 'OUT_OF_BAND' },
    });
    expect(await readCommitmentRegister(caller, harness.ports, { pillar: 'water' })).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { pillar: 'ENUM_MISMATCH' },
    });
    expect(
      await readCommitmentRegister(caller, harness.ports, { status: 'overdue' }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { status: 'ENUM_MISMATCH' },
    });
    expect(harness.registerQueries).toHaveLength(0);
  });

  it('refuses a ward the record does not hold', async () => {
    const harness = createReportingHarness({ knownWards: [] });
    expect(
      await readCommitmentRegister(caller, harness.ports, { wardId: 'wrd_9999' }),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND', cause: 'WARD_NOT_FOUND' });
    expect(harness.registerQueries).toHaveLength(0);
  });

  it('loses the totals rather than show them undated when the store is down', async () => {
    const harness = createReportingHarness({ registerUnavailable: true });
    const failure = await readCommitmentRegister(caller, harness.ports, {});
    expect(failure).toMatchObject({
      ok: false,
      code: 'SERVICE_DEGRADED',
      cause: 'COMMITMENT_REGISTER_UNAVAILABLE',
      meta: { asAt: FAKE_NOW },
    });
  });

  it('ignores a cursor it did not mint and keeps the filters', async () => {
    const harness = createReportingHarness();
    await readCommitmentRegister(caller, harness.ports, { cursor: 'page-2', limit: 10 });
    expect(harness.registerQueries[0]?.cursor).toBeUndefined();
    expect(harness.registerQueries[0]?.limit).toBe(10);
  });
});
