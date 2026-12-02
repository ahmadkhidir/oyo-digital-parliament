/**
 * The published discussion rules (`C-073` `listRules`, `FEAT-006`).
 *
 * A rule is a published record with a code and full text, so every removal cites a rule a reader can
 * find. A retired rule is still listed: it remains readable in past removals and cannot be cited for a
 * new one (`FEAT-006`).
 */
import {
  discourseFailure,
  type DiscourseCaller,
  type DiscourseFailure,
  type Rule,
} from '../entities.ts';
import type { DiscoursePorts } from '../ports.ts';
import { requireInternalCaller } from './support.ts';

/** The `listRules` answer, or the refusal that stopped it. */
export type ListRulesResult =
  { readonly ok: true; readonly rules: readonly Rule[] } | DiscourseFailure;

/**
 * Lists every published rule, active and retired.
 *
 * @param caller - The internal caller.
 * @param deps - The rule port.
 */
export async function listRules(
  caller: DiscourseCaller,
  deps: DiscoursePorts,
): Promise<ListRulesResult> {
  const refused = requireInternalCaller(caller);
  if (refused !== null) return refused;

  try {
    return { ok: true, rules: await deps.rules.list() };
  } catch {
    return discourseFailure(
      'SERVICE_DEGRADED',
      'RULE_STORE_UNAVAILABLE',
      'The discussion rules could not be read right now.',
    );
  }
}
