/**
 * The backing summary read (`C-017` `counts`, `C-072` `countBackings`): distinct active members, their
 * Checked share, the ward spread and the state of the count.
 */
import { describe, expect, it } from 'vitest';
import { countBackings } from './count-backings.ts';
import { createBackingHarness, fakeBacking, fakeBackingSubmission } from '../fakes.ts';
import type { SubmissionCaller } from '../../entities.ts';

const caller: SubmissionCaller = { kind: 'member', memberId: 'mbr_READER' };
const submission = fakeBackingSubmission({
  id: 'sub_0001',
  reference: 'ODP-004821',
  authorId: 'mbr_AUTHOR',
});

describe('countBackings', () => {
  it('counts active backers by ward and their Checked share, ignoring withdrawn rows', async () => {
    const fakes = createBackingHarness({
      submissions: [submission],
      backings: [
        fakeBacking({
          id: 'bkg_1001',
          identityStateAtBacking: 'checked',
          wardIdAtBacking: 'wrd_AGBOWO',
        }),
        fakeBacking({
          id: 'bkg_1002',
          memberId: 'mbr_OTHER',
          identityStateAtBacking: 'registered',
          wardIdAtBacking: 'wrd_AGBOWO',
        }),
        fakeBacking({
          id: 'bkg_1003',
          memberId: 'mbr_THIRD',
          identityStateAtBacking: 'checked',
          wardIdAtBacking: 'wrd_BASHORUN',
        }),
        fakeBacking({ id: 'bkg_1004', memberId: 'mbr_GONE', state: 'withdrawn' }),
      ],
    });

    expect(await countBackings(caller, fakes.ports, { reference: 'ODP-004821' })).toEqual({
      ok: true,
      submissionId: 'sub_0001',
      counts: {
        backingCount: 3,
        checkedBackingCount: 2,
        countState: 'published',
        wardSpread: [
          { wardId: 'wrd_AGBOWO', count: 2 },
          { wardId: 'wrd_BASHORUN', count: 1 },
        ],
      },
    });
  });

  it('reads the count as under review while the day trips the concentration rule', async () => {
    const fakes = createBackingHarness({
      submissions: [submission],
      backings: Array.from({ length: 51 }, (_, index) =>
        fakeBacking({ id: `bkg_${String(1001 + index)}`, memberId: `mbr_${String(index)}` }),
      ),
    });

    expect(await countBackings(caller, fakes.ports, { reference: 'ODP-004821' })).toMatchObject({
      ok: true,
      counts: { backingCount: 51, countState: 'under_review' },
    });
  });

  it('refuses an unknown reference and an invalid one', async () => {
    const fakes = createBackingHarness({ submissions: [submission] });
    expect(await countBackings(caller, fakes.ports, { reference: 'ODP-999999' })).toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
    });
    expect(await countBackings(caller, fakes.ports, { reference: 'ODP-1' })).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
    });
  });
});
