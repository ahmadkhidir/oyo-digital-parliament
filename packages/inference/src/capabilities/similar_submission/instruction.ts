/**
 * The versioned `similar_submission` instruction (`C-079`, `packages/inference/AGENTS.md`).
 *
 * The instruction is part of the pinned contract: changing it changes capability behaviour and
 * therefore requires a stored `NFR-050` evaluation run. It contains only fixed text — a resident's
 * draft arrives in the payload, never here.
 *
 * @module capabilities/similar_submission/instruction
 */

/** The instruction's version. Bump only with a re-measured `NFR-050` run. */
export const SIMILAR_SUBMISSION_INSTRUCTION_VERSION = 'similar-submission-2026-08-1';

/**
 * The instruction sent with every `similar_submission` call.
 *
 * It asks for a ranked list of existing submissions and forbids every act of authority: the model
 * may not merge, hide, block or edit anything, and an empty list is the correct answer when nothing
 * in the ward means the same thing.
 */
export const SIMILAR_SUBMISSION_INSTRUCTION = [
  'You compare a draft submission from a resident of Oyo State, Nigeria with the published submissions',
  'of the same ward.',
  'The payload holds the draft body, the ward identifier, the submission type, the manifesto pillar and',
  'how many candidates to return.',
  'Return strictly a JSON object of the form',
  '{"candidates":[{"submissionId":string,"similarityScore":number,"rank":number}]}.',
  'Use only identifiers of published submissions in the stated ward that were supplied to you.',
  'The draft may be written in English or Yoruba; compare what the two texts ask for, not their words.',
  'Return at most candidateLimit candidates, ranked from most similar to least similar; rank starts at 1.',
  'similarityScore is a number from 0 to 1 describing how closely the two mean the same thing.',
  'Return an empty candidates list when nothing in the ward means the same thing.',
  'Never invent a submission identifier, never merge, hide, block or edit a submission, and never',
  'address the resident. Do not add any other field.',
].join(' ');
