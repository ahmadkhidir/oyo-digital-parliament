/**
 * The discourse invariants (`C-019`, `C-020`, `FEAT-006`).
 */
import { describe, expect, it } from 'vitest';
import {
  COMMENT_BODY_MAX_LENGTH,
  COMMENT_PAGE_DEFAULT_LIMIT,
  commentInitialStatus,
  isCommentWithdrawable,
  readCommentBody,
  readCommentPageLimit,
  readRoutingFlag,
  routingFlagReasonToken,
  submissionCommentRefusal,
} from './policies.ts';
import { fakeCommentSubmission } from './fakes.ts';

describe('readCommentBody', () => {
  it('requires words, and refuses a body longer than the schema allows', () => {
    expect(readCommentBody(undefined)).toMatchObject({ ok: false, reason: 'REQUIRED' });
    expect(readCommentBody('   ')).toMatchObject({ ok: false, reason: 'REQUIRED' });
    expect(readCommentBody('a'.repeat(COMMENT_BODY_MAX_LENGTH + 1))).toMatchObject({
      ok: false,
      reason: 'TOO_LONG',
    });
  });

  it('accepts one character and the maximum, because schema.md sets both bounds', () => {
    expect(readCommentBody('a')).toEqual({ ok: true, value: 'a' });
    expect(readCommentBody('a'.repeat(COMMENT_BODY_MAX_LENGTH))).toMatchObject({ ok: true });
  });
});

describe('commentInitialStatus', () => {
  it('publishes an ordinary comment, including one merely labelled spam', () => {
    expect(commentInitialStatus({ declaredNamedEntity: false, routingFlag: undefined })).toBe(
      'published',
    );
    expect(
      commentInitialStatus({ declaredNamedEntity: false, routingFlag: 'abuse_or_threat' }),
    ).toBe('published');
  });

  it('holds a comment the author declares names a person or company', () => {
    expect(commentInitialStatus({ declaredNamedEntity: true, routingFlag: undefined })).toBe(
      'held_for_legal',
    );
  });

  it('holds a comment classified named_allegation (C-019 initial status)', () => {
    expect(
      commentInitialStatus({ declaredNamedEntity: false, routingFlag: 'named_allegation' }),
    ).toBe('held_for_legal');
  });
});

describe('submissionCommentRefusal', () => {
  it('refuses a locked thread before it refuses a withdrawn submission', () => {
    expect(
      submissionCommentRefusal(
        fakeCommentSubmission({
          id: 'sub_0001',
          reference: 'ODP-004821',
          status: 'withdrawn',
          discussionLocked: true,
        }),
      ),
    ).toBe('THREAD_LOCKED');
  });

  it('refuses a withdrawn submission and allows a held one to keep its record page', () => {
    expect(
      submissionCommentRefusal(
        fakeCommentSubmission({
          id: 'sub_0001',
          reference: 'ODP-004821',
          status: 'withdrawn',
        }),
      ),
    ).toBe('SUBMISSION_WITHDRAWN');
    expect(
      submissionCommentRefusal(
        fakeCommentSubmission({ id: 'sub_0001', reference: 'ODP-004821', status: 'withheld' }),
      ),
    ).toBeNull();
  });
});

describe('isCommentWithdrawable', () => {
  it('allows a published, restored or held comment and refuses a removed or withdrawn one', () => {
    expect(isCommentWithdrawable('published')).toBe(true);
    expect(isCommentWithdrawable('restored')).toBe(true);
    expect(isCommentWithdrawable('held_for_legal')).toBe(true);
    expect(isCommentWithdrawable('removed')).toBe(false);
    expect(isCommentWithdrawable('withdrawn')).toBe(false);
  });
});

describe('readRoutingFlag and page limits', () => {
  it('accepts the four advisory labels and nothing else', () => {
    expect(readRoutingFlag('named_allegation')).toEqual({ ok: true, value: 'named_allegation' });
    expect(readRoutingFlag(undefined)).toEqual({ ok: true, value: undefined });
    expect(readRoutingFlag('critical')).toMatchObject({ ok: false, reason: 'ENUM_MISMATCH' });
  });

  it('defaults the page to twenty and refuses a size outside 1 to 50', () => {
    expect(readCommentPageLimit(undefined)).toEqual({
      ok: true,
      value: COMMENT_PAGE_DEFAULT_LIMIT,
    });
    expect(readCommentPageLimit(0)).toMatchObject({ ok: false, reason: 'OUT_OF_BAND' });
    expect(readCommentPageLimit(51)).toMatchObject({ ok: false, reason: 'OUT_OF_BAND' });
  });
});

describe('routingFlagReasonToken', () => {
  it('turns a label into the stable audit reason the log carries', () => {
    expect(routingFlagReasonToken('abuse_or_threat')).toBe('ROUTING_FLAG_ABUSE_OR_THREAT');
  });
});
