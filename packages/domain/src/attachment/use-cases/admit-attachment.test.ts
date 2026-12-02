/**
 * `C-094` upload admission: the limits are applied before a transfer, and only the draft's owner may add.
 */
import { describe, expect, it } from 'vitest';
import { admitAttachment } from './admit-attachment.ts';
import {
  FAKE_NOW,
  createAttachmentHarness,
  fakeAttachmentDraft,
  fakeAttachmentRecord,
} from '../fakes.ts';

const member = { kind: 'member' as const, memberId: 'mbr_0001' };

function harnessWith(images: number, videos = 0) {
  const draft = fakeAttachmentDraft({ id: 'sdr_0001', authorId: 'mbr_0001' });
  const records = [
    ...Array.from({ length: images }, (_, index) =>
      fakeAttachmentRecord({
        id: `att_${String(index + 1).padStart(4, '0')}`,
        parent: {
          kind: 'draft',
          draftId: 'sdr_0001',
          authorId: 'mbr_0001',
          status: 'draft',
        },
        position: index + 1,
      }),
    ),
    ...Array.from({ length: videos }, (_, index) =>
      fakeAttachmentRecord({
        id: `att_010${String(index)}`,
        kind: 'video',
        parent: {
          kind: 'draft',
          draftId: 'sdr_0001',
          authorId: 'mbr_0001',
          status: 'draft',
        },
        position: 6,
      }),
    ),
  ];
  return createAttachmentHarness({ drafts: [draft], attachments: records });
}

describe('admitAttachment', () => {
  it('admits the first five images and one video, assigning the server position', async () => {
    const fakes = harnessWith(1);
    const result = await admitAttachment(member, fakes.ports, {
      draftId: 'sdr_0001',
      contentType: 'image/jpeg',
      byteSize: 1024,
    });
    expect(result).toMatchObject({ ok: true, kind: 'image', position: 2 });

    const video = await admitAttachment(member, fakes.ports, {
      draftId: 'sdr_0001',
      contentType: 'video/mp4',
      byteSize: 1024,
      durationSeconds: 12,
    });
    expect(video).toMatchObject({ ok: true, kind: 'video', position: 6 });
  });

  it('refuses a sixth image and a second video before the transfer', async () => {
    expect(
      await admitAttachment(member, harnessWith(5).ports, {
        draftId: 'sdr_0001',
        contentType: 'image/jpeg',
        byteSize: 1024,
      }),
    ).toMatchObject({ ok: false, code: 'POLICY_VIOLATION', cause: 'ATTACHMENT_LIMIT_EXCEEDED' });

    expect(
      await admitAttachment(member, harnessWith(0, 1).ports, {
        draftId: 'sdr_0001',
        contentType: 'video/mp4',
        byteSize: 1024,
      }),
    ).toMatchObject({ ok: false, code: 'POLICY_VIOLATION', cause: 'ATTACHMENT_LIMIT_EXCEEDED' });
  });

  it('refuses a format or size outside the accepted band', async () => {
    const fakes = harnessWith(0);
    expect(
      await admitAttachment(member, fakes.ports, {
        draftId: 'sdr_0001',
        contentType: 'image/gif',
        byteSize: 1024,
      }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_FAILED', fields: { file: 'ENUM_MISMATCH' } });
    expect(
      await admitAttachment(member, fakes.ports, {
        draftId: 'sdr_0001',
        contentType: 'image/jpeg',
        byteSize: 6 * 1024 * 1024,
      }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_FAILED', fields: { file: 'OUT_OF_BAND' } });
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
    });
    const organiser = {
      kind: 'staff' as const,
      staffId: 'stf_ORG1',
      role: 'ward_organiser' as const,
      wardId: 'ward_001',
    };
    const elsewhere = { ...organiser, wardId: 'ward_002' };
    const input = { draftId: 'sdr_0001', contentType: 'image/jpeg', byteSize: 1024 };

    expect(await admitAttachment(organiser, fakes.ports, input)).toMatchObject({
      ok: true,
      kind: 'image',
      position: 1,
    });
    expect(await admitAttachment(elsewhere, fakes.ports, input)).toMatchObject({
      ok: false,
      code: 'POLICY_VIOLATION',
      cause: 'DRAFT_NOT_OWNED',
    });
    expect(
      await admitAttachment(
        { kind: 'staff', staffId: 'stf_ORG1', role: 'ward_organiser' },
        fakes.ports,
        input,
      ),
    ).toMatchObject({ ok: false, code: 'POLICY_VIOLATION', cause: 'DRAFT_NOT_OWNED' });
  });

  it('refuses another member’s draft and an expired draft as one NOT_FOUND', async () => {
    const fakes = harnessWith(0);
    expect(
      await admitAttachment({ kind: 'member', memberId: 'mbr_9999' }, fakes.ports, {
        draftId: 'sdr_0001',
        contentType: 'image/jpeg',
        byteSize: 1024,
      }),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND', cause: 'DRAFT_NOT_FOUND' });

    const expired = createAttachmentHarness({
      drafts: [
        fakeAttachmentDraft({
          id: 'sdr_0001',
          authorId: 'mbr_0001',
          expiresAt: '2026-11-17T09:00:00Z',
        }),
      ],
      now: FAKE_NOW,
    });
    expect(
      await admitAttachment(member, expired.ports, {
        draftId: 'sdr_0001',
        contentType: 'image/jpeg',
        byteSize: 1024,
      }),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND', cause: 'DRAFT_EXPIRED' });
  });
});

