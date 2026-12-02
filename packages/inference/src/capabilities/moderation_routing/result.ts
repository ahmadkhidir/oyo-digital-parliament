/**
 * The `moderation_routing` result (`C-081`, `FEAT-011`).
 *
 * Exactly one advisory label from the four the contract names, plus the provider's confidence. The
 * shape has no field through which a model could remove, hold, publish or decide: the label orders the
 * moderator's queue and nothing else (`FEAT-011`, `C-081`).
 *
 * A malformed provider answer is rejected whole rather than repaired (`C-078`): an out-of-enum label,
 * a missing or out-of-range confidence, or any extra field yields `null`, which the gateway reports as
 * `outcome:"error"` with `result:null`. In particular there is no `critical` label, because criticism
 * of the candidate is never something this capability may flag (`FEAT-011`).
 *
 * @module capabilities/moderation_routing/result
 */
import type { ModerationRoutingPayload } from './payload.ts';

/** The closed label enum `C-081` and `schema.md` `Comment.routingFlag` fix. */
export const MODERATION_ROUTING_FLAGS = [
  'ordinary',
  'abuse_or_threat',
  'named_allegation',
  'spam',
] as const;

/** One advisory routing label. */
export type ModerationRoutingFlag = (typeof MODERATION_ROUTING_FLAGS)[number];

/** The `C-081` result. */
export interface ModerationRoutingResult {
  /** The advisory label; it never changes a comment's status on its own. */
  readonly routingFlag: ModerationRoutingFlag;
  /** The provider's confidence, between 0 and 1 inclusive. */
  readonly confidence: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether a value is one of the four declared labels. */
export function isModerationRoutingFlag(value: unknown): value is ModerationRoutingFlag {
  return (
    typeof value === 'string' && (MODERATION_ROUTING_FLAGS as readonly string[]).includes(value)
  );
}

/**
 * Reads a provider answer.
 *
 * @param raw - The provider's parsed output.
 * @param payload - The validated request, whose comment the label applies to.
 * @returns The label and confidence, or `null` when the answer is not exactly valid.
 */
export function readModerationRoutingResult(
  raw: unknown,
  payload: ModerationRoutingPayload,
): ModerationRoutingResult | null {
  // A label only means something for a comment the payload reader accepted.
  if (typeof payload?.commentBody !== 'string' || payload.commentBody.trim() === '') return null;
  if (!isRecord(raw)) return null;

  // "Nothing else": a second field could carry a reason, a rule or a decision, so the shape is closed.
  const keys = Object.keys(raw).sort();
  if (keys.length !== 2 || keys[0] !== 'confidence' || keys[1] !== 'routingFlag') return null;

  const { routingFlag, confidence } = raw;
  if (!isModerationRoutingFlag(routingFlag)) return null;
  if (typeof confidence !== 'number' || !Number.isFinite(confidence)) return null;
  if (confidence < 0 || confidence > 1) return null;

  return { routingFlag, confidence };
}
