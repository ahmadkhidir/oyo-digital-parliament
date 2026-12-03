/**
 * Screen 18 held-media panel (`screens/18-legal-review.md`, `C-053`, `C-054`, `FEAT-015`, `NFR-043`).
 *
 * Submission media with author descriptions; scan state; safety-hold notice; reported items named;
 * legal-duty deletion recorded; no storage reference, filename, checksum, byte count or member data. 
*/
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { catalogues } from '../../../../../messages';
import { HeldMediaPanel } from './held-media-panel';
import type { LegalMediaView } from '../_lib/media';

const copy = catalogues['en-NG'].staff.legal;

const view: LegalMediaView = {
  scanHeld: true,
  reportedAttachmentIds: ['att_01'],
  items: [
    {
      id: 'att_01',
      kind: 'image',
      description: 'A ballot box left open',
      scanState: 'held',
      reported: true,
      mediaDeleted: false,
      mediaPath: '/api/attachments/att_01?variant=media',
      posterPath: null,
    },
    {
      id: 'att_02',
      kind: 'video',
      description: null,
      scanState: 'clean',
      reported: false,
      mediaDeleted: true,
      mediaPath: null,
      posterPath: null,
    },
  ],
};

describe('HeldMediaPanel (screens/18, C-054)', () => {
  it('shows media with descriptions, scan state, safety hold and reported items; no path or member data', () => {
    render(<HeldMediaPanel copy={copy} media={view} />);

    expect(screen.getByText(copy.media.panelHeading)).toBeInTheDocument();
    expect(screen.getByText(copy.media.scanHeldNotice)).toBeInTheDocument();
    expect(screen.getByText('A ballot box left open')).toBeInTheDocument();
    expect(screen.getByText(copy.media.reportedItem)).toBeInTheDocument();
    expect(screen.getByText(copy.media.mediaDeleted)).toBeInTheDocument();
    expect(screen.getByText(copy.media.undescribed)).toBeInTheDocument();
    expect(screen.getByText(`${copy.media.scanStateLabel}: ${copy.media.scanStates.held}`)).toBeInTheDocument();
    // No member name/number; no storage reference; no filename; no byte count.
    expect(screen.queryByText(/mbr_|\.jpe?g|\.png|\.mp4|storageReference|checksum/i)).toBeNull();
  });

  it('states when a submission carries no media', () => {
    render(
      <HeldMediaPanel copy={copy} media={{ items: [], scanHeld: false, reportedAttachmentIds: [] }} />,
    );
    expect(screen.getByText(copy.media.none)).toBeInTheDocument();
  });
});
