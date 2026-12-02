/**
 * `C-073` `attachRoutingFlag` (`C-081`): the label is advisory and never changes a status.
 */
import { describe, expect, it } from 'vitest';
import { attachRoutingFlag } from './attach-routing-flag.ts';
import { createDiscourseHarness, fakeComment } from '../fakes.ts';

const comment = fakeComment({
  id: 'cmt_0001',
  submissionId: 'sub_0001',
  authorId: 'mbr_MEMBER1',
  status: 'held_for_legal',
});

describe('attachRoutingFlag', () => {
  it('attaches the label, leaves the status alone and audits once', async () => {
    const fakes = createDiscourseHarness({ comments: [comment] });

    const result = await attachRoutingFlag(
      { kind: 'system', actorId: 'stf_SYSTEM1' },
      fakes.ports,
      {
        commentId: 'cmt_0001',
        routingFlag: 'named_allegation',
      },
    );

    expect(result).toMatchObject({
      ok: true,
      changed: true,
      comment: { status: 'held_for_legal', routingFlag: 'named_allegation' },
    });
    expect(fakes.comments[0]).toMatchObject({
      status: 'held_for_legal',
      routingFlag: 'named_allegation',
    });
    expect(fakes.audit).toHaveLength(1);
    expect(fakes.audit[0]).toMatchObject({
      actorId: 'stf_SYSTEM1',
      actorRole: 'system',
      action: 'comment.routing_flagged',
      entityId: 'cmt_0001',
      reason: 'ROUTING_FLAG_NAMED_ALLEGATION',
    });
  });

  it('treats the same label twice as the same state and appends no second audit record', async () => {
    const fakes = createDiscourseHarness({
      comments: [{ ...comment, routingFlag: 'spam' }],
    });

    expect(
      await attachRoutingFlag(
        { kind: 'staff', staffId: 'stf_0001', role: 'moderator' },
        fakes.ports,
        { commentId: 'cmt_0001', routingFlag: 'spam' },
      ),
    ).toMatchObject({ ok: true, changed: false });
    expect(fakes.audit).toHaveLength(0);
  });

  it('refuses an unknown label, a missing comment and a member caller', async () => {
    const fakes = createDiscourseHarness({ comments: [comment] });

    expect(
      await attachRoutingFlag({ kind: 'system', actorId: 'stf_SYSTEM1' }, fakes.ports, {
        commentId: 'cmt_0001',
        routingFlag: 'critical',
      }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_FAILED', cause: 'ROUTING_FLAG_INVALID' });

    expect(
      await attachRoutingFlag({ kind: 'system', actorId: 'stf_SYSTEM1' }, fakes.ports, {
        commentId: 'cmt_9999',
        routingFlag: 'spam',
      }),
    ).toMatchObject({ ok: false, code: 'NOT_FOUND', cause: 'COMMENT_NOT_FOUND' });

    expect(
      await attachRoutingFlag({ kind: 'member', memberId: 'mbr_MEMBER1' }, fakes.ports, {
        commentId: 'cmt_0001',
        routingFlag: 'spam',
      }),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN_ROLE', cause: 'INTERNAL_CALL_REQUIRED' });

    expect(
      await attachRoutingFlag({ kind: 'public' }, fakes.ports, {
        commentId: 'cmt_0001',
        routingFlag: 'spam',
      }),
    ).toMatchObject({ ok: false, code: 'UNAUTHENTICATED' });
  });
});
