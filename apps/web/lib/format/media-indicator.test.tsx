/**
 * The media indicator (`screens/08`, `screens/09`, `screens/13`, `screens/18`; `C-023`, `C-024`,
 * `C-025`, `C-032`, `C-054`, `FEAT-015`, `NFR-044`).
 *
 * Kinds `image`/`video`, never a filename, byte count, storage reference or personal data; a withheld
 * or taken-down submission carries no indicator; status carries its word. 
*/
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import {
  MediaIndicatorBadge,
  NO_MEDIA_INDICATOR,
  mediaIndicatorForSubmission,
  mediaIndicatorFromAttachments,
  mediaIndicatorWord,
  type IndicatorAttachment,
} from './media-indicator';

const COPY = { images: 'Photos', video: 'Video', both: 'Photos and video' };

function attachment(overrides: Partial<IndicatorAttachment> = {}): IndicatorAttachment {
  return { kind: 'image', processingState: 'processed', scanState: 'clean', ...overrides };
}

describe('mediaIndicatorFromAttachments', () => {
  it('is empty when nothing carries processed, scan-clean media', () => {
    expect(mediaIndicatorFromAttachments([])).toEqual(NO_MEDIA_INDICATOR);
    expect(mediaIndicatorFromAttachments([attachment({ scanState: 'held' })])).toEqual(
      NO_MEDIA_INDICATOR,
    );
    expect(mediaIndicatorFromAttachments([attachment({ scanState: 'pending' })])).toEqual(
      NO_MEDIA_INDICATOR,
    );
    expect(mediaIndicatorFromAttachments([attachment({ processingState: 'failed' })])).toEqual(
      NO_MEDIA_INDICATOR,
    );
    expect(mediaIndicatorFromAttachments([attachment({ deletedAt: '2026-11-19T11:00:00Z' })])).toEqual(
      NO_MEDIA_INDICATOR,
    );
  });

  it('reports kinds image, video or both, never a path or a count', () => {
    expect(mediaIndicatorFromAttachments([attachment()])).toEqual({ present: true, kinds: ['image'] });
    expect(mediaIndicatorFromAttachments([attachment({ kind: 'video' })])).toEqual({
      present: true,
      kinds: ['video'],
    });
    const both = mediaIndicatorFromAttachments([attachment(), attachment({ kind: 'video' })]);
    expect(both).toEqual({ present: true, kinds: ['image', 'video'] });
    expect(JSON.stringify(both)).not.toMatch(/\.(jpe?g|png|webp|mp4)/i);
    expect(Object.keys(both)).toEqual(['present', 'kinds']);
  });
});

describe('mediaIndicatorForSubmission', () => {
  it('carries no indicator for a withheld, taken-down or out-of-area submission', () => {
    const carried = [attachment()];
    expect(mediaIndicatorForSubmission('decided', carried).present).toBe(true);
    expect(mediaIndicatorForSubmission('awaiting_decision', carried).present).toBe(true);
    expect(mediaIndicatorForSubmission('withdrawn', carried).present).toBe(true);
    expect(mediaIndicatorForSubmission('withheld', carried)).toEqual(NO_MEDIA_INDICATOR);
    expect(mediaIndicatorForSubmission('out_of_area', carried)).toEqual(NO_MEDIA_INDICATOR);
  });
});

describe('mediaIndicatorWord', () => {
  it('uses the catalogue word first; no word when it carries nothing', () => {
    expect(mediaIndicatorWord(COPY, NO_MEDIA_INDICATOR)).toBeNull();
    expect(mediaIndicatorWord(COPY, { present: true, kinds: ['image'] })).toBe('Photos');
    expect(mediaIndicatorWord(COPY, { present: true, kinds: ['video'] })).toBe('Video');
    expect(mediaIndicatorWord(COPY, { present: true, kinds: ['image', 'video'] })).toBe(
      'Photos and video',
    );
  });
});

describe('MediaIndicatorBadge', () => {
  it('renders the word and nothing when it carries no kinds', () => {
    const { container } = render(
      <MediaIndicatorBadge copy={COPY} indicator={{ present: true, kinds: ['image'] }} />,
    );
    expect(screen.getByText('Photos')).toBeInTheDocument();
    expect(container.querySelector('a, img, video')).toBeNull();
  });

  it('renders nothing for no media', () => {
    const { container } = render(<MediaIndicatorBadge copy={COPY} indicator={NO_MEDIA_INDICATOR} />);
    expect(container).toBeEmptyDOMElement();
  });
});
