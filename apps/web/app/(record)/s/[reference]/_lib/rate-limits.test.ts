/**
 * The publication, backing, comment and report caps (`C-001`, `C-014`, `C-017`, `C-019`, `C-022`,
 * `NFR-027`).
 *
 * The defaults are the schema's own declarations, and an override reaches the limiter without a code
 * change, which is the point of moving the caps out of this area. Each bucket is read by the name its
 * use case consults, so no allowance is borrowed from a neighbour. The last cases pin the two
 * requirements that do not move: a bucket with no configured cap is refused rather than unlimited,
 * and the subject reaches the cache as a digest only.
 */
import { describe, expect, it } from 'vitest';

import { loadConfig } from '@odp/platform';
import { createFixedClock, createMemoryCache, validEnvironment } from '@odp/platform/testing';

import { createDiscourseRateLimits, createSubmissionRateLimits } from './rate-limits';

/** A runtime built from the schema defaults, with one explicit override when a case needs it. */
function runtime(overrides: Readonly<Record<string, string>> = {}) {
  const clock = createFixedClock('2026-11-18T09:00:00Z');
  const cache = createMemoryCache({ clock });
  return {
    config: loadConfig({ env: { NODE_ENV: 'test', ...validEnvironment(overrides) } }),
    clock,
    cache,
  };
}

const MEMBER = { kind: 'member' as const, value: 'mbr_01J9Z6Q7D2V4B8N0M3X5C1Z9KA' };
const WARD = { kind: 'ward' as const, value: 'ward_01J9Z6Q7D2V4B8N0M3X5C1Z9KA' };

describe('the configured publication caps (C-001, NFR-027)', () => {
  it('declares every daily bucket with the documented defaults', () => {
    const { config } = runtime();

    expect(config.rateLimit.caps).toMatchObject({
      submission_publish: 10,
      submission_publish_ward: 60,
      backing_create: 60,
      backing_create_ward: 300,
      comment_publish: 60,
      comment_publish_ward: 300,
      content_report: 5,
    });
  });

  it('allows the default number of submissions and refuses the next one (C-014)', async () => {
    const limits = createSubmissionRateLimits(runtime());
    const answers = [];

    for (let attempt = 1; attempt <= 11; attempt += 1) {
      answers.push(await limits.consume({ bucket: 'submission_publish', subject: MEMBER }));
    }

    expect(answers.slice(0, 10).every((answer) => answer.allowed)).toBe(true);
    expect(answers[10]?.allowed).toBe(false);
    expect(answers[10]?.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('reads an operator override instead of the default (C-001, C-017)', async () => {
    const limits = createSubmissionRateLimits(runtime({ RATE_LIMIT_BACKING_CREATE_PER_WARD: '1' }));

    const first = await limits.consume({ bucket: 'backing_create_ward', subject: WARD });
    const second = await limits.consume({ bucket: 'backing_create_ward', subject: WARD });

    expect(first).toEqual({ allowed: true, retryAfterSeconds: 0 });
    expect(second.allowed).toBe(false);
    expect(second.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('refuses an override outside the declared range at boot', () => {
    expect(() => runtime({ RATE_LIMIT_SUBMISSION_PUBLISH_PER_MEMBER: '101' })).toThrow(
      /RATE_LIMIT_SUBMISSION_PUBLISH_PER_MEMBER must be between 1 and 100/,
    );
  });

  it('refuses a bucket the specification does not let an operator cap', async () => {
    const limits = createSubmissionRateLimits(runtime());

    // The assisted-intake allowance is fixed at forty per ward per day (FEAT-004) and is not a
    // configurable bucket, so this name must never acquire an operator cap.
    await expect(limits.consume({ bucket: 'assisted_submission', subject: WARD })).rejects.toThrow(
      /no submission or backing cap/,
    );
  });

  it('starts a new counter on the next day (C-014)', async () => {
    const today = runtime({ RATE_LIMIT_SUBMISSION_PUBLISH_PER_MEMBER: '1' });
    const limits = createSubmissionRateLimits(today);

    expect((await limits.consume({ bucket: 'submission_publish', subject: MEMBER })).allowed).toBe(
      true,
    );
    expect((await limits.consume({ bucket: 'submission_publish', subject: MEMBER })).allowed).toBe(
      false,
    );

    today.clock.advance(24 * 60 * 60 * 1000);
    expect((await limits.consume({ bucket: 'submission_publish', subject: MEMBER })).allowed).toBe(
      true,
    );
  });

  it('digests the subject before it becomes a cache key (C-001)', async () => {
    const withCache = runtime();
    const limits = createSubmissionRateLimits(withCache);

    await limits.consume({ bucket: 'backing_create', subject: MEMBER });

    const keys = withCache.cache.keys();
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(/^odp:submission-limit:backing_create:[0-9a-f]{32}:\d+$/);
    expect(keys[0]).not.toContain(MEMBER.value);
  });
});

describe('the discourse and report caps (C-019, C-022, NFR-027)', () => {
  it('applies the configured per-account cap to a comment (C-019)', async () => {
    const limits = createDiscourseRateLimits(
      runtime({ RATE_LIMIT_COMMENT_PUBLISH_PER_MEMBER: '2' }),
    );

    expect((await limits.consume({ bucket: 'comment_publish', subject: MEMBER })).allowed).toBe(
      true,
    );
    expect((await limits.consume({ bucket: 'comment_publish', subject: MEMBER })).allowed).toBe(
      true,
    );
    const refused = await limits.consume({ bucket: 'comment_publish', subject: MEMBER });
    expect(refused.allowed).toBe(false);
    expect(refused.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('applies the configured per-ward cap to a comment (C-019)', async () => {
    const limits = createDiscourseRateLimits(runtime({ RATE_LIMIT_COMMENT_PUBLISH_PER_WARD: '1' }));

    expect((await limits.consume({ bucket: 'comment_publish_ward', subject: WARD })).allowed).toBe(
      true,
    );
    expect((await limits.consume({ bucket: 'comment_publish_ward', subject: WARD })).allowed).toBe(
      false,
    );
  });

  it('applies the configured per-account cap to a report (C-022)', async () => {
    const limits = createDiscourseRateLimits(
      runtime({ RATE_LIMIT_CONTENT_REPORT_PER_MEMBER: '1' }),
    );

    expect((await limits.consume({ bucket: 'content_report', subject: MEMBER })).allowed).toBe(
      true,
    );
    const refused = await limits.consume({ bucket: 'content_report', subject: MEMBER });
    expect(refused.allowed).toBe(false);
    expect(refused.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('reads each bucket by its own name, not a neighbour it once borrowed (C-001)', async () => {
    // The defect this pins: a comment used to be capped by the backing allowance and a report by the
    // data-rights allowance, so moving one moved the other. An override on any one bucket must leave
    // the rest at their declared defaults.
    const shared = runtime({
      RATE_LIMIT_COMMENT_PUBLISH_PER_MEMBER: '1',
      RATE_LIMIT_CONTENT_REPORT_PER_MEMBER: '9',
    });

    expect(shared.config.rateLimit.caps.comment_publish).toBe(1);
    expect(shared.config.rateLimit.caps.content_report).toBe(9);
    expect(shared.config.rateLimit.caps.backing_create).toBe(60);
    expect(shared.config.rateLimit.caps.data_request).toBe(5);

    const comments = createDiscourseRateLimits(shared);
    expect((await comments.consume({ bucket: 'comment_publish', subject: MEMBER })).allowed).toBe(
      true,
    );
    expect((await comments.consume({ bucket: 'comment_publish', subject: MEMBER })).allowed).toBe(
      false,
    );

    // The backing bucket the comment used to borrow from is untouched by that override.
    const backings = createSubmissionRateLimits(shared);
    expect((await backings.consume({ bucket: 'backing_create', subject: MEMBER })).allowed).toBe(
      true,
    );
  });

  it('refuses an override outside the declared range at boot (C-001)', () => {
    expect(() => runtime({ RATE_LIMIT_COMMENT_PUBLISH_PER_MEMBER: '501' })).toThrow(
      /RATE_LIMIT_COMMENT_PUBLISH_PER_MEMBER must be between 1 and 500/,
    );
    expect(() => runtime({ RATE_LIMIT_CONTENT_REPORT_PER_MEMBER: '0' })).toThrow(
      /RATE_LIMIT_CONTENT_REPORT_PER_MEMBER must be between 1 and 100/,
    );
  });

  it('refuses a bucket it does not own rather than leaving it unlimited (C-001)', async () => {
    const limits = createDiscourseRateLimits(runtime());
    await expect(limits.consume({ bucket: 'appeal_submit', subject: MEMBER })).rejects.toThrow(
      /no discourse or report cap/,
    );
  });

  it('digests the subject in the discourse namespace (C-001)', async () => {
    const withCache = runtime();
    const limits = createDiscourseRateLimits(withCache);

    await limits.consume({ bucket: 'comment_publish', subject: MEMBER });

    const keys = withCache.cache.keys();
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(/^odp:discourse-limit:comment_publish:[0-9a-f]{32}:\d+$/);
    expect(keys[0]).not.toContain(MEMBER.value);
  });
});
