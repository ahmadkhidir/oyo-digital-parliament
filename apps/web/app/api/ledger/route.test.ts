/**
 * `GET /api/ledger` (`C-025`, `FEAT-008`, `NFR-003`).
 *
 * The ledger is public: the route test covers the totals and entry it prints, the domain's month
 * refusal, and the malformed correlation identifier refused at the boundary.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  getRecordRuntime: vi.fn(),
  readLedger: vi.fn(),
}));

vi.mock('../../(record)/commitments/_lib/runtime', () => ({
  getRecordRuntime: mocks.getRecordRuntime,
  readLedger: mocks.readLedger,
}));

import { GET } from './route';

const TOTALS = {
  declined: 18,
  unanswered: 7,
  withheld: 2,
  asAt: '2026-11-25T12:00:00Z',
  period: '2026-11',
};

describe('GET /api/ledger (C-025)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getRecordRuntime.mockResolvedValue({ marker: 'runtime' });
    mocks.readLedger.mockResolvedValue({
      ok: true,
      totals: TOTALS,
      reconciliationNote:
        'These figures reconcile with the published answer rate. Out-of-area submissions are excluded.',
      entries: [
        {
          reference: 'ODP-004512',
          outcomeLabel: 'unanswered',
          ward: { id: 'wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM', name: 'Ward IV, Agbowo' },
          submittedAt: '2026-10-30T08:10:00Z',
          daysOverdue: 5,
          decision: null,
          legalNote: null,
        },
      ],
      nextCursor: null,
      hasMore: false,
    });
  });

  it('refuses a malformed correlation identifier before reading the ledger', async () => {
    const response = await GET(
      new NextRequest('http://localhost/api/ledger', {
        headers: { 'x-correlation-id': 'not-a-correlation' },
      }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: {
        code: 'VALIDATION_FAILED',
        cause: 'CORRELATION_ID_INVALID',
      },
    });
    expect(mocks.readLedger).not.toHaveBeenCalled();
  });

  it('prints the totals, reconciliation note and entries', async () => {
    const response = await GET(new NextRequest('http://localhost/api/ledger?month=2026-11'));
    const body = (await response.json()) as {
      data: {
        totals: typeof TOTALS;
        reconciliationNote: string;
        entries: Array<{ reference: string; outcomeLabel: string }>;
      };
      meta: { asAt: string; degraded: boolean };
    };

    expect(response.status).toBe(200);
    expect(body.data.totals).toEqual(TOTALS);
    expect(body.data.reconciliationNote).toContain('Out-of-area submissions are excluded.');
    expect(body.data.entries[0]).toMatchObject({
      reference: 'ODP-004512',
      outcomeLabel: 'unanswered',
    });
    expect(body.meta).toMatchObject({ asAt: TOTALS.asAt, degraded: false });
    expect(mocks.readLedger).toHaveBeenCalledWith(
      { marker: 'runtime' },
      expect.objectContaining({ month: '2026-11' }),
    );
  });

  it('answers the domain’s month refusal with its field map', async () => {
    mocks.readLedger.mockResolvedValue({
      ok: false,
      code: 'VALIDATION_FAILED',
      cause: 'PUBLIC_LEDGER_QUERY_INVALID',
      message: 'One of the ledger filters cannot be used as sent.',
      fields: { month: 'PATTERN_MISMATCH' },
    });

    const response = await GET(new NextRequest('http://localhost/api/ledger?month=November'));

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: {
        code: 'VALIDATION_FAILED',
        cause: 'PUBLIC_LEDGER_QUERY_INVALID',
        fields: { month: 'PATTERN_MISMATCH' },
      },
    });
  });
});
