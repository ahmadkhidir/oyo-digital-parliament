/**
 * Screen 18 decision action (`screens/18-legal-review.md`, `C-054`).
 *
 * `reasonCategory` is required on every decision; `deleteMediaUnderLegalDuty` is passed through;
 * refusals preserve submitted values; `MEDIA_DELETION_NOT_PERMITTED` / `COMMENT_HAS_NO_MEDIA` /
 * `MEDIA_DELETION_FAILED` / `MEDIA_INVALIDATION_FAILED` are surfaced. 
*/
import { beforeEach, describe, expect, it, vi } from 'vitest';

const holder = vi.hoisted(() => ({
  decide: vi.fn(),
  access: {
    kind: 'ready' as const,
    staff: { id: 'stf_LEG1', role: 'legal_reviewer', fullName: 'A. Adeyemi' },
  },
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: (url: string): never => {
    throw new Error(`REDIRECT ${url}`);
  },
}));
vi.mock('../../../../lib/i18n/locale', () => ({ resolveLocale: async () => 'en-NG' }));
vi.mock('../../../../lib/logging', () => ({ newCorrelationId: () => 'req_TEST' }));
vi.mock('../../../../lib/staff-session/session', () => ({ readStaffAccess: async () => holder.access }));
vi.mock('./_lib/runtime', () => ({
  getLegalRuntime: async () => ({}),
  legalPortsFor: () => ({}),
}));
vi.mock('@odp/domain', async (importOriginal) => {
  const original = await importOriginal<typeof import('@odp/domain')>();
  return { ...original, decideLegalReview: holder.decide };
});

import { decideLegalReviewAction } from './actions';

/** A minimal valid form. */
function form(overrides: Record<string, string> = {}): FormData {
  const data = new FormData();
  data.set('legalReviewId', 'lrv_01J9Z7J7K9L1M3N5P7Q9R1S3TU');
  data.set('status', 'takedown');
  data.set('reasonCategory', 'illegal_content');
  data.set('outcomeReason', 'The law requires this content removed.');
  data.set('publicNote', 'Taken down: content the law requires removed.');
  data.set('idempotencyKey', 'key-1');
  for (const [name, value] of Object.entries(overrides)) data.set(name, value);
  return data;
}

beforeEach(() => {
  holder.decide.mockReset();
  holder.decide.mockResolvedValue({
    ok: true,
    legalReview: { id: 'lrv_01J9Z7J7K9L1M3N5P7Q9R1S3TU', status: 'takedown' },
    comment: null,
    submission: {},
    media: { visibility: 'private', attachmentCount: 0, deletedCount: 0 },
  });
});

describe('decideLegalReviewAction (C-054)', () => {
  it('requires a reason category on every decision', async () => {
    const data = form();
    data.delete('reasonCategory');
    const state = await decideLegalReviewAction(
      { status: 'idle', values: {} as never },
      data,
    );
    expect(state.status).toBe('validation');
    expect(state.fields?.reasonCategory).toBe('REQUIRED');
    expect(holder.decide).not.toHaveBeenCalled();
  });

  it('refuses an unknown reason category', async () => {
    const state = await decideLegalReviewAction(
      { status: 'idle', values: {} as never },
      form({ reasonCategory: 'not_a_category' }),
    );
    expect(state.fields?.reasonCategory).toBe('ENUM_MISMATCH');
    expect(holder.decide).not.toHaveBeenCalled();
  });

  it('passes reasonCategory and deleteMediaUnderLegalDuty to the domain', async () => {
    const data = form();
    data.set('deleteMediaUnderLegalDuty', 'on');
    await expect(
      decideLegalReviewAction({ status: 'idle', values: {} as never }, data),
    ).rejects.toThrow(/REDIRECT/);
    expect(holder.decide).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        reasonCategory: 'illegal_content',
        deleteMediaUnderLegalDuty: true,
        status: 'takedown',
      }),
    );
  });

  it('defaults deleteMediaUnderLegalDuty to false when the checkbox is absent', async () => {
    await expect(
      decideLegalReviewAction({ status: 'idle', values: {} as never }, form({ status: 'withheld' })),
    ).rejects.toThrow(/REDIRECT/);
    expect(holder.decide).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ deleteMediaUnderLegalDuty: false }),
    );
  });

  it('preserves submitted values on a refusal and surfaces media-deletion failure', async () => {
    holder.decide.mockResolvedValue({
      ok: false,
      code: 'SERVICE_DEGRADED',
      cause: 'MEDIA_DELETION_FAILED',
      message: 'no',
      fields: {},
    });
    const data = form({ outcomeReason: 'Reason text kept.' });
    const state = await decideLegalReviewAction({ status: 'idle', values: {} as never }, data);
    expect(state.status).toBe('error');
    expect(state.cause).toBe('MEDIA_DELETION_FAILED');
    expect(state.values.outcomeReason).toBe('Reason text kept.');
    expect(state.values.reasonCategory).toBe('illegal_content');
  });

  it('surfaces POLICY_VIOLATION MEDIA_DELETION_NOT_PERMITTED', async () => {
    holder.decide.mockResolvedValue({
      ok: false,
      code: 'POLICY_VIOLATION',
      cause: 'MEDIA_DELETION_NOT_PERMITTED',
      message: 'no',
      fields: {},
    });
    const state = await decideLegalReviewAction({ status: 'idle', values: {} as never }, form());
    expect(state.cause).toBe('MEDIA_DELETION_NOT_PERMITTED');
  });
});
