/**
 * The Submission Form's upload control (`screens/06-submission-form.md`, `C-094`, `FEAT-015`).
 *
 * The component tests read the states a resident sees: the limit stated before a sixth image can be
 * chosen, a failed capture with its description kept and a retry, and a ready capture whose
 * description is required before publication.
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { catalogues } from '../../../../messages';
import type { DraftAttachmentView } from '../_lib/attachments';
import { UploadField } from './upload-field';

const COPY = catalogues['en-NG'].submit;

/** One ready image the draft already holds. */
function image(position: number, overrides: Partial<DraftAttachmentView> = {}): DraftAttachmentView {
  return {
    id: `att_0000000000000000000000000${String(position)}`,
    kind: 'image',
    position,
    processingState: 'processed',
    scanState: 'clean',
    failureCode: null,
    altText: 'A standpipe beside the market.',
    caption: '',
    thumbnailPath: `/api/attachments/att_${String(position)}?variant=thumbnail`,
    mediaPath: `/api/attachments/att_${String(position)}`,
    posterPath: null,
    ...overrides,
  };
}

/** Renders the control for one draft's rows. */
function renderField(initial: readonly DraftAttachmentView[]): ReturnType<typeof render> {
  return render(
    <UploadField
      copy={COPY}
      initial={initial}
      draftId="sdr_01J9Z7C5E7G9J1L3N5P7Q9R1ST"
      fieldErrors={{}}
      ensureDraft={vi.fn(async () => ({
        draftId: 'sdr_01J9Z7C5E7G9J1L3N5P7Q9R1ST',
        error: null,
      }))}
      onDraftId={vi.fn()}
      onBlockedChange={vi.fn()}
    />,
  );
}

describe('the evidence upload control (screens/06-submission-form.md)', () => {
  it('states the limit and disables the add control once five images and a video are held', () => {
    const { container } = renderField([
      ...[1, 2, 3, 4, 5].map((position) => image(position)),
      image(6, { kind: 'video', posterPath: null }),
    ]);

    const input = container.querySelector('input[type="file"]');
    expect(input).not.toBeNull();
    expect(input).toBeDisabled();
    expect(screen.getAllByText(COPY.upload.limitImages).length).toBeGreaterThan(0);
  });

  it('keeps a failed capture’s description and offers a retry', () => {
    renderField([
      image(1, {
        processingState: 'failed',
        scanState: 'pending',
        failureCode: 'TRANSCODE_FAILED',
        thumbnailPath: null,
        mediaPath: null,
      }),
    ]);

    expect(screen.getByText(COPY.upload.failed)).toBeInTheDocument();
    expect(screen.getByText(COPY.upload.failureCodes.TRANSCODE_FAILED)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: COPY.upload.retry })).toBeInTheDocument();
    expect(screen.getByLabelText(COPY.upload.descriptionImage)).toHaveValue(
      'A standpipe beside the market.',
    );
  });

  it('requires a description on a ready capture before publication', () => {
    renderField([image(1, { altText: '' })]);

    const description = screen.getByLabelText(COPY.upload.descriptionImage);
    expect(description).toBeRequired();
    expect(screen.getByText(COPY.upload.descriptionRequired)).toBeInTheDocument();
  });

  it('shows the safety hold rather than a ready state', () => {
    renderField([image(1, { scanState: 'held' })]);
    expect(screen.getByText(COPY.upload.held)).toBeInTheDocument();
  });
});
