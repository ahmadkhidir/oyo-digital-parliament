/**
 * `C-014` tests: publication starts in the state `FEAT-003` declares, indexes what the search may
 * return, consumes the draft, audits once, emits `EVT-012` or `EVT-013`, and replays one answer per
 * idempotency key.
 */
import { describe, expect, it } from 'vitest';
import { publishSubmission, validatePublication } from './publish-submission.ts';
import {
  createFakeGenerationCache,
  createSubmissionHarness,
  fakeDraft,
  FAKE_NOW,
  type FakeGenerationCache,
  type SubmissionHarness,
} from '../fakes.ts';
import { ledgerOutcomeLabel } from '../../reporting/policies.ts';
import type { SubmissionCaller } from '../entities.ts';

const caller: SubmissionCaller = {
  kind: 'member',
  memberId: 'mbr_MEMBER1',
  correlationId: 'req_TEST1',
};
const member = {
  id: 'mbr_MEMBER1',
  wardId: 'wrd_AGBOWO',
  wardStatus: 'resolved' as const,
  locale: 'en-NG' as const,
};

const proposal = {
  type: 'proposal',
  body: 'The borehole at Agbowo market has been dry since March and the women selling there buy water from vendors.',
  pillar: 'infrastructure',
  locationText: 'Agbowo market, behind the express',
  locationScope: 'in_state',
  costBand: '5m_to_20m',
  responsibleAuthority: 'Ibadan North Local Government',
  containsNamedEntity: false,
};

function harness(overrides: Parameters<typeof createSubmissionHarness>[0] = {}) {
  return createSubmissionHarness({ members: [member], ...overrides });
}

/** One cached ledger read, through the family a withheld publication clears (`C-025`, `C-075`). */
function readCachedLedger(fakes: SubmissionHarness, cache: FakeGenerationCache) {
  return cache.read({
    family: 'public_ledger',
    variant: 'ledger~w~all~n~20',
    load: async () => ({
      asAt: FAKE_NOW,
      entries: fakes.submissions
        .filter((row) => row.locationScope === 'in_state')
        .map((row) => ({
          reference: row.reference,
          outcomeLabel: ledgerOutcomeLabel({
            status: row.status,
            hasDeclineDecision: false,
            liveDecisionType: null,
          }),
        })),
    }),
  });
}

describe('publishSubmission', () => {
  it('publishes an awaiting-decision submission, indexes it and audits once', async () => {
    const fakes = harness();
    const result = await publishSubmission(caller, fakes.ports, proposal);

    expect(result).toMatchObject({
      ok: true,
      submission: {
        authorId: 'mbr_MEMBER1',
        wardId: 'wrd_AGBOWO',
        wardStatus: 'resolved',
        type: 'proposal',
        status: 'awaiting_decision',
        source: 'web',
        submittedAt: '2026-11-18T09:00:00Z',
        decisionDueAt: '2026-12-09T09:00:00Z',
        ledgerEligible: true,
      },
    });
    if (!result.ok || result.queued === true) throw new Error('expected a publication');
    expect(result.submission.reference).toMatch(/^ODP-[0-9]{6}$/);
    expect(fakes.submissions).toHaveLength(1);
    expect(fakes.indexed).toEqual([result.submission.id]);
    expect(fakes.audit).toHaveLength(1);
    expect(fakes.audit[0]).toMatchObject({
      action: 'submission.published',
      reason: 'AWAITING_DECISION',
    });
    expect(fakes.analytics).toEqual([
      {
        name: 'submission_published',
        properties: {
          type: 'proposal',
          pillar: 'infrastructure',
          ward_id: 'wrd_AGBOWO',
          location_scope: 'in_state',
          source: 'web',
          has_cost_band: true,
          contains_named_entity: false,
        },
        subject: { kind: 'member', memberId: 'mbr_MEMBER1' },
        locale: 'en-NG',
      },
    ]);
  });

  it('accepts a member whose ward is unresolved', async () => {
    const fakes = createSubmissionHarness({
      members: [{ id: 'mbr_MEMBER1', wardStatus: 'unresolved' }],
    });
    const result = await publishSubmission(caller, fakes.ports, {
      ...proposal,
      locationScope: 'in_state',
    });
    expect(result).toMatchObject({
      ok: true,
      submission: { wardStatus: 'unresolved', status: 'awaiting_decision' },
    });
    // `EVT-012` requires a ward identifier; the taxonomy cannot carry an unresolved ward, so the
    // event waits for the resolution rather than being sent with an invented identifier.
    expect(fakes.analytics).toEqual([]);
  });

  it('refuses publication when the account cap is reached, and names the wait', async () => {
    const fakes = harness({ rateLimited: 'member' });
    const result = await publishSubmission(caller, fakes.ports, proposal);
    expect(result).toMatchObject({
      ok: false,
      code: 'RATE_LIMITED',
      cause: 'SUBMISSION_LIMITED',
      meta: { retryAfterSeconds: 3600 },
    });
    expect(fakes.submissions).toEqual([]);
    expect(fakes.analytics).toEqual([
      {
        name: 'submission_publish_failed',
        properties: { failure_code: 'RATE_LIMITED' },
        subject: { kind: 'member', memberId: 'mbr_MEMBER1' },
        correlationId: 'req_TEST1',
      },
    ]);
  });

  it('refuses publication when the ward cap is reached', async () => {
    const fakes = harness({ rateLimited: 'ward' });
    const result = await publishSubmission(caller, fakes.ports, proposal);
    expect(result).toMatchObject({
      ok: false,
      code: 'RATE_LIMITED',
      cause: 'WARD_SUBMISSION_LIMITED',
    });
    expect(fakes.submissions).toEqual([]);
  });

  it('refuses publication as degraded when the limiter cannot answer', async () => {
    const fakes = harness({ rateLimitUnavailable: true });
    expect(await publishSubmission(caller, fakes.ports, proposal)).toMatchObject({
      ok: false,
      code: 'SERVICE_DEGRADED',
      cause: 'RATE_LIMIT_UNAVAILABLE',
    });
    expect(fakes.submissions).toEqual([]);
  });

  it('holds a declared named person or company for legal review with no search row', async () => {
    const fakes = harness();
    const result = await publishSubmission(caller, fakes.ports, {
      ...proposal,
      containsNamedEntity: true,
    });

    expect(result).toMatchObject({
      ok: true,
      submission: { status: 'withheld', ledgerEligible: true },
    });
    if (!result.ok || result.queued === true) throw new Error('expected a publication');
    expect(result.submission.legalReviewId).toMatch(/^lrv_/);
    expect(fakes.legalReviews).toHaveLength(1);
    expect(fakes.legalReviews[0]).toMatchObject({
      publicNote: expect.stringContaining('legal review'),
    });
    expect(fakes.indexed).toEqual([]);
    expect(fakes.audit[0]).toMatchObject({ reason: 'WITHHELD' });
    expect(fakes.analytics[0]).toMatchObject({
      properties: { contains_named_entity: true },
    });
  });

  it('clears the ledger when a declared named entity withholds the submission', async () => {
    const fakes = harness();
    const result = await publishSubmission(caller, fakes.ports, {
      ...proposal,
      containsNamedEntity: true,
    });
    expect(result).toMatchObject({ ok: true, invalidated: ['public_ledger'] });
    expect(fakes.invalidations).toEqual([{ family: 'public_ledger' }]);
  });

  it('leaves the ledger alone when the submission does not start withheld', async () => {
    const awaiting = harness();
    expect((await publishSubmission(caller, awaiting.ports, proposal)).ok).toBe(true);
    expect(awaiting.invalidations).toEqual([]);

    const outOfArea = harness();
    const result = await publishSubmission(caller, outOfArea.ports, {
      ...proposal,
      locationScope: 'out_of_state',
    });
    expect(result).toMatchObject({ ok: true, invalidated: [] });
    expect(outOfArea.invalidations).toEqual([]);
  });

  it('succeeds when the cache refuses and states that nothing was invalidated', async () => {
    const fakes = harness({ cacheUnavailable: true });
    const result = await publishSubmission(caller, fakes.ports, {
      ...proposal,
      containsNamedEntity: true,
    });
    expect(result).toMatchObject({ ok: true, invalidated: [] });
    expect(fakes.invalidations).toEqual([]);
    expect(fakes.submissions).toHaveLength(1);
  });

  it('adds the withheld row on the next cached ledger read', async () => {
    const cache = createFakeGenerationCache();
    const fakes = harness({ cache: cache.invalidator });
    const before = await readCachedLedger(fakes, cache);
    expect(before.entries).toEqual([]);

    const result = await publishSubmission(caller, fakes.ports, {
      ...proposal,
      containsNamedEntity: true,
    });
    if (!result.ok || result.queued === true) throw new Error('expected a publication');

    const after = await readCachedLedger(fakes, cache);
    expect(after.entries).toEqual([
      { reference: result.submission.reference, outcomeLabel: 'withheld' },
    ]);
    // The copy still carries the instant its figures are true at (`C-025`).
    expect(after.asAt).toBe(FAKE_NOW);
  });

  it('records a location outside Oyo State as out of area and out of the ledger', async () => {
    const fakes = harness();
    const result = await publishSubmission(caller, fakes.ports, {
      ...proposal,
      locationScope: 'out_of_state',
    });
    expect(result).toMatchObject({
      ok: true,
      submission: { status: 'out_of_area', ledgerEligible: false },
    });
    expect(fakes.indexed).toEqual([]);
    expect(fakes.audit[0]).toMatchObject({ reason: 'OUT_OF_AREA' });
  });

  it('consumes the draft it publishes', async () => {
    const fakes = harness({
      drafts: [fakeDraft({ id: 'sdr_DRAFT1', authorId: 'mbr_MEMBER1' })],
    });
    const result = await publishSubmission(caller, fakes.ports, {
      ...proposal,
      draftId: 'sdr_DRAFT1',
    });
    expect(result.ok).toBe(true);
    expect(fakes.drafts).toEqual([]);
  });

  it('names every missing proposal field and emits EVT-013 with its code', async () => {
    const fakes = harness();
    const result = await publishSubmission(caller, fakes.ports, {
      ...proposal,
      costBand: null,
      responsibleAuthority: null,
    });

    expect(result).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { costBand: 'REQUIRED', responsibleAuthority: 'REQUIRED' },
    });
    expect(fakes.submissions).toEqual([]);
    expect(fakes.analytics).toEqual([
      {
        name: 'submission_publish_failed',
        properties: { failure_code: 'VALIDATION_FAILED' },
        subject: { kind: 'member', memberId: 'mbr_MEMBER1' },
        correlationId: 'req_TEST1',
      },
    ]);
  });

  it('emits EVT-013 once when the transport validates an incomplete publication', async () => {
    const fakes = harness();
    const failure = await validatePublication(caller, fakes.ports, {
      ...proposal,
      costBand: null,
    });

    expect(failure).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      fields: { costBand: 'REQUIRED' },
    });
    expect(fakes.submissions).toEqual([]);
    expect(fakes.analytics).toEqual([
      {
        name: 'submission_publish_failed',
        properties: { failure_code: 'VALIDATION_FAILED' },
        subject: { kind: 'member', memberId: 'mbr_MEMBER1' },
        correlationId: 'req_TEST1',
      },
    ]);
  });

  it('returns no refusal and emits nothing when the publication fields are complete', async () => {
    const fakes = harness();
    await expect(validatePublication(caller, fakes.ports, proposal)).resolves.toBeNull();
    expect(fakes.analytics).toEqual([]);
  });

  it('refuses the write when the audit append fails', async () => {
    const fakes = harness({ auditUnavailable: true });
    const result = await publishSubmission(caller, fakes.ports, proposal);
    expect(result).toMatchObject({
      ok: false,
      code: 'SERVICE_DEGRADED',
      cause: 'AUDIT_APPEND_FAILED',
    });
  });

  it('durably queues the publication when the primary store refuses it', async () => {
    const fakes = harness({ storeUnavailable: true });
    const result = await publishSubmission(caller, fakes.ports, proposal);
    expect(result).toEqual({
      ok: true,
      queued: true,
      queuedWriteId: 'qwr_0001',
      acceptedAt: '2026-11-18T09:00:00Z',
      replayBy: '2026-12-18T09:00:00Z',
      durable: true,
    });
    expect(fakes.queued).toEqual([
      { kind: 'submission.publish', idempotencyKey: expect.any(String) },
    ]);
  });

  it('replays the recorded publication for the same key and payload', async () => {
    const fakes = harness();
    const input = { ...proposal, idempotencyKey: '44444444-4444-4444-8444-444444444444' };
    const first = await publishSubmission(caller, fakes.ports, input);
    const second = await publishSubmission(caller, fakes.ports, input);
    expect(second).toEqual(first);
    expect(fakes.submissions).toHaveLength(1);
    expect(fakes.audit).toHaveLength(1);
  });

  it('refuses a key reused with a different payload', async () => {
    const fakes = harness();
    const key = '55555555-5555-4555-8555-555555555555';
    await publishSubmission(caller, fakes.ports, { ...proposal, idempotencyKey: key });
    const second = await publishSubmission(caller, fakes.ports, {
      ...proposal,
      pillar: 'health',
      idempotencyKey: key,
    });
    expect(second).toMatchObject({
      ok: false,
      code: 'VALIDATION_FAILED',
      cause: 'IDEMPOTENCY_KEY_REUSED',
    });
  });

  it('refuses a draft owned by another member', async () => {
    const fakes = harness({
      drafts: [fakeDraft({ id: 'sdr_OTHER', authorId: 'mbr_MEMBER2' })],
    });
    expect(
      await publishSubmission(caller, fakes.ports, { ...proposal, draftId: 'sdr_OTHER' }),
    ).toMatchObject({ ok: false, code: 'FORBIDDEN_ROLE' });
  });

  it('requires a member session', async () => {
    const fakes = harness();
    const signedOut: SubmissionCaller = { kind: 'public' };
    expect(await publishSubmission(signedOut, fakes.ports, proposal)).toMatchObject({
      ok: false,
      code: 'UNAUTHENTICATED',
      meta: { recoveryPath: '/sign-in' },
    });
  });
});
