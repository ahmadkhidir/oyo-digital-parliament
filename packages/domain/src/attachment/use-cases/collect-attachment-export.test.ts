/**
 * `C-067` data rights: media is exported with the submission and discarded with a draft.
 */
import { describe, expect, it } from 'vitest';
import { collectAttachmentExport } from './collect-attachment-export.ts';
import { createAttachmentHarness, fakeAttachmentRecord } from '../fakes.ts';

const member = { kind: 'member' as const, memberId: 'mbr_0001' };
const operator = {
  kind: 'staff' as const,
  staffId: 'stf_OPS1',
  role: 'operator' as const,
};
const submissionParent = {
  kind: 'submission' as const,
  submissionId: 'sub_0001',
  reference: 'ODP-004821',
  authorId: 'mbr_0001',
  status: 'awaiting_decision' as const,
};
const draftParent = {
  kind: 'draft' as const,
  draftId: 'sdr_0001',
  authorId: 'mbr_0001',
  status: 'draft' as const,
};

function harness() {
  return createAttachmentHarness({
    attachments: [
      fakeAttachmentRecord({
        id: 'att_0001',
        parent: submissionParent,
        altText: 'A dry standpipe beside the market stalls.',
      }),
      fakeAttachmentRecord({
        id: 'att_0002',
        kind: 'video',
        position: 6,
        parent: { ...submissionParent, status: 'withheld' },
        caption: 'Water running from the tap after the repair.',
      }),
      fakeAttachmentRecord({
        id: 'att_0003',
        parent: { ...submissionParent, status: 'withheld' },
        mediaDeletedAt: '2026-11-19T11:00:00Z',
      }),
      fakeAttachmentRecord({ id: 'att_0004', parent: draftParent }),
    ],
  });
}

describe('collectAttachmentExport', () => {
  it('copies published and held media, omits the legally deleted and discards the draft’s', async () => {
    const result = await collectAttachmentExport(member, harness().ports, {
      memberId: 'mbr_0001',
    });
    expect(result).toMatchObject({ unavailableCount: 1 });
    const items = (result as { items: readonly { attachment: { id: string } }[] }).items;
    expect(items.map((row) => row.attachment.id)).toEqual(['att_0001', 'att_0002']);
  });

  it('lets an operator build the export and refuses another member', async () => {
    expect(
      await collectAttachmentExport(operator, harness().ports, { memberId: 'mbr_0001' }),
    ).toMatchObject({ unavailableCount: 1 });
    expect(
      await collectAttachmentExport(
        { kind: 'member', memberId: 'mbr_9999' },
        harness().ports,
        { memberId: 'mbr_0001' },
      ),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN_ROLE' });
  });

  it('refuses an unauthenticated caller and reports an unreadable media store', async () => {
    expect(
      await collectAttachmentExport({ kind: 'public' }, harness().ports, { memberId: 'mbr_0001' }),
    ).toMatchObject({ ok: false, code: 'UNAUTHENTICATED' });
    expect(
      await collectAttachmentExport(
        member,
        createAttachmentHarness({ attachmentStoreUnavailable: true }).ports,
        { memberId: 'mbr_0001' },
      ),
    ).toMatchObject({ ok: false, code: 'SERVICE_DEGRADED', cause: 'MEDIA_STORE_UNAVAILABLE' });
  });
});

