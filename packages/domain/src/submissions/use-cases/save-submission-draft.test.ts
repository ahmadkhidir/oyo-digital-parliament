/**
 * `C-012` tests: a draft save is private, restores what was typed, lives thirty days, and is only kept
 * when its one audit record is appended. `EVT-010` fires once, when the draft first carries both facts
 * the taxonomy records.
 */
import { describe, expect, it } from 'vitest';
import { saveSubmissionDraft } from './save-submission-draft.ts';
import { createSubmissionHarness, fakeDraft } from '../fakes.ts';
import type { SubmissionCaller } from '../entities.ts';

const caller: SubmissionCaller = {
  kind: 'member',
  memberId: 'mbr_MEMBER1',
  correlationId: 'req_TEST1',
};
const member = { id: 'mbr_MEMBER1', wardId: 'wrd_AGBOWO', wardStatus: 'resolved' as const };

function harness(overrides: Parameters<typeof createSubmissionHarness>[0] = {}) {
  return createSubmissionHarness({ members: [member], ...overrides });
}

describe('saveSubmissionDraft', () => {
  it('creates a private draft against the member’s ward and audits once', async () => {
    const fakes = harness();
    const result = await saveSubmissionDraft(caller, fakes.ports, {
      type: 'proposal',
      body: 'The borehole at Agbowo market has been dry since March.',
      pillar: 'infrastructure',
    });

    expect(result).toMatchObject({
      ok: true,
      authorId: 'mbr_MEMBER1',
      status: 'draft',
      createdAt: '2026-11-18T09:00:00Z',
      updatedAt: '2026-11-18T09:00:00Z',
      expiresAt: '2026-12-18T09:00:00Z',
    });
    expect(fakes.drafts).toHaveLength(1);
    expect(fakes.drafts[0]).toMatchObject({
      wardId: 'wrd_AGBOWO',
      wardStatus: 'resolved',
      body: 'The borehole at Agbowo market has been dry since March.',
    });
    expect(fakes.audit).toHaveLength(1);
    expect(fakes.audit[0]).toMatchObject({
      action: 'submission.draft_saved',
      entityType: 'SubmissionDraft',
      reason: 'CREATED',
    });
    expect(fakes.analytics.map((event) => event.name)).toEqual(['submission_drafted']);
  });

  it('restores an existing draft and updates it without a second EVT-010', async () => {
    const fakes = harness({
      drafts: [
        fakeDraft({
          id: 'sdr_DRAFT1',
          authorId: 'mbr_MEMBER1',
          wardId: 'wrd_AGBOWO',
          type: 'issue',
          body: 'Half a sentence',
          pillar: 'health',
        }),
      ],
    });
    const result = await saveSubmissionDraft(caller, fakes.ports, {
      draftId: 'sdr_DRAFT1',
      body: 'The borehole at Agbowo market has been dry since March.',
    });

    expect(result.ok).toBe(true);
    expect(fakes.drafts).toHaveLength(1);
    expect(fakes.drafts[0]).toMatchObject({
      id: 'sdr_DRAFT1',
      body: 'The borehole at Agbowo market has been dry since March.',
      pillar: 'health',
    });
    expect(fakes.analytics).toEqual([]);
    expect(fakes.audit[0]).toMatchObject({ reason: 'UPDATED' });
  });

  it('saves a partial draft with an unchosen pillar and cost band as absent', async () => {
    const fakes = harness();
    const result = await saveSubmissionDraft(caller, fakes.ports, {
      type: 'proposal',
      body: 'Half a sentence',
      pillar: '',
      costBand: '',
    });

    expect(result.ok).toBe(true);
    expect(fakes.drafts).toHaveLength(1);
    const draft = fakes.drafts[0];
    expect(draft).toBeDefined();
    expect('pillar' in (draft ?? {})).toBe(false);
    expect('costBand' in (draft ?? {})).toBe(false);
  });

  it('keeps the draft’s chosen pillar and cost band when the form posts empty selects', async () => {
    const fakes = harness({
      drafts: [
        fakeDraft({
          id: 'sdr_DRAFT1',
          authorId: 'mbr_MEMBER1',
          pillar: 'health',
          costBand: 'under_5m',
        }),
      ],
    });
    const result = await saveSubmissionDraft(caller, fakes.ports, {
      draftId: 'sdr_DRAFT1',
      pillar: '',
      costBand: '',
    });

    expect(result.ok).toBe(true);
    expect(fakes.drafts[0]).toMatchObject({ pillar: 'health', costBand: 'under_5m' });
  });

  it('stores a chosen pillar and cost band', async () => {
    const fakes = harness();
    const result = await saveSubmissionDraft(caller, fakes.ports, {
      type: 'proposal',
      body: 'Half a sentence',
      pillar: 'economy_and_jobs',
      costBand: '100m_to_500m',
    });

    expect(result.ok).toBe(true);
    expect(fakes.drafts[0]).toMatchObject({
      pillar: 'economy_and_jobs',
      costBand: '100m_to_500m',
    });
  });

  it('refuses a draft owned by another member', async () => {
    const fakes = harness({
      drafts: [fakeDraft({ id: 'sdr_OTHER', authorId: 'mbr_MEMBER2' })],
    });
    const result = await saveSubmissionDraft(caller, fakes.ports, { draftId: 'sdr_OTHER' });
    expect(result).toMatchObject({
      ok: false,
      code: 'FORBIDDEN_ROLE',
      cause: 'DRAFT_OWNED_BY_ANOTHER_MEMBER',
    });
  });

  it('treats an expired draft as not found', async () => {
    const fakes = harness({
      drafts: [
        fakeDraft({
          id: 'sdr_EXPIRED',
          authorId: 'mbr_MEMBER1',
          expiresAt: '2026-11-18T08:59:59Z',
        }),
      ],
    });
    const result = await saveSubmissionDraft(caller, fakes.ports, { draftId: 'sdr_EXPIRED' });
    expect(result).toMatchObject({ ok: false, code: 'NOT_FOUND', cause: 'DRAFT_EXPIRED' });
  });

  it('records the answer and replays it for the same idempotency key', async () => {
    const fakes = harness();
    const input = {
      type: 'issue' as const,
      body: 'The borehole at Agbowo market has been dry since March.',
      pillar: 'infrastructure' as const,
      idempotencyKey: '11111111-1111-4111-8111-111111111111',
    };
    const first = await saveSubmissionDraft(caller, fakes.ports, input);
    const second = await saveSubmissionDraft(caller, fakes.ports, input);
    expect(second).toEqual(first);
    expect(fakes.drafts).toHaveLength(1);
    expect(fakes.audit).toHaveLength(1);
  });

  it('refuses a key reused with a different payload', async () => {
    const fakes = harness();
    await saveSubmissionDraft(caller, fakes.ports, {
      body: 'The borehole at Agbowo market has been dry since March.',
      idempotencyKey: '22222222-2222-4222-8222-222222222222',
    });
    const second = await saveSubmissionDraft(caller, fakes.ports, {
      body: 'Another sentence entirely about the school roof.',
      idempotencyKey: '22222222-2222-4222-8222-222222222222',
    });
    expect(second).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      cause: 'IDEMPOTENCY_KEY_REUSED',
      fields: { 'Idempotency-Key': 'REUSED_WITH_DIFFERENT_PAYLOAD' },
    });
  });

  it('refuses the write when the audit append fails', async () => {
    const fakes = harness({ auditUnavailable: true });
    const result = await saveSubmissionDraft(caller, fakes.ports, {
      body: 'The borehole at Agbowo market has been dry since March.',
    });
    expect(result).toMatchObject({
      ok: false,
      code: 'SERVICE_DEGRADED',
      cause: 'AUDIT_APPEND_FAILED',
    });
  });

  it('keeps the draft when analytics is down', async () => {
    const fakes = harness({ analyticsUnavailable: true });
    const result = await saveSubmissionDraft(caller, fakes.ports, {
      type: 'issue',
      pillar: 'health',
      body: 'The borehole at Agbowo market has been dry since March.',
    });
    expect(result.ok).toBe(true);
    expect(fakes.drafts).toHaveLength(1);
  });

  it('durably queues the save when the primary store refuses it', async () => {
    const fakes = harness({ storeUnavailable: true });
    const result = await saveSubmissionDraft(caller, fakes.ports, {
      body: 'The borehole at Agbowo market has been dry since March.',
      idempotencyKey: '99999999-9999-4999-8999-999999999999',
    });
    expect(result).toMatchObject({ ok: true, queued: true, durable: true });
    expect(fakes.queued).toEqual([
      {
        kind: 'submission.draft_save',
        idempotencyKey: '99999999-9999-4999-8999-999999999999',
      },
    ]);
  });

  it('never stores a value publication would refuse', async () => {
    const fakes = harness();
    const result = await saveSubmissionDraft(caller, fakes.ports, {
      type: 'plea',
      pillar: 'not_a_pillar',
      body: 'x'.repeat(2001),
    });
    expect(result).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      cause: 'DRAFT_SAVE_INVALID',
      fields: {
        type: 'ENUM_MISMATCH',
        pillar: 'ENUM_MISMATCH',
        body: 'TOO_LONG',
      },
    });
    expect(fakes.drafts).toEqual([]);
  });

  it('requires a member session', async () => {
    const fakes = harness();
    const signedOut: SubmissionCaller = { kind: 'public' };
    expect(await saveSubmissionDraft(signedOut, fakes.ports, {})).toMatchObject({
      ok: false,
      code: 'UNAUTHENTICATED',
    });
  });
});
