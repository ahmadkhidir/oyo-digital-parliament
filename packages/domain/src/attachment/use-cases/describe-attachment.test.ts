/**
 * `C-094` description write: alt text for an image, a caption for a video, before publication only.
 */
import { describe, expect, it } from 'vitest';
import { describeAttachment } from './describe-attachment.ts';
import {
  createAttachmentHarness,
  fakeAttachmentDraft,
  fakeAttachmentRecord,
} from '../fakes.ts';

const member = { kind: 'member' as const, memberId: 'mbr_0001' };
const draft = fakeAttachmentDraft({ id: 'sdr_0001', authorId: 'mbr_0001' });
const draftParent = {
  kind: 'draft' as const,
  draftId: 'sdr_0001',
  authorId: 'mbr_0001',
  status: 'draft' as const,
};
const image = fakeAttachmentRecord({ id: 'att_0001', parent: draftParent });
const video = fakeAttachmentRecord({
  id: 'att_0002',
  kind: 'video',
  position: 6,
  parent: draftParent,
});

function harness(published = false) {
  return createAttachmentHarness({
    drafts: [draft],
    attachments: published
      ? [
          fakeAttachmentRecord({
            id: 'att_0001',
            parent: {
              kind: 'submission',
              submissionId: 'sub_0001',
              reference: 'ODP-004821',
              authorId: 'mbr_0001',
              status: 'awaiting_decision',
            },
          }),
        ]
      : [image, video],
  });
}

describe('describeAttachment', () => {
  it('sets alt text on an image and a caption on a video', async () => {
    const fakes = harness();
    expect(
      await describeAttachment(member, fakes.ports, {
        draftId: 'sdr_0001',
        attachmentId: 'att_0001',
        altText: 'A dry standpipe beside the market stalls.',
      }),
    ).toMatchObject({
      ok: true,
      attachment: { altText: 'A dry standpipe beside the market stalls.' },
    });
    expect(
      await describeAttachment(member, fakes.ports, {
        draftId: 'sdr_0001',
        attachmentId: 'att_0002',
        caption: 'Water running from the tap after the repair.',
      }),
    ).toMatchObject({ ok: true, attachment: { caption: 'Water running from the tap after the repair.' } });

    expect(fakes.audit).toHaveLength(2);
    expect(fakes.audit[0]).toMatchObject({
      action: 'media.described',
      entityType: 'Attachment',
      entityId: 'att_0001',
      reason: 'ATTACHMENT_DESCRIBED',
    });
  });

  it('refuses the description that belongs to the other kind', async () => {
    const fakes = harness();
    expect(
      await describeAttachment(member, fakes.ports, {
        draftId: 'sdr_0001',
        attachmentId: 'att_0001',
        caption: 'A caption on an image.',
      }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { caption: 'ENUM_MISMATCH' },
    });
    expect(fakes.audit).toEqual([]);
  });

  it('clears a description with null', async () => {
    const fakes = createAttachmentHarness({
      drafts: [draft],
      attachments: [
        fakeAttachmentRecord({
          id: 'att_0001',
          parent: draftParent,
          altText: 'The old description.',
        }),
      ],
    });
    const result = await describeAttachment(member, fakes.ports, {
      draftId: 'sdr_0001',
      attachmentId: 'att_0001',
      altText: null,
    });
    expect(result).toMatchObject({ ok: true });
    expect((result as { attachment: { altText?: string } }).attachment.altText).toBeUndefined();
  });

  it('refuses a published attachment, another member’s draft and an unknown attachment', async () => {
    expect(
      await describeAttachment(member, harness(true).ports, {
        draftId: 'sdr_0001',
        attachmentId: 'att_0001',
        altText: 'A new description.',
      }),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND', cause: 'ATTACHMENT_NOT_FOUND' });

    const fakes = harness();
    expect(
      await describeAttachment(
        { kind: 'member', memberId: 'mbr_9999' },
        fakes.ports,
        {
          draftId: 'sdr_0001',
          attachmentId: 'att_0001',
          altText: 'A description.',
        },
      ),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(
      await describeAttachment(member, fakes.ports, {
        draftId: 'sdr_0001',
        attachmentId: 'att_9999',
        altText: 'A description.',
      }),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND', cause: 'ATTACHMENT_NOT_FOUND' });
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
    const input = {
      draftId: 'sdr_0001',
      attachmentId: 'att_0001',
      altText: 'A dry standpipe beside the market stalls.',
    };

    expect(await describeAttachment(elsewhere, fakes.ports, input)).toMatchObject({
      ok: false,
      code: 'POLICY_VIOLATION',
      cause: 'DRAFT_NOT_OWNED',
    });
    expect(fakes.audit).toEqual([]);
    expect(await describeAttachment(organiser, fakes.ports, input)).toMatchObject({ ok: true });
    expect(fakes.audit).toHaveLength(1);
  });

  it('returns the recorded answer when the same key and payload are retried', async () => {
    const fakes = harness();
    const input = {
      draftId: 'sdr_0001',
      attachmentId: 'att_0001',
      altText: 'A dry standpipe beside the market stalls.',
      idempotencyKey: 'idem-attach-description',
    };
    const first = await describeAttachment(member, fakes.ports, input);
    const replay = await describeAttachment(member, fakes.ports, input);
    expect(replay).toEqual(first);
    expect(fakes.audit).toHaveLength(1);

    expect(
      await describeAttachment(member, fakes.ports, {
        ...input,
        altText: 'A different description.',
      }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      cause: 'IDEMPOTENCY_KEY_REUSED',
    });
  });
});

