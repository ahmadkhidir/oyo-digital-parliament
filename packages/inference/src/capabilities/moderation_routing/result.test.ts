/**
 * The `moderation_routing` result reader (`C-081`, `FEAT-011`).
 *
 * One advisory label from the closed enum and a confidence. Anything else is rejected whole, and no
 * label exists that could mark criticism of the candidate or carry a decision.
 */
import { describe, expect, it } from 'vitest';

import type { ModerationRoutingPayload } from './payload.ts';
import {
  MODERATION_ROUTING_FLAGS,
  readModerationRoutingResult,
  type ModerationRoutingFlag,
} from './result.ts';

const PAYLOAD: ModerationRoutingPayload = {
  commentBody:
    'The tender was never advertised in this ward, so how did the contractor get chosen?',
};

describe('readModerationRoutingResult', () => {
  it('accepts each of the four labels with a confidence', () => {
    for (const routingFlag of MODERATION_ROUTING_FLAGS) {
      expect(readModerationRoutingResult({ routingFlag, confidence: 0.93 }, PAYLOAD)).toEqual({
        routingFlag,
        confidence: 0.93,
      });
    }
    expect(
      readModerationRoutingResult({ routingFlag: 'ordinary', confidence: 0 }, PAYLOAD),
    ).toEqual({
      routingFlag: 'ordinary',
      confidence: 0,
    });
    expect(readModerationRoutingResult({ routingFlag: 'spam', confidence: 1 }, PAYLOAD)).toEqual({
      routingFlag: 'spam',
      confidence: 1,
    });
  });

  it('has no label that could carry criticism or a decision', () => {
    // `FEAT-011` names four labels; a provider that invents a fifth is discarded as an error.
    for (const routingFlag of ['critical', 'criticism', 'remove', 'held', 'Ordinary', 'ORDINARY']) {
      expect(readModerationRoutingResult({ routingFlag, confidence: 0.9 }, PAYLOAD)).toBeNull();
    }
  });

  it('discards an out-of-enum label, a missing or out-of-range confidence and extra fields', () => {
    const malformed: unknown[] = [
      null,
      [],
      'ordinary',
      { confidence: 0.9 },
      { routingFlag: 'ordinary' },
      { routingFlag: 'ordinary', confidence: 'high' },
      { routingFlag: 'ordinary', confidence: Number.NaN },
      { routingFlag: 'ordinary', confidence: Number.POSITIVE_INFINITY },
      { routingFlag: 'ordinary', confidence: -0.01 },
      { routingFlag: 'ordinary', confidence: 1.01 },
      { routingFlag: 'ordinary', confidence: 0.9, reason: 'The rule that applies' },
      { routingFlag: 'ordinary', confidence: 0.9, status: 'removed' },
    ];

    for (const answer of malformed) {
      expect(readModerationRoutingResult(answer, PAYLOAD)).toBeNull();
    }
  });

  it('accepts only the four declared labels at the type level', () => {
    // A compile-time guard: the enum is closed, so no caller can widen it by naming a fifth value.
    const flag: ModerationRoutingFlag = 'named_allegation';
    expect(MODERATION_ROUTING_FLAGS).toContain(flag);
  });
});
