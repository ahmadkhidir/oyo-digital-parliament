/**
 * The `moderation_routing` capability through the gateway (`C-081`, `C-078`, `FEAT-011`, `NFR-052`).
 *
 * Every provider answer is scripted. The suite covers the declared outcomes — `ok`, `disabled`,
 * `timeout`, `error` — the payload rule `C-081` states, the identifiers the boundary strips, the
 * closed label enum, and the deterministic fallback: an advisory label or nothing, never a partial or
 * repaired answer, and never a status change.
 */
import { describe, expect, it } from 'vitest';

import {
  createInferenceGateway,
  type CapabilityRequest,
  type InferenceConfigInput,
  type InvokeResult,
  type ModerationRoutingResult,
  moderationRoutingCapability,
} from '../../index.ts';
import {
  forbiddenFetch,
  jsonResponse,
  providerBody,
  recordingAudit,
  recordingTelemetry,
  testConfig,
} from '../../../test/support.ts';

const CORRELATION_ID = 'req_01J9Z8P4X6';
const COMMENT =
  'The tender was never advertised in this ward, so how did the contractor get chosen?';

const ENABLED: Partial<InferenceConfigInput> = {
  featureFlags: { moderation_routing: true },
};

function moderationRequest(
  payload: unknown = { commentBody: COMMENT },
  overrides: Partial<CapabilityRequest<'moderation_routing'>> = {},
): CapabilityRequest<'moderation_routing'> {
  return {
    capability: 'moderation_routing',
    caller: { component: 'discourse_service', correlationId: CORRELATION_ID },
    payload,
    ...overrides,
  };
}

interface Harness {
  readonly requests: ReturnType<typeof recordingTelemetry>['requests'];
  readonly fallbacks: ReturnType<typeof recordingTelemetry>['fallbacks'];
  readonly auditEvents: ReturnType<typeof recordingAudit>['events'];
  readonly bodies: unknown[];
  invoke(
    request: CapabilityRequest<'moderation_routing'>,
  ): Promise<InvokeResult<ModerationRoutingResult>>;
}

function harness(
  fetchImpl: typeof fetch,
  overrides: Partial<InferenceConfigInput> = ENABLED,
): Harness {
  const telemetry = recordingTelemetry();
  const audit = recordingAudit();
  const bodies: unknown[] = [];
  const wrapped = (async (url: string | URL | Request, init?: RequestInit) => {
    bodies.push(init?.body === undefined ? undefined : JSON.parse(String(init.body)));
    return fetchImpl(url, init);
  }) as typeof fetch;

  const gateway = createInferenceGateway({
    config: testConfig(overrides),
    telemetry,
    audit,
    now: () => 0,
    fetch: wrapped,
  });

  return {
    requests: telemetry.requests,
    fallbacks: telemetry.fallbacks,
    auditEvents: audit.events,
    bodies,
    invoke: (request) => gateway.invoke(request),
  };
}

function answeringProvider(output: unknown, usage = { units: 7 }): typeof fetch {
  return (async () => jsonResponse(providerBody(output, usage), 200)) as unknown as typeof fetch;
}

describe('moderation_routing through the gateway', () => {
  it('returns exactly one advisory label and a confidence, and nothing else', async () => {
    const gateway = harness(answeringProvider({ routingFlag: 'ordinary', confidence: 0.93 }));

    const result = await gateway.invoke(moderationRequest());
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.response).toMatchObject({
      capability: 'moderation_routing',
      modelVersion: 'odp-mod-test-1',
      outcome: 'ok',
      removedFields: [],
    });
    expect(result.response.result).toEqual({ routingFlag: 'ordinary', confidence: 0.93 });
    // The result carries no status, decision, hold or removal field.
    expect(Object.keys(result.response.result ?? {}).sort()).toEqual(['confidence', 'routingFlag']);
  });

  it('strips the author’s name, display name, number and member identifier before egress', async () => {
    const gateway = harness(answeringProvider({ routingFlag: 'ordinary', confidence: 0.9 }));
    const result = await gateway.invoke(
      moderationRequest({
        commentBody: COMMENT,
        fullName: 'Adebayo Ogunlesi',
        displayName: 'Adebayo O.',
        telephoneNumber: '+2348031234567',
        memberId: 'mbr_01J9Z5A1B2C3D4E5F6G7H8J9KM',
        authorId: 'mbr_01J9Z5A1B2C3D4E5F6G7H8J9KM',
      }),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.response.removedFields).toEqual([
      'authorId',
      'displayName',
      'fullName',
      'memberId',
      'telephoneNumber',
    ]);

    const sent = JSON.stringify(gateway.bodies[0]);
    expect(sent).not.toContain('Adebayo');
    expect(sent).not.toContain('2348031234567');
    expect(sent).not.toContain('mbr_');
    expect(sent).toContain('never advertised');

    const payload = (gateway.bodies[0] as { payload: Record<string, unknown> }).payload;
    expect(Object.keys(payload)).toEqual(['commentBody']);
  });

  it('refuses a comment carrying a telephone number and never dispatches', async () => {
    const gateway = harness(forbiddenFetch());
    const result = await gateway.invoke(
      moderationRequest({ commentBody: 'Call 0803 123 4567, he will tell you who was paid' }),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatchObject({
      code: 'POLICY_VIOLATION',
      cause: 'IDENTIFIER_PRESENT',
      fields: { commentBody: 'PATTERN_MISMATCH' },
    });
    expect(result.response).toBeNull();
    expect(gateway.bodies).toHaveLength(0);
    expect(gateway.auditEvents).toEqual([
      expect.objectContaining({
        kind: 'policy_violation',
        capability: 'moderation_routing',
        cause: 'IDENTIFIER_PRESENT',
        offendingFields: ['commentBody'],
      }),
    ]);
  });

  it('refuses a missing or empty comment before dispatch', async () => {
    const gateway = harness(forbiddenFetch());

    for (const payload of [{}, { commentBody: '' }, { commentBody: '   ' }]) {
      const result = await gateway.invoke(moderationRequest(payload));
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.error).toMatchObject({
        code: 'VALIDATION_FAILED',
        cause: 'PAYLOAD_INVALID',
        fields: { commentBody: 'REQUIRED' },
      });
    }

    expect(gateway.bodies).toHaveLength(0);
  });

  it('returns nothing and stays chronological when the capability is off', async () => {
    const gateway = harness(forbiddenFetch(), { featureFlags: {} });
    const result = await gateway.invoke(moderationRequest());

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatchObject({
      code: 'CAPABILITY_UNAVAILABLE',
      cause: 'CAPABILITY_DISABLED',
    });
    expect(result.response?.outcome).toBe('disabled');
    expect(result.response?.result).toBeNull();
    expect(gateway.fallbacks).toEqual([
      {
        capability: 'moderation_routing',
        reasonCode: 'CAPABILITY_DISABLED',
        correlationId: CORRELATION_ID,
      },
    ]);
    // The fallback the caller runs is named on the pinned declaration.
    expect(moderationRoutingCapability.fallback).toContain('Chronological moderation queue');
  });

  it('returns nothing on timeout rather than a guessed label', async () => {
    const abortingFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        });
      });
    }) as unknown as typeof fetch;

    const gateway = harness(abortingFetch, {
      capabilities: {
        similar_submission: {
          version: 'odp-sim-test-1',
          timeoutMs: 1500,
          costCeilingMicrosPerThousand: 50000,
        },
        ward_candidate: {
          version: 'odp-ward-test-1',
          timeoutMs: 1500,
          costCeilingMicrosPerThousand: 50000,
        },
        moderation_routing: {
          version: 'odp-mod-test-1',
          timeoutMs: 100,
          costCeilingMicrosPerThousand: 100000,
        },
        budget_line_extraction: {
          version: 'odp-budget-test-1',
          timeoutMs: 1500,
          costCeilingMicrosPerThousand: 500000,
        },
      },
      featureFlags: { moderation_routing: true },
    });

    const result = await gateway.invoke(moderationRequest());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatchObject({ code: 'CAPABILITY_UNAVAILABLE', cause: 'TIMEOUT' });
    expect(result.response?.outcome).toBe('timeout');
    expect(result.response?.result).toBeNull();
    expect(gateway.fallbacks[0]).toMatchObject({ reasonCode: 'TIMEOUT' });
  });

  it('discards an out-of-enum label or a repaired-looking answer as an error', async () => {
    const answers = [
      { routingFlag: 'critical', confidence: 0.9 },
      { routingFlag: 'ordinary', confidence: 1.4 },
      { routingFlag: 'ordinary', confidence: 0.9, reason: 'Rule 1 applies' },
      { routingFlag: 'abuse_or_threat' },
      { label: 'ordinary', confidence: 0.9 },
    ];

    for (const answer of answers) {
      const gateway = harness(answeringProvider(answer));
      const result = await gateway.invoke(moderationRequest());
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.error).toMatchObject({
        code: 'CAPABILITY_UNAVAILABLE',
        cause: 'MALFORMED_OUTPUT',
      });
      expect(result.response?.outcome).toBe('error');
      expect(result.response?.result).toBeNull();
      expect(gateway.fallbacks).toHaveLength(1);
    }
  });

  it('emits EVT-038 with the taxonomy properties and no comment text', async () => {
    const gateway = harness(answeringProvider({ routingFlag: 'spam', confidence: 0.71 }));
    await gateway.invoke(moderationRequest());

    expect(gateway.requests).toHaveLength(1);
    expect(Object.keys(gateway.requests[0] ?? {}).sort()).toEqual([
      'capability',
      'correlationId',
      'costMicros',
      'latencyMs',
      'modelVersion',
      'outcome',
    ]);
    expect(gateway.requests[0]).toMatchObject({
      capability: 'moderation_routing',
      modelVersion: 'odp-mod-test-1',
      outcome: 'ok',
      correlationId: CORRELATION_ID,
    });
    expect(JSON.stringify(gateway.requests)).not.toContain('tender');
    expect(gateway.fallbacks).toHaveLength(0);
  });
});
