/**
 * My Record `C-032` `media` (`screens/13-my-record.md`, `FEAT-015`).
 *
 * Kinds from the member's own attachments; `scanHeld` marks a scan hold; no path or storage
 * reference; a held submission's media is never shown. 
*/
import { describe, expect, it } from 'vitest';
import { submissionMediaIndicator } from './media';

describe('submissionMediaIndicator', () => {
  it('is empty when the submission carries no shown attachments', () => {
    expect(submissionMediaIndicator({ scanHeld: false, attachments: [] })).toEqual({
      present: false,
      kinds: [],
    });
    expect(submissionMediaIndicator({ scanHeld: true, attachments: [] })).toEqual({
      present: false,
      kinds: [],
    });
  });

  it('reports kinds image, video or both from the member’s own attachments', () => {
    expect(
      submissionMediaIndicator({
        scanHeld: false,
        attachments: [{ id: 'att_1', kind: 'image', position: 0, scanState: 'clean' }],
      }),
    ).toEqual({ present: true, kinds: ['image'] });
    expect(
      submissionMediaIndicator({
        scanHeld: false,
        attachments: [
          { id: 'att_1', kind: 'image', position: 0, scanState: 'clean' },
          { id: 'att_2', kind: 'video', position: 1, scanState: 'clean' },
        ],
      }),
    ).toEqual({ present: true, kinds: ['image', 'video'] });
  });
});
