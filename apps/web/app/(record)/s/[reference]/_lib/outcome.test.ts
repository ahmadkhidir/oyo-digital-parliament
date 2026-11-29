/**
 * The Submission Detail's refusal tokens and notices (`C-001`, `C-015`, `C-017`, `C-018`).
 *
 * Each case asserts the sentence a reader sees and the token the addresses carry, so the write
 * mapping and the wording cannot drift apart.
 */
import { describe, expect, it } from 'vitest';
import type { BackingFailure, SubmissionFailure } from '@odp/domain';
import { catalogues } from '../../../../../messages';
import {
  backErrorToken,
  noticeForOutcome,
  outcomeStatus,
  unbackErrorToken,
  withdrawErrorToken,
} from './outcome';

const MESSAGES = catalogues['en-NG'];
const COPY = MESSAGES.submissionDetail;

function backingFailure(overrides: Partial<BackingFailure>): BackingFailure {
  return {
    ok: false,
    code: 'POLICY_VIOLATION',
    cause: 'UNKNOWN',
    message: 'Refused.',
    fields: {},
    ...overrides,
  };
}

describe('the C-017 refusal mapping (FEAT-005)', () => {
  it('words the author’s own submission as authorship, not as a failure', () => {
    expect(backErrorToken(backingFailure({ cause: 'AUTHOR_CANNOT_BACK_OWN_SUBMISSION' }))).toBe(
      'back_author',
    );
  });

  it('maps the duplicate, ward, withdrawn and limited refusals', () => {
    expect(backErrorToken(backingFailure({ code: 'CONFLICT_DUPLICATE_BACKING' }))).toBe(
      'back_duplicate',
    );
    expect(backErrorToken(backingFailure({ cause: 'WARD_UNRESOLVED' }))).toBe('back_ward');
    expect(backErrorToken(backingFailure({ cause: 'SUBMISSION_WITHDRAWN' }))).toBe(
      'back_withdrawn',
    );
    expect(backErrorToken(backingFailure({ code: 'RATE_LIMITED' }))).toBe('back_limited');
  });
});

describe('the C-018 and C-015 refusal mappings', () => {
  it('maps no active backing and an already-withdrawn backing', () => {
    expect(unbackErrorToken(backingFailure({ code: 'NOT_FOUND' }))).toBe('unback_missing');
    expect(unbackErrorToken(backingFailure({ code: 'CONFLICT_ALREADY_DECIDED' }))).toBe(
      'unback_already',
    );
  });

  it('maps the legal hold, the wrong author and an already-withdrawn submission', () => {
    const failure = (code: SubmissionFailure['code']): SubmissionFailure => ({
      ok: false,
      code,
      cause: 'CAUSE',
      message: 'Refused.',
      fields: {},
    });
    expect(withdrawErrorToken(failure('LEGAL_HOLD'))).toBe('withdraw_hold');
    expect(withdrawErrorToken(failure('FORBIDDEN_ROLE'))).toBe('withdraw_forbidden');
    expect(withdrawErrorToken(failure('CONFLICT_ALREADY_DECIDED'))).toBe('withdraw_already');
    expect(withdrawErrorToken(failure('UNAUTHENTICATED'))).toBe('session');
  });
});

describe('the outcome notices (screens/07-submission-detail.md)', () => {
  const input = { status: null, error: null, waitSeconds: null, reviewDate: null };

  it('confirms each successful write', () => {
    for (const status of ['backed', 'backing_withdrawn', 'submission_withdrawn'] as const) {
      expect(outcomeStatus(status)).toBe(status);
      expect(noticeForOutcome(MESSAGES, 'en-NG', { ...input, status })?.role).toBe('status');
    }
  });

  it('renders the wait a limited backing carried', () => {
    const notice = noticeForOutcome(MESSAGES, 'en-NG', {
      ...input,
      error: 'back_limited',
      waitSeconds: 90,
    });
    expect(notice?.message).toContain('2 minutes');
  });

  it('renders the legal review date a refused withdrawal returned', () => {
    const notice = noticeForOutcome(MESSAGES, 'en-NG', {
      ...input,
      error: 'withdraw_hold',
      reviewDate: '1 Dec 2026',
    });
    expect(notice?.message).toContain('1 Dec 2026');
    expect(notice?.message).toContain(COPY.errors.withdrawHold.split('{date}')[0]?.trim() ?? '');
  });

  it('drops an unknown error rather than rendering a raw token', () => {
    expect(noticeForOutcome(MESSAGES, 'en-NG', { ...input, error: 'something_else' })).toBeNull();
  });
});
