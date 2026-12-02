/**
 * `FEAT-015` edge case: an upload abandoned with its submission is discarded with the draft.
 */
import { describe, expect, it } from 'vitest';
import { discardDraftAttachments } from './discard-draft-attachments.ts';
import { createAttachmentHarness, fakeAttachmentDraft, fakeAttachmentRecord } from '../fakes.ts';

const member = { kind: 'member' as const, memberId: 'mbr_0001' };
const draft = fakeAttachmentDraft({ id: 'sdr_0001', authorId: 'mbr_0001' });
const draftParent = {
  kind: 'draft' as const,
  draftId: 'sdr_0001',
  authorId: 'mbr_0001',
  status: 'draft' as const,
};

describe('discardDraftAttachments', () => {
  it('deletes the stored media and the rows of an abandoned draft', async () => {
    const fakes = createAttachmentHarness({
      drafts: [draft],
      attachments: [
        fakeAttachmentRecord({ id: 'att_0001', parent: draftParent }),
        fakeAttachmentRecord({ id: 'att_0002', kind: 'video', position: 6, parent: draftParent }),
      ],
    });

    expect(await discardDraftAttachments(member, fakes.ports, { draftId: 'sdr_0001' })).toEqual({
      ok: true,
      removedCount: 2,
    });
    expect(fakes.deletedStorageReferences).toEqual(['store_att_0001', 'store_att_0002']);
    expect(fakes.attachments).toEqual([]);
    expect(fakes.audit).toHaveLength(1);
    expect(fakes.audit[0]).toMatchObject({
      action: 'media.draft_discarded',
      entityType: 'SubmissionDraft',
      entityId: 'sdr_0001',
      reason: 'DRAFT_MEDIA_DISCARDED',
    });
  });

  it('answers zero for a draft with no media, and refuses another member’s draft', async () => {
    const fakes = createAttachmentHarness({ drafts: [draft] });
    expect(await discardDraftAttachments(member, fakes.ports, { draftId: 'sdr_0001' })).toEqual({
      ok: true,
      removedCount: 0,
    });
    expect(fakes.audit).toEqual([]);

    expect(
      await discardDraftAttachments(
        { kind: 'member', memberId: 'mbr_9999' },
        fakes.ports,
        { draftId: 'sdr_0001' },
      ),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('holds an assisted-intake organiser to the draft’s ward', async () => {
    const fakes = createAttachmentHarness({
      drafts: [
        fakeAttachmentDraft({
          id: 'sdr_0001',
          authorId: 'mbr_0001',
          wardId: 'ward_001',
        }),
      ],
      attachments: [
        fakeAttachmentRecord({
          id: 'att_0001',
          parent: { ...draftParent, wardId: 'ward_001' },
        }),
      ],
    });
    const organiser = {
      kind: 'staff' as const,
      staffId: 'stf_ORG1',
      role: 'ward_organiser' as const,
      wardId: 'ward_001',
    };
    const elsewhere = { ...organiser, wardId: 'ward_002' };

    expect(
      await discardDraftAttachments(elsewhere, fakes.ports, { draftId: 'sdr_0001' }),
    ).toMatchObject({ ok: false, code: 'POLICY_VIOLATION', cause: 'DRAFT_NOT_OWNED' });
    expect(fakes.attachments).toHaveLength(1);
    expect(fakes.deletedStorageReferences).toEqual([]);

    expect(
      await discardDraftAttachments(organiser, fakes.ports, { draftId: 'sdr_0001' }),
    ).toEqual({ ok: true, removedCount: 1 });
  });

  it('leaves the row for a retry when the media store refuses', async () => {
    const fakes = createAttachmentHarness({
      drafts: [draft],
      attachments: [fakeAttachmentRecord({ id: 'att_0001', parent: draftParent })],
      mediaStoreUnavailable: true,
    });
    expect(await discardDraftAttachments(member, fakes.ports, { draftId: 'sdr_0001' })).toMatchObject(
      { ok: false, code: 'SERVICE_DEGRADED', cause: 'MEDIA_STORE_UNAVAILABLE' },
    );
    expect(fakes.attachments).toHaveLength(1);
  });
});
