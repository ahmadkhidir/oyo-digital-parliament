/**
 * `C-013` tests: discard removes a private draft and nothing public, and an unknown, expired or
 * another member's draft answers the same `NOT_FOUND`.
 */
import { describe, expect, it } from 'vitest';
import { discardSubmissionDraft } from './discard-submission-draft.ts';
import { createSubmissionHarness, fakeDraft } from '../fakes.ts';
import type { SubmissionCaller } from '../entities.ts';

const caller: SubmissionCaller = { kind: 'member', memberId: 'mbr_MEMBER1' };
const member = { id: 'mbr_MEMBER1', wardStatus: 'unresolved' as const };

describe('discardSubmissionDraft', () => {
  it('discards the caller’s own draft and audits once', async () => {
    const fakes = createSubmissionHarness({
      members: [member],
      drafts: [fakeDraft({ id: 'sdr_DRAFT1', authorId: 'mbr_MEMBER1' })],
    });
    const result = await discardSubmissionDraft(caller, fakes.ports, { draftId: 'sdr_DRAFT1' });
    expect(result).toEqual({ ok: true, discarded: true });
    expect(fakes.drafts).toEqual([]);
    expect(fakes.audit).toHaveLength(1);
    expect(fakes.audit[0]).toMatchObject({
      action: 'submission.draft_discarded',
      entityId: 'sdr_DRAFT1',
    });
  });

  it('answers NOT_FOUND for another member’s draft', async () => {
    const fakes = createSubmissionHarness({
      members: [member],
      drafts: [fakeDraft({ id: 'sdr_OTHER', authorId: 'mbr_MEMBER2' })],
    });
    const result = await discardSubmissionDraft(caller, fakes.ports, { draftId: 'sdr_OTHER' });
    expect(result).toMatchObject({ ok: false, code: 'NOT_FOUND', cause: 'DRAFT_NOT_FOUND' });
    expect(fakes.drafts).toHaveLength(1);
  });

  it('answers NOT_FOUND for an expired draft', async () => {
    const fakes = createSubmissionHarness({
      members: [member],
      drafts: [
        fakeDraft({
          id: 'sdr_EXPIRED',
          authorId: 'mbr_MEMBER1',
          expiresAt: '2026-11-17T00:00:00Z',
        }),
      ],
    });
    expect(
      await discardSubmissionDraft(caller, fakes.ports, { draftId: 'sdr_EXPIRED' }),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('replays the same answer for the same idempotency key', async () => {
    const fakes = createSubmissionHarness({
      members: [member],
      drafts: [fakeDraft({ id: 'sdr_DRAFT1', authorId: 'mbr_MEMBER1' })],
    });
    const input = { draftId: 'sdr_DRAFT1', idempotencyKey: '33333333-3333-4333-8333-333333333333' };
    const first = await discardSubmissionDraft(caller, fakes.ports, input);
    const second = await discardSubmissionDraft(caller, fakes.ports, input);
    expect(second).toEqual(first);
    expect(fakes.audit).toHaveLength(1);
  });

  it('refuses the discard when the audit append fails', async () => {
    const fakes = createSubmissionHarness({
      members: [member],
      drafts: [fakeDraft({ id: 'sdr_DRAFT1', authorId: 'mbr_MEMBER1' })],
      auditUnavailable: true,
    });
    expect(
      await discardSubmissionDraft(caller, fakes.ports, { draftId: 'sdr_DRAFT1' }),
    ).toMatchObject({
      ok: false,
      code: 'SERVICE_DEGRADED',
      cause: 'AUDIT_APPEND_FAILED',
    });
  });
});
