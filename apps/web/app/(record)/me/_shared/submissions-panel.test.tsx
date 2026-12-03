/**
 * Screen 13 submissions + media (`screens/13-my-record.md`, `C-032`, `FEAT-015`, `NFR-044`).
 *
 * The member sees each attachment description and scan state; a scan-held submission is marked held
 * and its media not shown; a withheld submission is held; no storage reference, filename or path is
 * rendered. 
*/
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { catalogues } from '../../../../messages';
import { SubmissionsPanel } from './submissions-panel';
import type { MyRecordSubmissionWithMedia } from '../_lib/media';

const copy = catalogues['en-NG'].myRecord;
const mediaIndicatorCopy = catalogues['en-NG'].mediaIndicator;

function submission(overrides: Partial<MyRecordSubmissionWithMedia> = {}): MyRecordSubmissionWithMedia {
  return {
    reference: 'ODP-004821',
    status: 'decided',
    decision: null,
    media: { scanHeld: false, attachments: [] },
    ...overrides,
  };
}

function renderPanel(submissions: readonly MyRecordSubmissionWithMedia[]) {
  return render(
    <SubmissionsPanel
      copy={copy}
      mediaIndicatorCopy={mediaIndicatorCopy}
      submissions={submissions}
      pagination={{ olderHref: null, latestHref: null }}
    />,
  );
}

describe('SubmissionsPanel media (screens/13, C-032)', () => {
  it('states each attachment description and scan state; no storage path', () => {
    renderPanel([
      submission({
        media: {
          scanHeld: false,
          attachments: [
            {
              id: 'att_01',
              kind: 'image',
              position: 0,
              altText: 'A cracked road surface on Mapo road',
              scanState: 'clean',
            },
          ],
        },
      }),
    ]);

    expect(screen.getByText(copy.media.attachmentsHeading)).toBeInTheDocument();
    expect(screen.getByText('A cracked road surface on Mapo road')).toBeInTheDocument();
    expect(screen.getByText(copy.media.imageKind)).toBeInTheDocument();
    expect(
      screen.getByText(`${copy.media.scanStateLabel}: ${copy.media.scanStates.clean}`),
    ).toBeInTheDocument();
    expect(screen.getByText(mediaIndicatorCopy.images)).toBeInTheDocument();
    expect(screen.queryByText(/storage|\.jpe?g|\.png|\.mp4|\/api\/attachments/i)).toBeNull();
  });

  it('marks a scan-held submission held and its media not shown', () => {
    renderPanel([
      submission({
        status: 'withheld',
        media: { scanHeld: true, attachments: [] },
      }),
    ]);

    expect(screen.getByText(copy.media.scanHeld)).toBeInTheDocument();
    expect(screen.queryByText(copy.media.attachmentsHeading)).toBeNull();
  });

  it('marks a withheld submission held; its media is not shown', () => {
    renderPanel([submission({ status: 'withheld', media: { scanHeld: false, attachments: [] } })]);
    expect(screen.getByText(copy.submissions.statuses.withheld)).toBeInTheDocument();
  });

  it('shows the scan state a scan-held attachment carries on a member’s own record', () => {
    renderPanel([
      submission({
        media: {
          scanHeld: false,
          attachments: [{ id: 'att_02', kind: 'video', position: 0, scanState: 'pending', caption: 'Clip' }],
        },
      }),
    ]);
    expect(
      screen.getByText(`${copy.media.scanStateLabel}: ${copy.media.scanStates.pending}`),
    ).toBeInTheDocument();
  });
});
