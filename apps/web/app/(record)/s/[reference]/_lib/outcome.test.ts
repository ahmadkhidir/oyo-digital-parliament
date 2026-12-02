/**
 * The Submission Detail's refusal tokens and notices (`C-001`, `C-015`, `C-017`, `C-018`).
 *
 * Each case asserts the sentence a reader sees and the token the addresses carry, so the write
 * mapping and the wording cannot drift apart.
 */
import { describe, expect, it } from 'vitest';
import type {
  BackingFailure,
  DiscourseFailure,
  LegalFailure,
  ModerationFailure,
  SubmissionFailure,
} from '@odp/domain';
import { catalogues } from '../../../../../messages';
import {
  appealErrorToken,
  backErrorToken,
  commentErrorToken,
  commentWithdrawErrorToken,
  fieldReasonMessage,
  noticeForOutcome,
  outcomeStatus,
  reportErrorToken,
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

  it('confirms a posted, held, queued and withdrawn comment', () => {
    for (const status of [
      'comment_posted',
      'comment_held',
      'comment_queued',
      'comment_withdrawn',
      'report_sent',
      'appeal_sent',
    ] as const) {
      expect(outcomeStatus(status)).toBe(status);
      expect(noticeForOutcome(MESSAGES, 'en-NG', { ...input, status })?.role).toBe('status');
    }
    expect(
      noticeForOutcome(MESSAGES, 'en-NG', { ...input, status: 'comment_held' })?.tone,
    ).toBe('warning');
  });
});

/** A discourse refusal in the `C-001` shape. */
function discourseFailure(overrides: Partial<DiscourseFailure>): DiscourseFailure {
  return {
    ok: false,
    code: 'VALIDATION_FAILED',
    cause: 'COMMENT_PUBLICATION_INVALID',
    message: 'Refused.',
    fields: {},
    ...overrides,
  };
}

/** A legal refusal in the `C-001` shape. */
function legalFailure(overrides: Partial<LegalFailure>): LegalFailure {
  return {
    ok: false,
    code: 'VALIDATION_FAILED',
    cause: 'CONTENT_REPORT_INVALID',
    message: 'Refused.',
    fields: {},
    ...overrides,
  };
}

/** A moderation refusal in the `C-001` shape. */
function moderationFailure(overrides: Partial<ModerationFailure>): ModerationFailure {
  return {
    ok: false,
    code: 'VALIDATION_FAILED',
    cause: 'APPEAL_INVALID',
    message: 'Refused.',
    fields: {},
    ...overrides,
  };
}

describe('the discussion refusal mappings (C-019, C-020, C-021, C-022)', () => {
  it('maps every comment publication refusal', () => {
    expect(commentErrorToken(discourseFailure({}))).toBe('comment_invalid');
    expect(commentErrorToken(discourseFailure({ code: 'RATE_LIMITED' }))).toBe('comment_limited');
    expect(
      commentErrorToken(
        discourseFailure({ code: 'POLICY_VIOLATION', cause: 'THREAD_LOCKED' }),
      ),
    ).toBe('comment_locked');
    expect(
      commentErrorToken(
        discourseFailure({ code: 'POLICY_VIOLATION', cause: 'SUBMISSION_WITHDRAWN' }),
      ),
    ).toBe('comment_submission_withdrawn');
    expect(commentErrorToken(discourseFailure({ code: 'UNAUTHENTICATED' }))).toBe('session');
  });

  it('maps every comment withdrawal refusal', () => {
    expect(
      commentWithdrawErrorToken(discourseFailure({ code: 'LEGAL_HOLD' })),
    ).toBe('comment_withdraw_hold');
    expect(
      commentWithdrawErrorToken(discourseFailure({ code: 'FORBIDDEN_ROLE' })),
    ).toBe('comment_withdraw_forbidden');
    expect(
      commentWithdrawErrorToken(
        discourseFailure({ code: 'CONFLICT_ALREADY_DECIDED', cause: 'COMMENT_REMOVED' }),
      ),
    ).toBe('comment_withdraw_removed');
    expect(
      commentWithdrawErrorToken(
        discourseFailure({ code: 'CONFLICT_ALREADY_DECIDED', cause: 'COMMENT_ALREADY_WITHDRAWN' }),
      ),
    ).toBe('comment_withdraw_already');
  });

  it('maps every content report refusal', () => {
    expect(reportErrorToken(legalFailure({}))).toBe('report_invalid');
    expect(reportErrorToken(legalFailure({ code: 'LEGAL_HOLD' }))).toBe('report_hold');
    expect(reportErrorToken(legalFailure({ code: 'RATE_LIMITED' }))).toBe('report_limited');
    expect(reportErrorToken(legalFailure({ code: 'SERVICE_DEGRADED' }))).toBe('report_failed');
  });

  it('maps every appeal refusal', () => {
    expect(appealErrorToken(moderationFailure({}))).toBe('appeal_invalid');
    expect(appealErrorToken(moderationFailure({ code: 'FORBIDDEN_ROLE' }))).toBe(
      'appeal_forbidden',
    );
    expect(
      appealErrorToken(moderationFailure({ code: 'POLICY_VIOLATION', cause: 'COMMENT_NOT_REMOVED' })),
    ).toBe('appeal_not_removed');
    expect(
      appealErrorToken(
        moderationFailure({ code: 'CONFLICT_ALREADY_DECIDED', cause: 'APPEAL_ALREADY_OPEN' }),
      ),
    ).toBe('appeal_open');
    expect(
      appealErrorToken(
        moderationFailure({ code: 'CONFLICT_ALREADY_DECIDED', cause: 'APPEAL_ALREADY_DECIDED' }),
      ),
    ).toBe('appeal_decided');
  });

  it('words the returned report, appeal and comment refusals', () => {
    const input = { status: null, error: null, waitSeconds: null, reviewDate: null };
    for (const error of [
      'comment_invalid',
      'comment_locked',
      'comment_submission_withdrawn',
      'comment_failed',
      'comment_withdraw_forbidden',
      'comment_withdraw_removed',
      'comment_withdraw_already',
      'comment_withdraw_failed',
      'report_invalid',
      'report_hold',
      'report_failed',
      'appeal_invalid',
      'appeal_forbidden',
      'appeal_not_removed',
      'appeal_open',
      'appeal_decided',
      'appeal_failed',
    ]) {
      expect(noticeForOutcome(MESSAGES, 'en-NG', { ...input, error })).not.toBeNull();
    }
  });

  it('renders the review date a report refusal returned', () => {
    const notice = noticeForOutcome(MESSAGES, 'en-NG', {
      status: null,
      error: 'report_hold',
      waitSeconds: null,
      reviewDate: '1 Dec 2026',
    });
    expect(notice?.message).toContain('1 Dec 2026');
  });

  it('words a field-level reason rather than showing the token', () => {
    expect(fieldReasonMessage(MESSAGES, 'REQUIRED')).toBe(COPY.errors.fields.required);
    expect(fieldReasonMessage(MESSAGES, 'TOO_LONG')).toBe(COPY.errors.fields.tooLong);
    expect(fieldReasonMessage(MESSAGES, null)).toBeNull();
  });
});
