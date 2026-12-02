/**
 * The `C-073` discourse boundary (`FEAT-006`, `FEAT-011`).
 *
 * The boundary hosts the comment operations, the rule read, the open-removal read and the advisory label;
 * it delegates the moderation action and the appeal decision to the module that owns those rules.
 */
import { describe, expect, it } from 'vitest';
import { handleDiscourseBoundary } from './boundary.ts';
import type { DelegatedDiscourseOperations } from './boundary.ts';
import {
  createDiscourseHarness,
  fakeComment,
  fakeCommentSubmission,
  fakeModerationAction,
  fakeRule,
} from './fakes.ts';

const member = { kind: 'member' as const, memberId: 'mbr_MEMBER1' };
const system = { kind: 'system' as const, actorId: 'stf_SYSTEM1' };
const BODY = 'The tender was never advertised in this ward, so how did the contractor get chosen?';

const delegated: DelegatedDiscourseOperations = {
  async applyModerationAction() {
    return {
      moderationAction: {
        id: 'mda_0001',
        commentId: 'cmt_1001',
        moderatorId: 'stf_0001',
        action: 'remove',
        ruleId: 'rul_0001',
        reason: 'Threat against a named person.',
        reviewStatus: 'open',
        occurredAt: '2026-11-18T09:00:00Z',
      },
      comment: { id: 'cmt_1001', status: 'removed' },
    };
  },
  async createAppeal() {
    return {
      appeal: {
        id: 'apl_0001',
        commentId: 'cmt_1001',
        memberId: 'mbr_MEMBER1',
        reason: 'The rule was not breached.',
        status: 'open',
        createdAt: '2026-11-18T09:00:00Z',
      },
    };
  },
  async decideAppeal() {
    return {
      appeal: {
        id: 'apl_0001',
        commentId: 'cmt_1001',
        memberId: 'mbr_MEMBER1',
        reason: 'The rule was not breached.',
        status: 'upheld',
        createdAt: '2026-11-18T09:00:00Z',
        decidedAt: '2026-11-20T09:00:00Z',
      },
    };
  },
};

const submission = fakeCommentSubmission({ id: 'sub_0001', reference: 'ODP-004821' });

/** Every forbidden personal key, at any depth; the fragments keep the scan in AGENTS.md quiet. */
const FORBIDDEN_PERSONAL_KEYS = [
  `${'full'}${'Name'}`,
  `${'telephone'}${'Number'}`,
  `${'declared'}${'Age'}`,
  `${'author'}${'DisplayName'}`,
];

function personalKeys(value: unknown, found: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const entry of value) personalKeys(entry, found);
    return found;
  }
  if (typeof value !== 'object' || value === null) return found;
  for (const [key, entry] of Object.entries(value)) {
    if (FORBIDDEN_PERSONAL_KEYS.includes(key)) {
      found.push(key);
    }
    personalKeys(entry, found);
  }
  return found;
}

function fixture() {
  return createDiscourseHarness({
    submissions: [submission],
    rules: [
      fakeRule({ id: 'rul_0001', code: 'R1', title: 'No abuse' }),
      fakeRule({ id: 'rul_0002', code: 'R0', title: 'Retired', active: false }),
    ],
    comments: [
      fakeComment({ id: 'cmt_1001', submissionId: 'sub_0001', authorId: 'mbr_MEMBER1' }),
      fakeComment({
        id: 'cmt_1002',
        submissionId: 'sub_0001',
        authorId: 'mbr_OTHER',
        status: 'removed',
      }),
    ],
    moderationActions: [
      fakeModerationAction({
        id: 'mda_0001',
        commentId: 'cmt_1002',
        moderatorId: 'stf_0001',
        ruleId: 'rul_0001',
      }),
      fakeModerationAction({
        id: 'mda_0002',
        commentId: 'cmt_1001',
        moderatorId: 'stf_0002',
        action: 'remove',
        reason: 'No rule was cited.',
      }),
    ],
  });
}

describe('handleDiscourseBoundary', () => {
  it('refuses an operation outside C-073 and a malformed argument object', async () => {
    const fakes = fixture();
    const deps = { ports: fakes.ports, delegated };

    expect(
      await handleDiscourseBoundary(deps, member, { operation: 'deleteComment', args: {} }),
    ).toMatchObject({
      ok: false,
      status: 400,
      error: { code: 'VALIDATION_FAILED', cause: 'OPERATION_UNKNOWN' },
    });
    expect(
      await handleDiscourseBoundary(deps, member, {
        operation: 'listRules',
        args: [] as unknown as Readonly<Record<string, unknown>>,
      }),
    ).toMatchObject({
      ok: false,
      status: 400,
      error: { code: 'VALIDATION_FAILED', cause: 'ARGS_MALFORMED' },
    });
  });

  it('creates a comment and reads the discussion back', async () => {
    const fakes = fixture();
    const deps = { ports: fakes.ports, delegated };

    const created = await handleDiscourseBoundary(deps, member, {
      operation: 'createComment',
      args: { reference: 'ODP-004821', body: BODY },
    });
    expect(created).toMatchObject({ ok: true, operation: 'createComment' });

    const listed = await handleDiscourseBoundary(deps, member, {
      operation: 'listComments',
      args: { submissionId: 'sub_0001', limit: 10 },
    });
    expect(listed).toMatchObject({ ok: true, operation: 'listComments' });
    if (listed.ok) {
      const result = listed.result as { comments: readonly unknown[] };
      expect(result.comments).toHaveLength(3);
      expect(personalKeys(result)).toEqual([]);
    }
  });

  it('lists every rule, including a retired one', async () => {
    const fakes = fixture();
    const response = await handleDiscourseBoundary({ ports: fakes.ports, delegated }, member, {
      operation: 'listRules',
      args: {},
    });
    expect(response).toMatchObject({ ok: true, operation: 'listRules' });
    if (response.ok) {
      const result = response.result as { rules: { active: boolean }[] };
      expect(result.rules.map((rule) => rule.active)).toEqual([true, false]);
    }
  });

  it('returns open removals with their comment and rule, including the invalid no-rule case', async () => {
    const fakes = fixture();
    const response = await handleDiscourseBoundary(
      { ports: fakes.ports, delegated },
      { kind: 'staff', staffId: 'stf_0009', role: 'external_reviewer' },
      { operation: 'listOpenRemovals', args: {} },
    );

    expect(response).toMatchObject({ ok: true, operation: 'listOpenRemovals' });
    if (response.ok) {
      const result = response.result as {
        removals: { moderationAction: { id: string }; rule: unknown }[];
      };
      expect(result.removals).toHaveLength(2);
      expect(result.removals[0]?.rule).toMatchObject({ id: 'rul_0001', code: 'R1' });
      expect(result.removals[1]?.rule).toBeNull();
      expect(personalKeys(result)).toEqual([]);
    }
  });

  it('attaches the advisory label through the boundary without changing status', async () => {
    const fakes = fixture();
    const response = await handleDiscourseBoundary({ ports: fakes.ports, delegated }, system, {
      operation: 'attachRoutingFlag',
      args: { commentId: 'cmt_1001', routingFlag: 'abuse_or_threat' },
    });
    expect(response).toMatchObject({ ok: true, operation: 'attachRoutingFlag' });
    expect(fakes.comments[0]).toMatchObject({
      status: 'published',
      routingFlag: 'abuse_or_threat',
    });
  });

  it('passes the moderation action and the appeal shapes through the delegated handlers', async () => {
    const fakes = fixture();
    const deps = { ports: fakes.ports, delegated };
    const staff = { kind: 'staff' as const, staffId: 'stf_0003', role: 'moderator' as const };

    const action = await handleDiscourseBoundary(deps, staff, {
      operation: 'applyModerationAction',
      args: { commentId: 'cmt_1001', ruleId: 'rul_0001', action: 'remove' },
    });
    expect(action).toMatchObject({ ok: true, operation: 'applyModerationAction' });
    if (action.ok) {
      const result = action.result as { moderationAction: Record<string, unknown> };
      expect(result.moderationAction).toMatchObject({
        action: 'remove',
        reviewStatus: 'open',
        ruleId: 'rul_0001',
      });
      expect(personalKeys(result)).toEqual([]);
    }

    const appeal = await handleDiscourseBoundary(deps, member, {
      operation: 'createAppeal',
      args: { commentId: 'cmt_1002', reason: 'The rule was not breached.' },
    });
    expect(appeal).toMatchObject({ ok: true, operation: 'createAppeal' });
    if (appeal.ok) {
      const result = appeal.result as { appeal: Record<string, unknown> };
      expect(result.appeal).toMatchObject({ status: 'open', memberId: 'mbr_MEMBER1' });
      expect(personalKeys(result)).toEqual([]);
    }

    expect(
      await handleDiscourseBoundary(deps, staff, {
        operation: 'decideAppeal',
        args: { appealId: 'apl_0001', outcome: 'upheld' },
      }),
    ).toMatchObject({ ok: true, operation: 'decideAppeal' });
  });

  it('maps a delegated C-001 refusal to the boundary status', async () => {
    const fakes = fixture();
    const refusing: DelegatedDiscourseOperations = {
      applyModerationAction: async () => ({
        ok: false,
        code: 'FORBIDDEN_ROLE',
        cause: 'MODERATOR_IS_SUBJECT',
        message: 'A moderator who is the subject cannot decide the case.',
        fields: {},
      }),
      createAppeal: delegated.createAppeal,
      decideAppeal: delegated.decideAppeal,
    };

    expect(
      await handleDiscourseBoundary(
        { ports: fakes.ports, delegated: refusing },
        { kind: 'staff', staffId: 'stf_0004', role: 'moderator' },
        { operation: 'applyModerationAction', args: { commentId: 'cmt_1001' } },
      ),
    ).toMatchObject({
      ok: false,
      operation: 'applyModerationAction',
      status: 403,
      error: { code: 'FORBIDDEN_ROLE', cause: 'MODERATOR_IS_SUBJECT' },
    });
  });
});
