/**
 * Attaching the advisory routing label to a comment (`C-073` `attachRoutingFlag`, `C-081`).
 *
 * The label orders the moderator's queue and is never published. It never changes the comment's status,
 * removes it, holds it or restores it; attaching the same label twice is the same state and appends no
 * second audit record.
 */
import {
  discourseFailure,
  type Comment,
  type DiscourseCaller,
  type DiscourseFailure,
  type DiscourseFieldReason,
  type RoutingFlagAttached,
} from '../entities.ts';
import { COMMENT_ID_PATTERN, isCommentRoutingFlag, routingFlagReasonToken } from '../policies.ts';
import type { DiscoursePorts } from '../ports.ts';
import { appendDiscourseAudit, nowIso, requireInternalCaller } from './support.ts';

/** The `attachRoutingFlag` request, as the boundary receives it. */
export interface AttachRoutingFlagInput {
  readonly commentId: string;
  readonly routingFlag: string;
}

/** The `attachRoutingFlag` result, or the refusal that stopped it. */
export type AttachRoutingFlagResult = RoutingFlagAttached | DiscourseFailure;

/**
 * Attaches one advisory label to a comment.
 *
 * @param caller - The staff session or the system component that classified the comment.
 * @param deps - The comment, audit, clock and identifier ports.
 * @param input - The comment identifier and the label.
 */
export async function attachRoutingFlag(
  caller: DiscourseCaller,
  deps: DiscoursePorts,
  input: AttachRoutingFlagInput,
): Promise<AttachRoutingFlagResult> {
  const refused = requireInternalCaller(caller);
  if (refused !== null) return refused;
  if (caller.kind !== 'staff' && caller.kind !== 'system') {
    return discourseFailure(
      'FORBIDDEN_ROLE',
      'INTERNAL_CALL_REQUIRED',
      'A routing label is attached by the moderation pipeline, not by a member.',
    );
  }

  const fields: Record<string, DiscourseFieldReason> = {};
  if (!COMMENT_ID_PATTERN.test(input.commentId)) fields['commentId'] = 'PATTERN_MISMATCH';
  if (!isCommentRoutingFlag(input.routingFlag)) fields['routingFlag'] = 'ENUM_MISMATCH';
  if (Object.keys(fields).length > 0) {
    return discourseFailure(
      'VALIDATION_FAILED',
      'ROUTING_FLAG_INVALID',
      'That label cannot be attached.',
      fields,
    );
  }
  if (!isCommentRoutingFlag(input.routingFlag)) {
    // The field map above already refused it; this branch only keeps the enum narrowed below.
    return discourseFailure(
      'VALIDATION_FAILED',
      'ROUTING_FLAG_INVALID',
      'That label cannot be attached.',
    );
  }

  let comment: Comment | null;
  try {
    comment = await deps.comments.findById(input.commentId);
  } catch {
    return discourseFailure(
      'SERVICE_DEGRADED',
      'COMMENT_STORE_UNAVAILABLE',
      'That comment could not be read, so no label was attached.',
    );
  }
  if (comment === null) {
    return discourseFailure('NOT_FOUND', 'COMMENT_NOT_FOUND', 'That comment does not exist.');
  }
  if (comment.routingFlag === input.routingFlag) {
    return { ok: true, comment, changed: false };
  }

  let updated: Comment | null;
  try {
    updated = await deps.comments.attachRoutingFlag({
      commentId: comment.id,
      routingFlag: input.routingFlag,
    });
  } catch {
    return discourseFailure(
      'SERVICE_DEGRADED',
      'COMMENT_STORE_UNAVAILABLE',
      'The label could not be attached. Try again in a moment.',
    );
  }
  if (updated === null) {
    return discourseFailure('NOT_FOUND', 'COMMENT_NOT_FOUND', 'That comment does not exist.');
  }

  const now = nowIso(deps);
  const refusedAudit = await appendDiscourseAudit(deps, {
    actorId: caller.kind === 'staff' ? caller.staffId : caller.actorId,
    actorRole: caller.kind === 'staff' ? caller.role : 'system',
    action: 'comment.routing_flagged',
    entityType: 'Comment',
    entityId: updated.id,
    reason: routingFlagReasonToken(input.routingFlag),
    occurredAt: now,
    ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
  });
  if (refusedAudit !== null) return refusedAudit;

  return { ok: true, comment: updated, changed: true };
}
