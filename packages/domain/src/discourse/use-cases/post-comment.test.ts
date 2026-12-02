/**
 * `C-019` comment publication (`FEAT-006`, `FEAT-014`, `EVT-020`, `EVT-021`, `EVT-043`).
 */
import { describe, expect, it } from 'vitest';
import { postComment } from './post-comment.ts';
import { createDiscourseHarness, fakeCommentSubmission } from '../fakes.ts';
import type { DiscourseCaller } from '../entities.ts';

const caller: DiscourseCaller = { kind: 'member', memberId: 'mbr_MEMBER1' };
const BODY = 'The tender was never advertised in this ward, so how did the contractor get chosen?';
const submission = fakeCommentSubmission({
  id: 'sub_0001',
  reference: 'ODP-004821',
  wardId: 'wrd_0001',
});

describe('postComment', () => {
  it('publishes under the member, with one audit event and EVT-020', async () => {
    const fakes = createDiscourseHarness({ submissions: [submission] });

    const result = await postComment(caller, fakes.ports, {
      reference: 'ODP-004821',
      body: BODY,
    });

    expect(result).toMatchObject({
      ok: true,
      queued: false,
      comment: {
        submissionId: 'sub_0001',
        authorId: 'mbr_MEMBER1',
        body: BODY,
        status: 'published',
      },
      routingFlagApplied: false,
    });
    if ('comment' in result) {
      // C-019: the routing label is never returned to the public client.
      expect(Object.keys(result.comment)).not.toContain('routingFlag');
    }
    expect(fakes.comments).toHaveLength(1);
    expect(fakes.audit).toHaveLength(1);
    expect(fakes.audit[0]).toMatchObject({
      actorId: 'mbr_MEMBER1',
      actorRole: 'member',
      action: 'comment.published',
      entityType: 'Comment',
      reason: 'PUBLISHED',
    });
    expect(fakes.analytics).toEqual([
      {
        name: 'comment_posted',
        properties: { submission_id: 'sub_0001', routing_flag: 'ordinary' },
        subject: { kind: 'member', memberId: 'mbr_MEMBER1' },
      },
    ]);
    expect(fakes.invalidations).toEqual([{ family: 'public_page', scopeId: 'ODP-004821' }]);
  });

  it('holds a declared named entity, opens legal review and emits EVT-021 and EVT-043', async () => {
    const fakes = createDiscourseHarness({ submissions: [submission] });

    const result = await postComment(caller, fakes.ports, {
      reference: 'ODP-004821',
      body: BODY,
      containsNamedEntity: true,
    });

    expect(result).toMatchObject({ ok: true, comment: { status: 'held_for_legal' } });
    if ('comment' in result) expect(result.comment.legalReviewId).toMatch(/^lrv_/);
    expect(fakes.legalReviews).toHaveLength(1);
    expect(fakes.audit[0]).toMatchObject({
      action: 'comment.held_for_legal',
      reason: 'AUTHOR_DECLARED_NAMED_ENTITY',
    });
    expect(fakes.analytics.map((event) => event.name)).toEqual([
      'comment_held_for_legal',
      'legal_review_requested',
    ]);
    expect(fakes.analytics[1]).toMatchObject({
      properties: { case_type: 'comment', source: 'author_declaration' },
    });
  });

  it('holds a comment classified named_allegation and keeps the label off the public answer', async () => {
    const fakes = createDiscourseHarness({ submissions: [submission] });

    const result = await postComment(caller, fakes.ports, {
      reference: 'ODP-004821',
      body: BODY,
      routingFlag: 'named_allegation',
    });

    expect(result).toMatchObject({
      ok: true,
      comment: { status: 'held_for_legal' },
      routingFlagApplied: true,
    });
    expect(fakes.comments[0]?.routingFlag).toBe('named_allegation');
    expect(JSON.stringify(result)).not.toContain('named_allegation');
    expect(fakes.audit[0]).toMatchObject({
      action: 'comment.held_for_legal',
      reason: 'CLASSIFIED_NAMED_ALLEGATION',
    });
  });

  it('refuses a missing or over-long body and a bad reference with field tokens', async () => {
    const fakes = createDiscourseHarness({ submissions: [submission] });

    expect(
      await postComment(caller, fakes.ports, { reference: 'ODP-004821', body: '   ' }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { body: 'REQUIRED' },
    });
    expect(
      await postComment(caller, fakes.ports, {
        reference: 'ODP-004821',
        body: 'a'.repeat(2001),
      }),
    ).toMatchObject({ ok: false, fields: { body: 'TOO_LONG' } });
    expect(
      await postComment(caller, fakes.ports, { reference: 'ODP-48', body: BODY }),
    ).toMatchObject({ ok: false, fields: { reference: 'PATTERN_MISMATCH' } });
    expect(
      await postComment(caller, fakes.ports, {
        reference: 'ODP-004821',
        body: BODY,
        routingFlag: 'critical',
      }),
    ).toMatchObject({ ok: false, fields: { routingFlag: 'ENUM_MISMATCH' } });
    expect(fakes.comments).toHaveLength(0);
  });

  it('refuses a locked thread and a withdrawn submission', async () => {
    const locked = createDiscourseHarness({
      submissions: [{ ...submission, discussionLocked: true }],
    });
    expect(
      await postComment(caller, locked.ports, { reference: 'ODP-004821', body: BODY }),
    ).toMatchObject({ ok: false, code: 'POLICY_VIOLATION', cause: 'THREAD_LOCKED' });

    const withdrawn = createDiscourseHarness({
      submissions: [{ ...submission, status: 'withdrawn' }],
    });
    expect(
      await postComment(caller, withdrawn.ports, { reference: 'ODP-004821', body: BODY }),
    ).toMatchObject({ ok: false, code: 'POLICY_VIOLATION', cause: 'SUBMISSION_WITHDRAWN' });
  });

  it('answers NOT_FOUND for a submission that does not exist', async () => {
    const fakes = createDiscourseHarness();
    expect(
      await postComment(caller, fakes.ports, { reference: 'ODP-004821', body: BODY }),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND', cause: 'SUBMISSION_NOT_FOUND' });
  });

  it('applies the per-account and per-ward caps with their retry window', async () => {
    const member = createDiscourseHarness({ submissions: [submission], rateLimited: 'member' });
    expect(
      await postComment(caller, member.ports, { reference: 'ODP-004821', body: BODY }),
    ).toMatchObject({
      ok: false,
      code: 'RATE_LIMITED',
      cause: 'COMMENT_LIMITED',
      meta: { retryAfterSeconds: 3600 },
    });

    const ward = createDiscourseHarness({ submissions: [submission], rateLimited: 'ward' });
    expect(
      await postComment(caller, ward.ports, { reference: 'ODP-004821', body: BODY }),
    ).toMatchObject({ ok: false, code: 'RATE_LIMITED', cause: 'WARD_COMMENT_LIMITED' });

    const unavailable = createDiscourseHarness({
      submissions: [submission],
      rateLimitUnavailable: true,
    });
    expect(
      await postComment(caller, unavailable.ports, { reference: 'ODP-004821', body: BODY }),
    ).toMatchObject({ ok: false, code: 'SERVICE_DEGRADED', cause: 'RATE_LIMIT_UNAVAILABLE' });
  });

  it('fails the write when the audit append fails', async () => {
    const fakes = createDiscourseHarness({ submissions: [submission], auditUnavailable: true });
    expect(
      await postComment(caller, fakes.ports, { reference: 'ODP-004821', body: BODY }),
    ).toMatchObject({ ok: false, code: 'SERVICE_DEGRADED', cause: 'AUDIT_APPEND_FAILED' });
  });

  it('keeps the comment when the analytics store is down', async () => {
    const fakes = createDiscourseHarness({
      submissions: [submission],
      analyticsUnavailable: true,
    });
    expect(
      await postComment(caller, fakes.ports, { reference: 'ODP-004821', body: BODY }),
    ).toMatchObject({ ok: true, comment: { status: 'published' } });
    expect(fakes.analytics).toHaveLength(0);
  });

  it('queues the write with the text preserved when the primary store refuses', async () => {
    const fakes = createDiscourseHarness({ submissions: [submission], storeUnavailable: true });

    const result = await postComment(caller, fakes.ports, {
      reference: 'ODP-004821',
      body: BODY,
    });

    expect(result).toMatchObject({ ok: true, queued: true, durable: true });
    expect(fakes.comments).toHaveLength(0);
    expect(fakes.queued).toHaveLength(1);
    expect(fakes.queued[0]?.payload['body']).toBe(BODY);
    expect(fakes.queued[0]?.memberId).toBe('mbr_MEMBER1');

    const degraded = createDiscourseHarness({
      submissions: [submission],
      storeUnavailable: true,
      queueUnavailable: true,
    });
    expect(
      await postComment(caller, degraded.ports, { reference: 'ODP-004821', body: BODY }),
    ).toMatchObject({ ok: false, code: 'SERVICE_DEGRADED', cause: 'PRIMARY_STORE_UNAVAILABLE' });
  });

  it('replays the recorded answer for the same key and refuses a reused key', async () => {
    const fakes = createDiscourseHarness({ submissions: [submission] });
    const key = 'c1a2b3c4-d5e6-4f70-8a9b-0c1d2e3f4a5b';

    const first = await postComment(caller, fakes.ports, {
      reference: 'ODP-004821',
      body: BODY,
      idempotencyKey: key,
    });
    const replay = await postComment(caller, fakes.ports, {
      reference: 'ODP-004821',
      body: BODY,
      idempotencyKey: key,
    });
    expect(replay).toEqual(first);
    expect(fakes.comments).toHaveLength(1);
    expect(fakes.audit).toHaveLength(1);

    expect(
      await postComment(caller, fakes.ports, {
        reference: 'ODP-004821',
        body: `${BODY} Again.`,
        idempotencyKey: key,
      }),
    ).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      cause: 'IDEMPOTENCY_KEY_REUSED',
    });
  });

  it('needs a member session', async () => {
    const fakes = createDiscourseHarness({ submissions: [submission] });
    expect(
      await postComment({ kind: 'public' }, fakes.ports, {
        reference: 'ODP-004821',
        body: BODY,
      }),
    ).toMatchObject({ ok: false, code: 'UNAUTHENTICATED' });
    expect(
      await postComment({ kind: 'staff', staffId: 'stf_0001', role: 'moderator' }, fakes.ports, {
        reference: 'ODP-004821',
        body: BODY,
      }),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN_ROLE' });
  });
});
