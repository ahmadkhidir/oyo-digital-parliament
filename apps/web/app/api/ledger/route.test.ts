/**
 * `GET /api/ledger` (`C-025`, `FEAT-008`, `NFR-003`).
 *
 * The ledger is public: the route test covers the totals and entry it prints, the domain's month
 * refusal, and the malformed correlation identifier refused at the boundary.
 *
 * The ledger's reconciliation note arrives from the domain as a catalogue key and must leave as the
 * sentence in the visitor's locale: the tests print it in both launch locales, prove an unknown
 * locale falls back to English, and prove an unknown key is refused instead of leaking to a reader.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { getMessages } from '../../../messages';

const mocks = vi.hoisted(() => ({
  getRecordRuntime: vi.fn(),
  readLedger: vi.fn(),
  resolveLocale: vi.fn(),
}));

vi.mock('../../(record)/commitments/_lib/runtime', () => ({
  getRecordRuntime: mocks.getRecordRuntime,
  readLedger: mocks.readLedger,
}));

vi.mock('../../../lib/i18n/locale', () => ({ resolveLocale: mocks.resolveLocale }));

import { GET } from './route';

const TOTALS = {
  declined: 18,
  unanswered: 7,
  withheld: 2,
  asAt: '2026-11-25T12:00:00Z',
  period: '2026-11',
};

/** The sentence the catalogue holds for the domain's `ledger.note` key. */
const EN_NOTE = getMessages('en-NG').ledger.note;
const YO_NOTE = getMessages('yo-NG').ledger.note;

/** The `C-025` record the domain returns: the note is the key the catalogue owns, not copy. */
const LEDGER_PAGE = {
  ok: true,
  totals: TOTALS,
  reconciliationNote: 'ledger.note',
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
} as const;

describe('GET /api/ledger (C-025)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getRecordRuntime.mockResolvedValue({ marker: 'runtime' });
    mocks.resolveLocale.mockResolvedValue('en-NG');
    mocks.readLedger.mockResolvedValue(LEDGER_PAGE);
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
    expect(mocks.resolveLocale).not.toHaveBeenCalled();
  });

  it('prints the totals, the reconciliation sentence and the entries', async () => {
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
    expect(body.data.reconciliationNote).toBe(EN_NOTE);
    // The key never leaves the server; only the sentence a reader understands does.
    expect(JSON.stringify(body)).not.toContain('ledger.note');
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

  it('prints the reconciliation sentence in the requested Yoruba locale', async () => {
    mocks.resolveLocale.mockResolvedValue('yo-NG');

    const response = await GET(new NextRequest('http://localhost/api/ledger'));
    const body = (await response.json()) as { data: { reconciliationNote: string } };

    expect(response.status).toBe(200);
    expect(body.data.reconciliationNote).toBe(YO_NOTE);
    expect(body.data.reconciliationNote).not.toBe(EN_NOTE);
    expect(JSON.stringify(body)).not.toContain('ledger.note');
  });

  it('falls back to the default locale for an unknown one', async () => {
    mocks.resolveLocale.mockResolvedValue('fr-FR');

    const response = await GET(new NextRequest('http://localhost/api/ledger'));
    const body = (await response.json()) as { data: { reconciliationNote: string } };

    expect(response.status).toBe(200);
    expect(body.data.reconciliationNote).toBe(EN_NOTE);
    expect(JSON.stringify(body)).not.toContain('ledger.note');
  });

  it('refuses a note key the catalogue does not hold rather than returning it raw', async () => {
    mocks.readLedger.mockResolvedValue({ ...LEDGER_PAGE, reconciliationNote: 'ledger.unknown' });

    const response = await GET(new NextRequest('http://localhost/api/ledger'));
    const body = (await response.json()) as {
      error: { code: string; cause: string; correlationId: string };
    };

    expect(response.status).toBe(503);
    expect(body.error).toMatchObject({
      code: 'SERVICE_DEGRADED',
      cause: 'LEDGER_NOTE_UNRESOLVED',
    });
    expect(JSON.stringify(body)).not.toContain('ledger.unknown');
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
