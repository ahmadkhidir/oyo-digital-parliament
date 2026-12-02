/**
 * `GET /api/submissions/{reference}` (`C-023`, `FEAT-003`, `FEAT-007`, `FEAT-008`).
 *
 * The record is public: the route test covers the envelope a published reference prints, the
 * domain's `NOT_FOUND` for an unknown reference, the refusals that carry the `C-001` shape and the
 * rate-limit triple, and the comment page the address selects. The record itself comes from the
 * domain read, so the double answers what that use case would.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { SubmissionRecord } from '@odp/domain';

const mocks = vi.hoisted(() => ({
  getDetailRuntime: vi.fn(),
  buildRecordReadPorts: vi.fn(),
  readSubmissionRecord: vi.fn(),
}));

vi.mock('../../../(record)/s/[reference]/_lib/runtime', () => ({
  getDetailRuntime: mocks.getDetailRuntime,
  buildRecordReadPorts: mocks.buildRecordReadPorts,
  readRecordAttachments: async () => [],
}));

vi.mock('@odp/domain', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@odp/domain')>();
  return { ...actual, readSubmissionRecord: mocks.readSubmissionRecord };
});

import { GET } from './route';

const REFERENCE = 'ODP-004821';
const AS_AT = '2026-11-25T12:00:30Z';

/** The record a published, decided submission reads as (`schema.md` Submission, Decision, Commitment). */
const RECORD: SubmissionRecord = {
  submission: {
    id: 'sub_01J9Z7D8F1H3J5L7N9P1Q3R5ST',
    reference: REFERENCE,
    authorDisplayName: 'Seun A.',
    ward: {
      id: 'wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM',
      name: 'Ward IV, Agbowo',
      localGovernmentArea: 'Ibadan North',
    },
    type: 'proposal',
    body: 'The borehole at Agbowo market has been dry since March.',
    pillar: 'infrastructure',
    locationText: 'Agbowo market, behind the express',
    locationScope: 'in_state',
    costBand: '5m_to_20m',
    responsibleAuthority: 'Ibadan North Local Government',
    status: 'decided',
    source: 'web',
    submittedAt: '2026-11-18T09:40:00Z',
    overdue: false,
    backing: {
      backingCount: 55,
      checkedBackingCount: 22,
      countState: 'published',
      wardSpread: [{ wardId: 'wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM', count: 31 }],
    },
  },
  decision: {
    id: 'dec_01J9ZB1C3D5E7F9G1H3J5K7LMP',
    version: 1,
    type: 'commit',
    reason: 'The borehole is on the 2027 water programme for Ibadan North.',
    signatoryDisplayName: 'A. Balogun',
    publishedAt: '2026-11-25T12:00:00Z',
  },
  supersededDecisions: [],
  commitment: {
    id: 'com_01J9ZB2D4E6F8G1H3J5K7L9MNP',
    owner: 'Director, Water Resources, Ibadan North',
    costBand: '5m_to_20m',
    targetDate: '2027-03-31',
    status: 'committed',
    withdrawnByAuthor: false,
    pillar: 'infrastructure',
    updatedAt: '2026-11-25T12:00:00Z',
  },
  legalNote: null,
  discussion: {
    locked: false,
    comments: [
      {
        id: 'cmt_01J9ZC3E5F7G9H1J3K5L7M9NPQ',
        body: 'Same problem at the second standpipe.',
        authorDisplayName: 'Bisi O.',
        status: 'published',
        createdAt: '2026-11-19T08:00:00Z',
      },
    ],
    nextCursor: 'cur_01J9ZC3E5F7',
  },
};

/** Calls the exported route handler the way Next does. */
function call(
  query = '',
  reference = REFERENCE,
  headers: Record<string, string> = {},
): Promise<Response> {
  return GET(new NextRequest(`http://localhost/api/submissions/${reference}${query}`, { headers }), {
    params: Promise.resolve({ reference }),
  });
}

describe('GET /api/submissions/{reference} (C-023)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getDetailRuntime.mockResolvedValue({
      platform: { clock: { now: () => new Date(AS_AT) } },
      database: { db: { marker: 'db' } },
    });
    mocks.buildRecordReadPorts.mockReturnValue({ marker: 'ports' });
    mocks.readSubmissionRecord.mockResolvedValue({
      ok: true,
      record: RECORD,
      page: { nextCursor: 'cur_01J9ZC3E5F7', hasMore: true },
    });
  });

  it('prints the record, its decision, commitment, legal note and page', async () => {
    const response = await call();
    const body = (await response.json()) as {
      data: Record<string, unknown> & {
        submission: Record<string, unknown>;
        decision: Record<string, unknown>;
        commitment: Record<string, unknown>;
        discussion: { locked: boolean; comments: unknown[] };
      };
      meta: { correlationId: string; asAt: string; degraded: boolean };
      page: { nextCursor: string | null; hasMore: boolean };
    };

    expect(response.status).toBe(200);
    expect(body.data.submission).toMatchObject({
      reference: REFERENCE,
      authorDisplayName: 'Seun A.',
      status: 'decided',
      overdue: false,
      ward: { id: 'wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM', name: 'Ward IV, Agbowo' },
    });
    expect(body.data.decision).toMatchObject({ id: RECORD.decision?.id, type: 'commit' });
    expect(body.data.commitment).toMatchObject({ id: RECORD.commitment?.id, status: 'committed' });
    expect(body.data.legalNote).toBeNull();
    expect(body.data.discussion.locked).toBe(false);
    expect(body.data.discussion.comments).toHaveLength(1);
    expect(body.meta).toMatchObject({ asAt: AS_AT, degraded: false });
    expect(body.page).toEqual({ nextCursor: 'cur_01J9ZC3E5F7', hasMore: true });
  });

  it('reads the record through the public read with the page the address selects', async () => {
    await call(`?commentCursor=cur_01J9ZC3E5F7&commentLimit=10`);

    expect(mocks.readSubmissionRecord).toHaveBeenCalledWith(
      { kind: 'public' },
      { marker: 'ports' },
      { reference: REFERENCE, commentCursor: 'cur_01J9ZC3E5F7', commentLimit: 10 },
    );
    expect(mocks.buildRecordReadPorts).toHaveBeenCalledWith({ marker: 'db' }, expect.anything());
  });

  it('prints a held record with its legal note and no body text', async () => {
    mocks.readSubmissionRecord.mockResolvedValue({
      ok: true,
      record: {
        ...RECORD,
        submission: { ...RECORD.submission, status: 'withheld', body: '' },
        decision: null,
        commitment: null,
        legalNote: 'Held for legal review pending a named person’s right of reply.',
      },
      page: { nextCursor: null, hasMore: false },
    });

    const body = (await (await call()).json()) as {
      data: { submission: { body: string; status: string }; legalNote: string | null };
      page: { nextCursor: string | null; hasMore: boolean };
    };

    expect(body.data.submission).toMatchObject({ status: 'withheld', body: '' });
    expect(body.data.legalNote).toContain('legal review');
    expect(body.page).toEqual({ nextCursor: null, hasMore: false });
  });

  it('answers an unknown reference with the C-001 NOT_FOUND envelope and the rate-limit triple', async () => {
    mocks.readSubmissionRecord.mockResolvedValue({
      ok: false,
      code: 'NOT_FOUND',
      cause: 'SUBMISSION_NOT_FOUND',
      message: 'That submission does not exist.',
      fields: {},
    });

    const response = await call('', 'ODP-999999');

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({
      error: {
        code: 'NOT_FOUND',
        cause: 'SUBMISSION_NOT_FOUND',
        message: 'That submission does not exist.',
      },
    });
    expect(response.headers.get('RateLimit-Limit')).not.toBeNull();
    expect(response.headers.get('RateLimit-Remaining')).not.toBeNull();
    expect(response.headers.get('RateLimit-Reset')).not.toBeNull();
  });

  it('answers a store that cannot answer with SERVICE_DEGRADED', async () => {
    mocks.readSubmissionRecord.mockResolvedValue({
      ok: false,
      code: 'SERVICE_DEGRADED',
      cause: 'SUBMISSION_STORE_UNAVAILABLE',
      message: 'That submission could not be read right now.',
      fields: {},
    });

    const response = await call();

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      error: { code: 'SERVICE_DEGRADED', cause: 'SUBMISSION_STORE_UNAVAILABLE' },
    });
  });

  it('answers an out-of-band comment size with the domain’s field map', async () => {
    mocks.readSubmissionRecord.mockResolvedValue({
      ok: false,
      code: 'VALIDATION_FAILED',
      cause: 'COMMENT_PAGE_INVALID',
      message: 'The comment page size must be between 1 and 50.',
      fields: { commentLimit: 'OUT_OF_BAND' },
    });

    const response = await call('?commentLimit=500');

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: {
        code: 'VALIDATION_FAILED',
        cause: 'COMMENT_PAGE_INVALID',
        fields: { commentLimit: 'OUT_OF_BAND' },
      },
    });
    expect(mocks.readSubmissionRecord).toHaveBeenCalledWith(
      { kind: 'public' },
      expect.anything(),
      { reference: REFERENCE, commentLimit: 500 },
    );
  });

  it('refuses a malformed correlation identifier before reading the record', async () => {
    const response = await call('', REFERENCE, { 'x-correlation-id': 'not-a-correlation' });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: {
        code: 'VALIDATION_FAILED',
        cause: 'CORRELATION_ID_INVALID',
        fields: { 'X-Correlation-Id': 'PATTERN_MISMATCH' },
      },
    });
    expect(mocks.readSubmissionRecord).not.toHaveBeenCalled();
  });

  it('carries no member identifier or stored author reference', async () => {
    const body = (await (await call()).json()) as { data: Record<string, unknown> };
    const printed = JSON.stringify(body.data);

    expect(printed).not.toContain('authorId');
    expect(body.data.submission).not.toHaveProperty('authorId');
  });
});
