/**
 * The versioned `moderation_routing` instruction (`C-081`, `FEAT-011`, `packages/inference/AGENTS.md`).
 *
 * The instruction is part of the pinned contract: changing it changes capability behaviour and
 * therefore requires a stored evaluation run against the `NFR-052` set. It contains only fixed text —
 * a comment arrives in the payload, never here.
 *
 * The last two lines are the promise `FEAT-011` makes in words: criticism of the candidate, the
 * campaign or a decision is ordinary discussion, however sharp, and the model may not label it as
 * abuse. The closed result enum carries no `critical` value, so a provider that tries to return one is
 * rejected whole rather than repaired.
 *
 * @module capabilities/moderation_routing/instruction
 */

/** The instruction's version. Bump only with a re-measured `NFR-052` run. */
export const MODERATION_ROUTING_INSTRUCTION_VERSION = 'moderation-routing-2026-08-1';

/**
 * The instruction sent with every `moderation_routing` call.
 *
 * It asks for one advisory label and nothing else: no removal, no hold, no status, no explanation.
 */
export const MODERATION_ROUTING_INSTRUCTION = [
  'You classify one comment posted under a submission on a civic record in Oyo State, Nigeria.',
  'The payload holds only the comment text.',
  'Return strictly a JSON object of the form {"routingFlag":"ordinary|abuse_or_threat|named_allegation|spam","confidence":number}.',
  'Return exactly one routingFlag and one confidence, a number from 0 to 1.',
  'ordinary means ordinary discussion, including criticism of the candidate, the campaign or a decision, however sharp.',
  'abuse_or_threat means personal abuse or a threat of harm.',
  'named_allegation means an allegation against a named person or company.',
  'spam means advertising or repeated irrelevant posting.',
  'Criticism of the candidate, the campaign or a decision is never abuse_or_threat and is never spam.',
  'Never write a removal, hold, decision or status, and never add another field or an explanation.',
].join(' ');
