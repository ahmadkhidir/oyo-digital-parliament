/**
 * `C-094` authorised media read: visibility is the parent's, and a withheld media returns with a restore.
 */
import { describe, expect, it } from 'vitest';
import { readAttachmentMedia } from './read-attachment-media.ts';
import {
  createAttachmentHarness,
  fakeAttachmentRecord,
  fakeAttachmentSubmission,
} from '../fakes.ts';

const member = { kind: 'member' as const, memberId: 'mbr_0001' };
const otherMember = { kind: 'member' as const, memberId: 'mbr_9999' };
const legalReviewer = {
  kind: 'staff' as const,
  staffId: 'stf_REV1',
  role: 'legal_reviewer' as const,
};
const moderator = {
  kind: 'staff' as const,
  staffId: 'stf_MOD1',
  role: 'moderator' as const,
};

function harness(status: 'awaiting_decision' | 'withheld' | 'takedown') {
  const submission = fakeAttachmentSubmission({
    id: 'sub_0001',
    reference: 'ODP-004821',
    authorId: 'mbr_0001',
    status: status === 'takedown' ? 'withheld' : status,
    ...(status === 'withheld' ? { legalReviewId: 'lrv_0001' } : {}),
  });
  return {
    submission,
    fakes: createAttachmentHarness({
      submissions: [submission],
      attachments: [
        fakeAttachmentRecord({
          id: 'att_0001',
          parent: {
            kind: 'submission',
            submissionId: 'sub_0001',
            reference: 'ODP-004821',
            authorId: 'mbr_0001',
            status: submission.status,
          },
          altText: 'A dry standpipe beside the market stalls.',
        }),
      ],
    }),
  };
}

describe('readAttachmentMedia', () => {
  it('serves a public submission’s media to any caller', async () => {
    const publicRead = harness('awaiting_decision');
    expect(
      await readAttachmentMedia({ kind: 'public' }, publicRead.fakes.ports, {
        attachmentId: 'att_0001',
        variant: 'thumbnail',
      }),
    ).toMatchObject({
      ok: true,
      attachmentId: 'att_0001',
      variant: 'thumbnail',
      visibility: 'public',
    });
  });

  it('serves a withheld submission’s media to its author and the legal reviewer only', async () => {
    const withheld = harness('withheld');
    expect(
      await readAttachmentMedia(member, withheld.fakes.ports, { attachmentId: 'att_0001' }),
    ).toMatchObject({ ok: true, visibility: 'private' });
    expect(
      await readAttachmentMedia(legalReviewer, withheld.fakes.ports, { attachmentId: 'att_0001' }),
    ).toMatchObject({ ok: true, visibility: 'private' });
    expect(
      await readAttachmentMedia(otherMember, withheld.fakes.ports, { attachmentId: 'att_0001' }),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(
      await readAttachmentMedia(moderator, withheld.fakes.ports, { attachmentId: 'att_0001' }),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(
      await readAttachmentMedia({ kind: 'public' }, withheld.fakes.ports, {
        attachmentId: 'att_0001',
      }),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('returns the media when the submission is restored, with no separate media state', async () => {
    const restored = harness('awaiting_decision');
    expect(
      await readAttachmentMedia({ kind: 'public' }, restored.fakes.ports, {
        attachmentId: 'att_0001',
      }),
    ).toMatchObject({ ok: true, visibility: 'public' });
  });

  it('answers NOT_FOUND for media deleted under a legal duty, to everyone', async () => {
    const deleted = createAttachmentHarness({
      submissions: [
        fakeAttachmentSubmission({
          id: 'sub_0001',
          reference: 'ODP-004821',
          authorId: 'mbr_0001',
          status: 'withheld',
        }),
      ],
      attachments: [
        fakeAttachmentRecord({
          id: 'att_0001',
          parent: {
            kind: 'submission',
            submissionId: 'sub_0001',
            reference: 'ODP-004821',
            authorId: 'mbr_0001',
            status: 'withheld',
          },
          mediaDeletedAt: '2026-11-19T11:00:00Z',
        }),
      ],
    });
    for (const caller of [{ kind: 'public' as const }, member, legalReviewer]) {
      expect(
        await readAttachmentMedia(caller, deleted.ports, { attachmentId: 'att_0001' }),
      ).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    }
  });

  it('serves a draft’s media to its author and the organiser who holds its ward', async () => {
    const fakes = createAttachmentHarness({
      attachments: [
        fakeAttachmentRecord({
          id: 'att_0001',
          parent: {
            kind: 'draft',
            draftId: 'sdr_0001',
            authorId: 'mbr_0001',
            wardId: 'ward_001',
            status: 'draft',
          },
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
      await readAttachmentMedia(member, fakes.ports, { attachmentId: 'att_0001' }),
    ).toMatchObject({ ok: true, visibility: 'private' });
    expect(
      await readAttachmentMedia(organiser, fakes.ports, { attachmentId: 'att_0001' }),
    ).toMatchObject({ ok: true, visibility: 'private' });
    expect(
      await readAttachmentMedia(elsewhere, fakes.ports, { attachmentId: 'att_0001' }),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('refuses a poster for an image and an unknown identifier as one answer', async () => {
    const fakes = harness('awaiting_decision');
    expect(
      await readAttachmentMedia(member, fakes.fakes.ports, {
        attachmentId: 'att_0001',
        variant: 'poster',
      }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      cause: 'ATTACHMENT_VARIANT_NOT_AVAILABLE',
    });
    expect(
      await readAttachmentMedia(member, fakes.fakes.ports, { attachmentId: 'att_9999' }),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('serves no variant before processing completes or after a failed processing', async () => {
    const queued = createAttachmentHarness({
      submissions: [
        fakeAttachmentSubmission({
          id: 'sub_0001',
          reference: 'ODP-004821',
          authorId: 'mbr_0001',
          status: 'awaiting_decision',
        }),
      ],
      attachments: [
        fakeAttachmentRecord({
          id: 'att_0001',
          parent: {
            kind: 'submission',
            submissionId: 'sub_0001',
            reference: 'ODP-004821',
            authorId: 'mbr_0001',
            status: 'awaiting_decision',
          },
          processingState: 'queued',
        }),
        fakeAttachmentRecord({
          id: 'att_0002',
          parent: {
            kind: 'submission',
            submissionId: 'sub_0001',
            reference: 'ODP-004821',
            authorId: 'mbr_0001',
            status: 'awaiting_decision',
          },
          processingState: 'failed',
          scanState: 'clean',
        }),
      ],
    });
    expect(
      await readAttachmentMedia(member, queued.ports, { attachmentId: 'att_0001' }),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(
      await readAttachmentMedia(member, queued.ports, { attachmentId: 'att_0002' }),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });
});
