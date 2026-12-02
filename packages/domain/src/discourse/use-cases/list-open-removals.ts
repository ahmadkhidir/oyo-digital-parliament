/**
 * The open removal cases as the moderation log reads them (`C-073` `listOpenRemovals`, `FEAT-011`).
 *
 * A removal enters the reviewer's queue with the rule cited in full, the moderator and the text, whether
 * or not an appeal exists. A removal that carried no rule is the invalid case the review restores
 * automatically, so it is returned with `rule:null` rather than hidden. The projection carries the
 * comment's pseudonymous author identifier and never a member name or telephone number
 * (`screens/17-moderation-log.md`).
 */
import {
  discourseFailure,
  type DiscourseCaller,
  type DiscourseFailure,
  type OpenRemoval,
} from '../entities.ts';
import type { DiscoursePorts } from '../ports.ts';
import { requireInternalCaller } from './support.ts';

/** The `listOpenRemovals` answer, or the refusal that stopped it. */
export type ListOpenRemovalsResult =
  { readonly ok: true; readonly removals: readonly OpenRemoval[] } | DiscourseFailure;

/**
 * Lists every removal whose review is still open.
 *
 * @param caller - The internal caller.
 * @param deps - The moderation log, comment and rule ports.
 */
export async function listOpenRemovals(
  caller: DiscourseCaller,
  deps: DiscoursePorts,
): Promise<ListOpenRemovalsResult> {
  const refused = requireInternalCaller(caller);
  if (refused !== null) return refused;

  let actions: Awaited<ReturnType<DiscoursePorts['moderationActions']['listOpen']>>;
  try {
    actions = await deps.moderationActions.listOpen();
  } catch {
    return discourseFailure(
      'SERVICE_DEGRADED',
      'MODERATION_STORE_UNAVAILABLE',
      'The moderation log could not be read right now.',
    );
  }

  const removals: OpenRemoval[] = [];
  for (const moderationAction of actions) {
    try {
      const comment = await deps.comments.findById(moderationAction.commentId);
      if (comment === null) {
        // A removal always has its comment, because removal is a state change and never a delete
        // (`C-073`). A missing row is a store fault, not an empty case.
        return discourseFailure(
          'SERVICE_DEGRADED',
          'REMOVAL_COMMENT_MISSING',
          'A removal in the log has no comment, so the log cannot be shown.',
        );
      }
      const rule =
        moderationAction.ruleId === undefined
          ? null
          : await deps.rules.findById(moderationAction.ruleId);
      removals.push({ moderationAction, comment, rule });
    } catch {
      return discourseFailure(
        'SERVICE_DEGRADED',
        'MODERATION_STORE_UNAVAILABLE',
        'The moderation log could not be read right now.',
      );
    }
  }

  return { ok: true, removals };
}
