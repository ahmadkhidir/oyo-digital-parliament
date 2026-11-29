/**
 * The `similar_submission` capability through the gateway (`C-079`, `C-078`, `FEAT-003`, `NFR-045`).
 *
 * Every provider answer is scripted. The suites cover the declared outcomes — `ok`, `timeout`,
 * `disabled`, `error` — the payload and result rules, the identifiers the boundary strips, and the
 * two telemetry events the gateway owns. `EVT-039` is a resident's acceptance of a suggestion, which
 * belongs to the submission form rather than to this package: nothing here can accept on their behalf.
 */
import { describe, expect, it } from 'vitest';

import {
  createInferenceGateway,
  type CapabilityRequest,
  type InferenceConfigInput,
  type InvokeResult,
  type SimilarSubmissionResult,
} from '../src/index.ts';
import {
  forbiddenFetch,
  jsonResponse,
  providerBody,
  recordingAudit,
  recordingTelemetry,
  testConfig,
} from './support.ts';

const CORRELATION_ID = 'req_01J9Z7N3W5';
const WARD = 'wrd_01J9Z5A1B2C3D4E5F6G7H8J9KM';
const FIRST = 'sub_01J9Z4P1Q2R3S4T5V6W7X8Y9ZA';
const SECOND = 'sub_01J9Z4Q2R3S4T5V6W7X8Y9ZAB';
const THIRD = 'sub_01J9Z4R3S4T5V6W7X8Y9ZABC';
const FOURTH = 'sub_01J9Z4S4T5V6W7X8Y9ZABCD';

const DRAFT =
  'The borehole at Agbowo market has been dry since March and the women selling there buy water from vendors.';

const ENABLED: Partial<InferenceConfigInput> = {
  featureFlags: { similar_submission_suggestions: true },
};

const CAPABILITY_PINS = {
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
  moderation_routing: { version: null, timeoutMs: 1500, costCeilingMicrosPerThousand: 100000 },
  budget_line_extraction: {
    version: null,
    timeoutMs: 1500,
    costCeilingMicrosPerThousand: 500000,
  },
};

function similarRequest(
  payload: unknown = {
    draftBody: DRAFT,
    wardId: WARD,
    type: 'proposal',
    pillar: 'infrastructure',
    candidateLimit: 3,
  },
  overrides: Partial<CapabilityRequest<'similar_submission'>> = {},
): CapabilityRequest<'similar_submission'> {
  return {
    capability: 'similar_submission',
    caller: { component: 'submission_service', correlationId: CORRELATION_ID },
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
    request: CapabilityRequest<'similar_submission'>,
  ): Promise<InvokeResult<SimilarSubmissionResult>>;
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

function answeringProvider(output: unknown, usage = { units: 10 }): typeof fetch {
  return (async () => jsonResponse(providerBody(output, usage), 200)) as unknown as typeof fetch;
}

describe('similar_submission through the gateway', () => {
  it('returns up to three existing submissions ranked, and nothing else', async () => {
    const gateway = harness(
      answeringProvider({
        candidates: [
          { submissionId: SECOND, similarityScore: 0.74, rank: 2 },
          { submissionId: FIRST, similarityScore: 0.91, rank: 1 },
        ],
      }),
    );

    const result = await gateway.invoke(similarRequest());
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.response).toMatchObject({
      capability: 'similar_submission',
      modelVersion: 'odp-sim-test-1',
      outcome: 'ok',
      removedFields: [],
    });
    expect(result.response.result).toEqual({
      candidates: [
        { submissionId: FIRST, similarityScore: 0.91, rank: 1 },
        { submissionId: SECOND, similarityScore: 0.74, rank: 2 },
      ],
    });
    // The result offers records; it holds no status, decision, merge or block field.
    expect(Object.keys(result.response.result ?? {})).toEqual(['candidates']);
    expect(Object.keys(result.response.result?.candidates[0] ?? {}).sort()).toEqual([
      'rank',
      'similarityScore',
      'submissionId',
    ]);
  });

  it('strips a name, a telephone number and a member identifier before egress', async () => {
    const gateway = harness(answeringProvider({ candidates: [] }));
    const result = await gateway.invoke(
      similarRequest({
        draftBody: DRAFT,
        wardId: WARD,
        type: 'proposal',
        pillar: 'infrastructure',
        candidateLimit: 3,
        fullName: 'Adebayo Ogunlesi',
        displayName: 'Adebayo O.',
        telephoneNumber: '+2348031234567',
        memberId: 'mbr_01J9Z5A1B2C3D4E5F6G7H8J9KM',
      }),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.response.removedFields).toEqual([
      'displayName',
      'fullName',
      'memberId',
      'telephoneNumber',
    ]);

    const sent = JSON.stringify(gateway.bodies[0]);
    expect(sent).not.toContain('Adebayo');
    expect(sent).not.toContain('2348031234567');
    expect(sent).not.toContain('mbr_');
    expect(sent).toContain('Agbowo market');

    // The payload is the five allow-listed fields, not the caller's object.
    const payload = (gateway.bodies[0] as { payload: Record<string, unknown> }).payload;
    expect(Object.keys(payload).sort()).toEqual([
      'candidateLimit',
      'draftBody',
      'pillar',
      'type',
      'wardId',
    ]);
  });

  it('refuses a draft carrying a telephone number and never dispatches', async () => {
    const gateway = harness(forbiddenFetch());
    const result = await gateway.invoke(
      similarRequest({
        draftBody: 'Call 0803 123 4567 about the borehole in Agbowo market',
        wardId: WARD,
        type: 'issue',
        pillar: 'infrastructure',
      }),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatchObject({
      code: 'POLICY_VIOLATION',
      cause: 'IDENTIFIER_PRESENT',
      fields: { draftBody: 'PATTERN_MISMATCH' },
    });
    expect(result.response).toBeNull();
    expect(gateway.bodies).toHaveLength(0);
    expect(gateway.auditEvents).toEqual([
      expect.objectContaining({
        kind: 'policy_violation',
        capability: 'similar_submission',
        cause: 'IDENTIFIER_PRESENT',
        offendingFields: ['draftBody'],
      }),
    ]);
  });

  it('refuses a candidate limit above three before dispatch', async () => {
    const gateway = harness(forbiddenFetch());
    const result = await gateway.invoke(
      similarRequest({
        draftBody: DRAFT,
        wardId: WARD,
        type: 'proposal',
        pillar: 'infrastructure',
        candidateLimit: 4,
      }),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatchObject({
      code: 'VALIDATION_FAILED',
      cause: 'PAYLOAD_INVALID',
      fields: { candidateLimit: 'OUT_OF_BAND' },
    });
    expect(gateway.bodies).toHaveLength(0);
  });

  it('refuses a missing draft body before dispatch', async () => {
    const gateway = harness(forbiddenFetch());
    const result = await gateway.invoke(
      similarRequest({ wardId: WARD, type: 'proposal', pillar: 'infrastructure' }),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatchObject({
      code: 'VALIDATION_FAILED',
      cause: 'PAYLOAD_INVALID',
      fields: { draftBody: 'REQUIRED' },
    });
    expect(gateway.bodies).toHaveLength(0);
  });

  it('returns nothing and names the fallback when the capability is off', async () => {
    const gateway = harness(forbiddenFetch(), { featureFlags: {} });
    const result = await gateway.invoke(similarRequest());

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
        capability: 'similar_submission',
        reasonCode: 'CAPABILITY_DISABLED',
        correlationId: CORRELATION_ID,
      },
    ]);
  });

  it('returns nothing on timeout rather than a partial list', async () => {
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
        ...CAPABILITY_PINS,
        similar_submission: {
          version: 'odp-sim-test-1',
          timeoutMs: 100,
          costCeilingMicrosPerThousand: 50000,
        },
      },
      featureFlags: { similar_submission_suggestions: true },
    });

    const result = await gateway.invoke(similarRequest());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatchObject({ code: 'CAPABILITY_UNAVAILABLE', cause: 'TIMEOUT' });
    expect(result.response?.outcome).toBe('timeout');
    expect(result.response?.result).toBeNull();
    expect(gateway.fallbacks[0]).toMatchObject({ reasonCode: 'TIMEOUT' });
  });

  it('discards an answer that does not meet the result contract', async () => {
    const answers = [
      {
        candidates: [
          { submissionId: FIRST, similarityScore: 0.9, rank: 1 },
          { submissionId: SECOND, similarityScore: 0.8, rank: 2 },
          { submissionId: THIRD, similarityScore: 0.7, rank: 3 },
          { submissionId: FOURTH, similarityScore: 0.6, rank: 4 },
        ],
      },
      { candidates: [{ submissionId: FIRST, similarityScore: 1.4, rank: 1 }] },
      { candidates: [{ submissionId: FIRST, similarityScore: 0.9, rank: 3 }] },
      { candidates: [{ submissionId: 'ODP-123456', similarityScore: 0.9, rank: 1 }] },
      { candidates: 'the borehole one' },
    ];

    for (const answer of answers) {
      const gateway = harness(answeringProvider(answer));
      const result = await gateway.invoke(similarRequest());
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.error).toMatchObject({
        code: 'CAPABILITY_UNAVAILABLE',
        cause: 'MALFORMED_OUTPUT',
      });
      expect(result.response?.result).toBeNull();
      expect(gateway.fallbacks).toHaveLength(1);
    }
  });

  it('trips the pinned spend ceiling for this capability and refuses further calls', async () => {
    const gateway = harness(answeringProvider({ candidates: [] }, { units: 1000 }), {
      capabilities: {
        ...CAPABILITY_PINS,
        similar_submission: {
          version: 'odp-sim-test-1',
          timeoutMs: 1500,
          costCeilingMicrosPerThousand: 1,
        },
      },
      featureFlags: { similar_submission_suggestions: true },
    });

    const first = await gateway.invoke(similarRequest());
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.response.costMicros).toBe(1);

    const second = await gateway.invoke(similarRequest());
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.error).toMatchObject({
      code: 'RATE_LIMITED',
      cause: 'SPEND_CEILING_REACHED',
    });
    expect(second.error.retryAfterSeconds).toBeGreaterThan(0);
    // The refused call never reached the provider.
    expect(gateway.bodies).toHaveLength(1);
  });

  it('emits EVT-038 with the taxonomy properties and no draft text', async () => {
    const gateway = harness(answeringProvider({ candidates: [] }));
    const result = await gateway.invoke(similarRequest());
    expect(result.ok).toBe(true);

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
      capability: 'similar_submission',
      modelVersion: 'odp-sim-test-1',
      outcome: 'ok',
      correlationId: CORRELATION_ID,
    });
    expect(JSON.stringify(gateway.requests)).not.toContain('Agbowo');
    expect(gateway.fallbacks).toHaveLength(0);
  });
});
