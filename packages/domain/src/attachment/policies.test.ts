/**
 * `FEAT-015` evidence attachments: the limits, the descriptions, the publication gate and visibility.
 */
import { describe, expect, it } from 'vitest';
import {
  MAX_IMAGES,
  VIDEO_MAX_BYTES,
  VIDEO_MAX_DURATION_SECONDS,
  attachmentKindFor,
  attachmentPublicationGate,
  canAcceptAnother,
  dataDispositionOf,
  hasRequiredDescription,
  mediaDeletionIsPermitted,
  mediaVisibilityOf,
  positionFor,
  readAttachmentDescription,
  readAttachmentFile,
  type GateAttachment,
} from './policies.ts';
import { fakeAttachmentRecord } from './fakes.ts';

const draft = {
  kind: 'draft' as const,
  draftId: 'sdr_0001',
  authorId: 'mbr_0001',
  status: 'draft' as const,
};

const submission = {
  kind: 'submission' as const,
  submissionId: 'sub_0001',
  reference: 'ODP-004821',
  authorId: 'mbr_0001',
  status: 'awaiting_decision' as const,
};

function gateItem(overrides: Partial<GateAttachment> = {}): GateAttachment {
  return {
    id: 'att_0001',
    kind: 'image',
    position: 1,
    draftId: 'sdr_0001',
    processingState: 'processed',
    scanState: 'clean',
    altText: 'A dry standpipe beside the market stalls.',
    ...overrides,
  };
}

describe('attachment upload limits', () => {
  it('accepts the four formats and refuses anything else before a transfer', () => {
    for (const contentType of ['image/jpeg', 'image/png', 'image/webp', 'video/mp4']) {
      const reading = readAttachmentFile({ contentType, byteSize: 1024 });
      expect(reading.ok).toBe(true);
    }
    expect(attachmentKindFor('image/gif')).toBeNull();
    expect(
      readAttachmentFile({ contentType: 'image/gif', byteSize: 1024 }),
    ).toMatchObject({ ok: false, fields: { file: 'ENUM_MISMATCH' } });
  });

  it('refuses an image above 5 MB and a video above 25 MB or 30 seconds', () => {
    expect(
      readAttachmentFile({ contentType: 'image/jpeg', byteSize: 5 * 1024 * 1024 + 1 }),
    ).toMatchObject({ ok: false, fields: { file: 'OUT_OF_BAND' } });
    expect(
      readAttachmentFile({ contentType: 'video/mp4', byteSize: VIDEO_MAX_BYTES + 1 }),
    ).toMatchObject({ ok: false, fields: { file: 'OUT_OF_BAND' } });
    expect(
      readAttachmentFile({
        contentType: 'video/mp4',
        byteSize: 1024,
        durationSeconds: VIDEO_MAX_DURATION_SECONDS + 1,
      }),
    ).toMatchObject({ ok: false, fields: { file: 'OUT_OF_BAND' } });
  });

  it('allows five images and one video, and refuses a sixth image or a second video', () => {
    const images = Array.from({ length: MAX_IMAGES }, (_, index) => ({
      kind: 'image' as const,
      position: index + 1,
    }));
    expect(canAcceptAnother({ kind: 'image', held: images })).toBe(false);
    expect(canAcceptAnother({ kind: 'video', held: images })).toBe(true);
    expect(canAcceptAnother({ kind: 'image', held: images.slice(0, 4) })).toBe(true);
    expect(canAcceptAnother({ kind: 'video', held: [{ kind: 'video' }] })).toBe(false);
  });

  it('assigns the next free image position and position 6 to the video', () => {
    const held = [
      { kind: 'image' as const, position: 1 },
      { kind: 'image' as const, position: 3 },
    ];
    expect(positionFor('image', held)).toBe(2);
    expect(positionFor('video', held)).toBe(6);
  });
});

describe('attachment descriptions', () => {
  it('requires alt text on an image and a caption on a video', () => {
    expect(hasRequiredDescription({ kind: 'image', altText: 'A queue at the standpipe.' })).toBe(
      true,
    );
    expect(hasRequiredDescription({ kind: 'image' })).toBe(false);
    expect(hasRequiredDescription({ kind: 'video', caption: 'Water running from the tap.' })).toBe(
      true,
    );
    expect(hasRequiredDescription({ kind: 'video', altText: 'Wrong field.' })).toBe(false);
  });

  it('refuses a description that belongs to the other kind, and one above 300 characters', () => {
    expect(readAttachmentDescription({ kind: 'image', caption: 'A caption' })).toMatchObject({
      ok: false,
      fields: { caption: 'ENUM_MISMATCH' },
    });
    expect(
      readAttachmentDescription({ kind: 'image', altText: 'x'.repeat(301) }),
    ).toMatchObject({ ok: false, fields: { altText: 'TOO_LONG' } });
    expect(readAttachmentDescription({ kind: 'video', caption: null })).toEqual({
      ok: true,
      field: 'caption',
      value: null,
    });
  });
});

describe('the publication gate', () => {
  it('publishes when every attachment is processed, scanned clean and described', () => {
    expect(
      attachmentPublicationGate({
        draftId: 'sdr_0001',
        heldByDraft: [gateItem()],
        named: [gateItem()],
        requestedIds: ['att_0001'],
      }),
    ).toEqual({ ok: true, release: { publication: 'published' } });
  });

  it('refuses an undescribed attachment and names the field beside it', () => {
    const undescribed: GateAttachment = {
      id: 'att_0001',
      kind: 'image',
      position: 1,
      draftId: 'sdr_0001',
      processingState: 'processed',
      scanState: 'clean',
    };
    expect(
      attachmentPublicationGate({
        draftId: 'sdr_0001',
        heldByDraft: [undescribed],
        named: [undescribed],
        requestedIds: ['att_0001'],
      }),
    ).toMatchObject({
      ok: false,
      fields: { 'attachments[0].altText': 'REQUIRED' },
    });
  });

  it('refuses an unprocessed, failed or unscanned attachment with the C-014 cause', () => {
    const causes = (overrides: Partial<GateAttachment>) =>
      attachmentPublicationGate({
        draftId: 'sdr_0001',
        heldByDraft: [gateItem(overrides)],
        named: [gateItem(overrides)],
        requestedIds: ['att_0001'],
      });
    expect(causes({ processingState: 'queued' })).toMatchObject({
      ok: false,
      causes: [{ cause: 'ATTACHMENT_PROCESSING' }],
    });
    expect(causes({ processingState: 'processing' })).toMatchObject({
      ok: false,
      causes: [{ cause: 'ATTACHMENT_PROCESSING' }],
    });
    expect(causes({ processingState: 'failed' })).toMatchObject({
      ok: false,
      causes: [{ cause: 'ATTACHMENT_PROCESSING_FAILED' }],
    });
    // A scan that could not complete is a failed processing (`SCAN_UNAVAILABLE`), never clean:
    // the entity's scanState stays `pending | clean | held` and the failure is the processing state.
    expect(causes({ processingState: 'failed', scanState: 'clean' })).toMatchObject({
      ok: false,
      causes: [{ cause: 'ATTACHMENT_PROCESSING_FAILED' }],
    });
    expect(causes({ scanState: 'pending' })).toMatchObject({
      ok: false,
      causes: [{ cause: 'ATTACHMENT_SCAN_PENDING' }],
    });
  });

  it('holds the whole submission when a scan matched, naming every held attachment', () => {
    const held = gateItem({ scanState: 'held' });
    expect(
      attachmentPublicationGate({
        draftId: 'sdr_0001',
        heldByDraft: [gateItem({ id: 'att_0002' }), held],
        named: [gateItem({ id: 'att_0002' }), held],
        requestedIds: ['att_0002', 'att_0001'],
      }),
    ).toEqual({
      ok: true,
      release: { publication: 'withheld', heldAttachmentIds: ['att_0001'] },
    });
  });

  it('refuses an omitted draft attachment and one belonging to another draft', () => {
    const omitted = gateItem({ id: 'att_0002' });
    expect(
      attachmentPublicationGate({
        draftId: 'sdr_0001',
        heldByDraft: [gateItem(), omitted],
        named: [gateItem()],
        requestedIds: ['att_0001'],
      }),
    ).toMatchObject({ ok: false, causes: [{ cause: 'ATTACHMENT_OMITTED', attachmentId: 'att_0002' }] });

    const foreign = gateItem({ id: 'att_0003', draftId: 'sdr_9999' });
    expect(
      attachmentPublicationGate({
        draftId: 'sdr_0001',
        heldByDraft: [gateItem()],
        named: [gateItem(), foreign],
        requestedIds: ['att_0001', 'att_0003'],
      }),
    ).toMatchObject({ ok: false, causes: expect.arrayContaining([{ cause: 'ATTACHMENT_NOT_OWNED', attachmentId: 'att_0003' }]) });
  });

  it('refuses more than six attachments, more than five images or more than one video', () => {
    const sixImages = Array.from({ length: 6 }, (_, index) =>
      gateItem({ id: `att_000${String(index + 1)}`, position: index + 1 }),
    );
    expect(
      attachmentPublicationGate({
        draftId: 'sdr_0001',
        heldByDraft: sixImages,
        named: sixImages,
        requestedIds: sixImages.map((row) => row.id),
      }),
    ).toMatchObject({ ok: false, fields: { attachmentIds: 'OUT_OF_BAND' } });
  });
});

describe('media visibility and legal-duty deletion', () => {
  it('leaves and returns with the submission, and a draft is always private', () => {
    expect(mediaVisibilityOf({ ...draft })).toBe('private');
    expect(mediaVisibilityOf({ ...submission, status: 'withheld' })).toBe('private');
    expect(mediaVisibilityOf({ ...submission, status: 'out_of_area' })).toBe('private');
    expect(mediaVisibilityOf({ ...submission, status: 'awaiting_decision' })).toBe('public');
    expect(mediaVisibilityOf({ ...submission, status: 'decided' })).toBe('public');
    expect(mediaVisibilityOf({ ...submission, status: 'withdrawn' })).toBe('public');
    expect(mediaVisibilityOf({ ...submission, status: 'withheld' }, '2026-11-19T11:00:00Z')).toBe(
      'deleted',
    );
  });

  it('permits a legal-duty deletion only for a takedown of illegal content on a submission', () => {
    expect(
      mediaDeletionIsPermitted({
        status: 'takedown',
        reasonCategory: 'illegal_content',
        caseType: 'submission',
      }),
    ).toBe(true);
    expect(
      mediaDeletionIsPermitted({
        status: 'withheld',
        reasonCategory: 'illegal_content',
        caseType: 'submission',
      }),
    ).toBe(false);
    expect(
      mediaDeletionIsPermitted({
        status: 'takedown',
        reasonCategory: 'content_standards',
        caseType: 'submission',
      }),
    ).toBe(false);
    expect(
      mediaDeletionIsPermitted({
        status: 'takedown',
        reasonCategory: 'illegal_content',
        caseType: 'comment',
      }),
    ).toBe(false);
  });

  it('copies published media, omits legally deleted media and discards a draft’s', () => {
    expect(
      dataDispositionOf(fakeAttachmentRecord({ id: 'att_0001', parent: submission })),
    ).toBe('copy');
    expect(
      dataDispositionOf(
        fakeAttachmentRecord({
          id: 'att_0002',
          parent: { ...submission, status: 'withheld' },
          mediaDeletedAt: '2026-11-19T11:00:00Z',
        }),
      ),
    ).toBe('omitted');
    expect(dataDispositionOf(fakeAttachmentRecord({ id: 'att_0003', parent: draft }))).toBe(
      'discarded',
    );
  });
});
