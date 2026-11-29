/**
 * The backing policies (`FEAT-005`, `C-085`): one active backing per member, the ward snapshot, the
 * author's exclusion and the concentration thresholds that hold a count without a schema change.
 */
import { describe, expect, it } from 'vitest';
import {
  BACKING_ANOMALY_DAILY_LIMIT,
  anomalyWindow,
  evaluateBackingAnomaly,
  hasResolvedWard,
  isBackableSubmission,
  isOwnSubmission,
  readVoidReasonCode,
  windowStart,
} from './policies.ts';
import { fakeBackingMember, fakeBackingSubmission } from './fakes.ts';
import type { BackingDayActivity } from './entities.ts';

const quiet: BackingDayActivity = {
  windowBackings: 10,
  newAccountBackings: 10,
  wardBackings: [{ wardId: 'wrd_AGBOWO', count: 10 }],
};

describe('backing policies', () => {
  it('publishes a count until the day carries more than fifty backings from new accounts', () => {
    expect(
      evaluateBackingAnomaly({ ...quiet, newAccountBackings: BACKING_ANOMALY_DAILY_LIMIT }),
    ).toEqual({ flagged: false, reasons: [], countState: 'published' });
    expect(
      evaluateBackingAnomaly({ ...quiet, newAccountBackings: BACKING_ANOMALY_DAILY_LIMIT + 1 }),
    ).toEqual({
      flagged: true,
      reasons: ['NEW_ACCOUNT_VOLUME'],
      countState: 'under_review',
    });
  });

  it('holds a count when one ward supplies more than the day threshold', () => {
    const verdict = evaluateBackingAnomaly({
      ...quiet,
      wardBackings: [
        { wardId: 'wrd_AGBOWO', count: BACKING_ANOMALY_DAILY_LIMIT + 1 },
        { wardId: 'wrd_BASHORUN', count: 2 },
      ],
    });
    expect(verdict.reasons).toEqual(['WARD_CONCENTRATION']);
    expect(verdict.countState).toBe('under_review');
  });

  it('names both rules when both fire, and still only holds the count', () => {
    const verdict = evaluateBackingAnomaly({
      windowBackings: 120,
      newAccountBackings: 90,
      wardBackings: [{ wardId: 'wrd_AGBOWO', count: 80 }],
    });
    expect(verdict.reasons).toEqual(['NEW_ACCOUNT_VOLUME', 'WARD_CONCENTRATION']);
    expect(verdict.flagged).toBe(true);
    expect(verdict.countState).toBe('under_review');
  });

  it('reads the anomaly window as the trailing day and the seven-day account age', () => {
    const window = anomalyWindow('2026-11-18T09:00:00Z');
    expect(window).toEqual({
      from: '2026-11-17T09:00:00Z',
      to: '2026-11-18T09:00:00Z',
      newAccountSince: '2026-11-11T09:00:00Z',
    });
    expect(windowStart('2026-11-18T09:00:00Z', 1)).toBe('2026-11-18T08:00:00Z');
  });

  it('needs a resolved ward and a submission that is still on the record', () => {
    expect(hasResolvedWard(fakeBackingMember({ id: 'mbr_1' }))).toBe(true);
    expect(hasResolvedWard(fakeBackingMember({ id: 'mbr_1', wardStatus: 'unresolved' }))).toBe(
      false,
    );
    expect(
      isBackableSubmission(fakeBackingSubmission({ id: 'sub_1', reference: 'ODP-000001' })),
    ).toBe(true);
    expect(
      isBackableSubmission(
        fakeBackingSubmission({ id: 'sub_1', reference: 'ODP-000001', status: 'withdrawn' }),
      ),
    ).toBe(false);
  });

  it('never lets an author back their own submission', () => {
    const submission = fakeBackingSubmission({
      id: 'sub_1',
      reference: 'ODP-000001',
      authorId: 'mbr_AUTHOR',
    });
    expect(isOwnSubmission(submission, 'mbr_AUTHOR')).toBe(true);
    expect(isOwnSubmission(submission, 'mbr_OTHER')).toBe(false);
  });

  it('accepts only a stable upper-snake void reason', () => {
    expect(readVoidReasonCode('CONCENTRATED_NEW_ACCOUNTS')).toEqual({
      ok: true,
      value: 'CONCENTRATED_NEW_ACCOUNTS',
    });
    expect(readVoidReasonCode('because it looked odd')).toEqual({
      ok: false,
      field: 'reasonCode',
      reason: 'PATTERN_MISMATCH',
    });
    expect(readVoidReasonCode(undefined)).toEqual({
      ok: false,
      field: 'reasonCode',
      reason: 'REQUIRED',
    });
  });
});
