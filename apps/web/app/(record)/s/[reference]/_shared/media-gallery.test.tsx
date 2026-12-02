/**
 * The media gallery and player (`screens/07-submission-detail.md`, `C-023`, `FEAT-015`).
 *
 * The tests read the rendered result as a reader does: an image carries the author's description as
 * its alt text, a video carries its caption and a captions track, the image is lazy, the report
 * control opens for a signed-in reader, and a failed item keeps its description with a retry.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { catalogues } from '../../../../../messages';
import { MediaGallery } from './media-gallery';
import type { MediaView } from '../_lib/view';

const COPY = catalogues['en-NG'].submissionDetail;

const IMAGE: MediaView = {
  id: 'att_01J9ZP1Q3R5S7T9V1W3X5Y7ZA',
  kind: 'image',
  contentType: 'image/jpeg',
  width: 2048,
  height: 1536,
  durationSeconds: null,
  position: 1,
  description: 'A dry standpipe beside the market stalls.',
  thumbnailPath: '/api/attachments/att_01J9ZP1Q3R5S7T9V1W3X5Y7ZA?variant=thumbnail',
  mediaPath: '/api/attachments/att_01J9ZP1Q3R5S7T9V1W3X5Y7ZA?variant=media',
  posterPath: null,
};

const VIDEO: MediaView = {
  id: 'att_01J9ZP2R4S6T8V1W3X5Y7Z9AB',
  kind: 'video',
  contentType: 'video/mp4',
  width: 1280,
  height: 720,
  durationSeconds: 18,
  position: 6,
  description: 'The queue at the standpipe, with the vendor speaking.',
  thumbnailPath: '/api/attachments/att_01J9ZP2R4S6T8V1W3X5Y7Z9AB?variant=thumbnail',
  mediaPath: '/api/attachments/att_01J9ZP2R4S6T8V1W3X5Y7Z9AB?variant=media',
  posterPath: '/api/attachments/att_01J9ZP2R4S6T8V1W3X5Y7Z9AB?variant=poster',
};

/** Renders the gallery for one record. */
function renderGallery(items: readonly MediaView[], signedIn = true): ReturnType<typeof render> {
  return render(
    <MediaGallery
      copy={COPY}
      items={items}
      reference="ODP-004821"
      submissionId="sub_01J9Z7D8F1H3J5L7N9P1Q3R5ST"
      signedIn={signedIn}
      reportAction={vi.fn()}
      reportKeys={{ [items[0]?.id ?? '']: '3f9c2b1a-4d5e-4f6a-8b7c-9d0e1f2a3b4c' }}
    />,
  );
}

describe('the media gallery (screens/07-submission-detail.md)', () => {
  it('shows an image with the author’s description as its alt text, loaded lazily', () => {
    renderGallery([IMAGE]);

    const image = screen.getByAltText(IMAGE.description);
    expect(image).toHaveAttribute('loading', 'lazy');
    expect(image).toHaveAttribute('width', '2048');
    expect(screen.getByText(COPY.media.indicatorImages)).toBeInTheDocument();
    expect(screen.getAllByText(IMAGE.description).length).toBeGreaterThan(0);
  });

  it('plays a video in place with its caption and a captions track', () => {
    renderGallery([VIDEO]);

    const video = screen.getByLabelText(VIDEO.description);
    expect(video).toHaveAttribute('controls');
    expect(video).toHaveAttribute('preload', 'none');
    expect(video.querySelector('track[kind="captions"]')).not.toBeNull();
    expect(screen.getByText(COPY.media.indicatorVideo)).toBeInTheDocument();
  });

  it('states both kinds when the record carries a photo and a video', () => {
    renderGallery([IMAGE, VIDEO]);
    expect(screen.getAllByText(COPY.media.indicatorBoth).length).toBe(2);
  });

  it('offers the report control to a signed-in reader and not to a visitor', () => {
    const signedIn = renderGallery([IMAGE]);
    expect(screen.getByText(COPY.media.reportControl)).toBeInTheDocument();
    signedIn.unmount();

    renderGallery([IMAGE], false);
    expect(screen.queryByText(COPY.media.reportControl)).toBeNull();
  });

  it('keeps the description, says the item failed and offers a retry', () => {
    renderGallery([IMAGE]);

    fireEvent.error(screen.getByAltText(IMAGE.description));

    expect(screen.getByText(COPY.media.failedHeading)).toBeInTheDocument();
    expect(screen.getAllByText(IMAGE.description).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: COPY.media.retry })).toBeInTheDocument();
  });

  it('renders nothing when the parent withholds or takes down its media', () => {
    const { container } = renderGallery([]);
    expect(container).toBeEmptyDOMElement();
  });
});
