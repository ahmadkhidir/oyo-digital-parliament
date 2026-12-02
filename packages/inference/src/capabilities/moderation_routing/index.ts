/**
 * The `moderation_routing` capability (`C-081`, `FEAT-011`, `NFR-052`).
 *
 * It labels a posted comment with one advisory routing label and stops there. It never removes,
 * holds, publishes or changes a comment's status, and its label never becomes a reason or an audit
 * record on its own: the label orders the moderator's queue, and the moderator decides
 * (`FEAT-011`, `C-081`).
 *
 * When the capability is switched off, times out, is refused or returns an answer that does not meet
 * the result contract, the caller runs the deterministic fallback `release.md` names: the moderation
 * queue stays chronological with no flag, and the moderator reads comments in publication order.
 *
 * The flag is off at launch and stays off until the `NFR-052` run on the fixed labelled set clears
 * both measured bars — abuse recall at 0.80 or better and the false-positive rate on deliberate
 * criticism at 0.02 or lower. The record stores the recall figure; the false-positive rate sits beside
 * it on the run artefact, and a run cannot pass unless both clear their bars.
 *
 * @module capabilities/moderation_routing
 */
import type { CapabilityDefinition } from '../definition.ts';
import {
  MODERATION_ROUTING_INSTRUCTION,
  MODERATION_ROUTING_INSTRUCTION_VERSION,
} from './instruction.ts';
import { readModerationRoutingPayload, type ModerationRoutingPayload } from './payload.ts';
import { readModerationRoutingResult, type ModerationRoutingResult } from './result.ts';

export {
  MODERATION_COMMENT_BODY_MAX_LENGTH,
  readModerationRoutingPayload,
  type ModerationRoutingPayload,
} from './payload.ts';
export {
  isModerationRoutingFlag,
  MODERATION_ROUTING_FLAGS,
  readModerationRoutingResult,
  type ModerationRoutingFlag,
  type ModerationRoutingResult,
} from './result.ts';
export {
  MODERATION_ROUTING_INSTRUCTION,
  MODERATION_ROUTING_INSTRUCTION_VERSION,
} from './instruction.ts';

/** The pinned `moderation_routing` declaration. */
export const moderationRoutingCapability: CapabilityDefinition<
  ModerationRoutingPayload,
  ModerationRoutingResult
> = {
  name: 'moderation_routing',
  flag: 'moderation_routing',
  instructionVersion: MODERATION_ROUTING_INSTRUCTION_VERSION,
  instruction: MODERATION_ROUTING_INSTRUCTION,
  fallback:
    'Chronological moderation queue with no flag; the moderator reads comments in publication order (FEAT-011, C-081).',
  metric: {
    id: 'abuse_recall',
    threshold: 0.8,
    minimumDatasetSize: 400,
    anchor: 'NFR-052',
  },
  readPayload: readModerationRoutingPayload,
  readResult: readModerationRoutingResult,
};
