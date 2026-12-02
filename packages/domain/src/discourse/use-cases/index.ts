/**
 * The discourse use cases, one entry per command or query (`C-019`, `C-020`, `C-073`).
 */
export { postComment, readCommentFields, type PostCommentInput } from './post-comment.ts';
export { withdrawComment, type WithdrawCommentInput } from './withdraw-comment.ts';
export {
  attachRoutingFlag,
  type AttachRoutingFlagInput,
  type AttachRoutingFlagResult,
} from './attach-routing-flag.ts';
export { listComments, type ListCommentsInput, type ListCommentsResult } from './list-comments.ts';
export { listRules, type ListRulesResult } from './list-rules.ts';
export { listOpenRemovals, type ListOpenRemovalsResult } from './list-open-removals.ts';
