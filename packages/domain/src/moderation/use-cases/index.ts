/**
 * The moderation use cases (`C-021`, `C-049` to `C-052`).
 *
 * One exported function per command or query. They share the audit, analytics, replay and cache helpers
 * in `support.ts` and never call each other (`packages/domain/AGENTS.md` Structure).
 */
export { createAppeal, type CreateAppealInput } from './create-appeal.ts';
export {
  decideAppeal,
  APPEAL_DECISIONS,
  type AppealDecisionStatus,
  type DecideAppealInput,
} from './decide-appeal.ts';
export { moderateComment, type ModerateCommentInput } from './moderate-comment.ts';
export { readAppealQueue, type ReadAppealQueueInput } from './read-appeal-queue.ts';
export { readModerationQueue, type ReadModerationQueueInput } from './read-moderation-queue.ts';
