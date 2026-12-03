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
import { fakeAttachmentRecord } from '../../attachment/fakes.ts';
import type { AttachmentRecord } from '../../attachment/entities.ts';
import { LEGAL_NAMED_ENTITY_REASON, LEGAL_SCAN_HELD_REASON } from '../../legal/policies.ts';
import type { SubmissionCaller } from '../entities.ts';
import type { SubmissionAttachmentPort, SubmissionPorts } from '../ports.ts';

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

// `C-014`, `FEAT-015`: the attachment gate and scan-held path live in publication itself (`C-058`).

const DRAFT_ID = 'sdr_DRAFT1';
const ATTACHMENT_ID = 'att_AAAA1';
const draftAuthor = { kind: 'draft' as const, draftId: DRAFT_ID, authorId: member.id, status: 'draft' as const };

function heldAttachment(overrides: Partial<Parameters<typeof fakeAttachmentRecord>[0]> = {}): AttachmentRecord {
  return fakeAttachmentRecord({
    id: ATTACHMENT_ID,
    parent: draftAuthor,
    altText: 'A flooded road in Agbowo',
    scanState: 'clean',
    ...overrides,
  });
}

interface AttachmentRig {
  readonly ports: SubmissionPorts;
  readonly adopted: { draftId: string; submissionId: string }[];
  readonly openedLegal: { reason: string; publicNote: string; submissionId: string }[];
}

/** A submission harness whose draft holds `held`, with an attachment port and a captured legal case. */
function attachmentRig(held: readonly AttachmentRecord[], fakes: SubmissionHarness): AttachmentRig {
  const adopted: { draftId: string; submissionId: string }[] = [];
  const openedLegal: { reason: string; publicNote: string; submissionId: string }[] = [];
  const attachments: SubmissionAttachmentPort = {
    async listForDraft(draftId) {
      return held.filter((row) => row.parent.kind === 'draft' && row.parent.draftId === draftId);
    },
    async adoptForSubmission(input) {
      adopted.push({ draftId: input.draftId, submissionId: input.submissionId });
      return held.map((row) => row.attachment.id);
    },
  };
  const ports: SubmissionPorts = {
    ...fakes.ports,
    attachments,
    legalHolds: {
      async findOpenForSubmission() {
        return null;
      },
      async openForDeclaration(input) {
        openedLegal.push({ reason: input.reason, publicNote: input.publicNote, submissionId: input.submissionId });
        return input.reviewId;
      },
    },
  };
  return { ports, adopted, openedLegal };
}

describe('publishSubmission attachment gate (C-014, FEAT-015)', () => {
  const base = {
    type: 'issue',
    body: proposal.body,
    pillar: proposal.pillar,
    locationText: proposal.locationText,
    locationScope: proposal.locationScope,
    containsNamedEntity: false,
    draftId: DRAFT_ID,
  };

  it('refuses an undescribed attachment and publishes nothing', async () => {
    const fakes = harness({ drafts: [fakeDraft({ id: DRAFT_ID, authorId: member.id })] });
    const { attachment } = heldAttachment();
    const undescribed = { ...attachment };
    delete undescribed.altText;
    const rig = attachmentRig([{ ...heldAttachment(), attachment: undescribed }], fakes);
    const result = await publishSubmission(caller, rig.ports, { ...base, attachmentIds: [ATTACHMENT_ID] });
    expect(result).toMatchObject({ ok: false, code: 'VALIDATION_FAILED', fields: { 'attachments[0].altText': 'REQUIRED' } });
    expect(fakes.submissions).toHaveLength(0);
    expect(rig.adopted).toHaveLength(0);
  });

  it('refuses an unprocessed attachment', async () => {
    const fakes = harness({ drafts: [fakeDraft({ id: DRAFT_ID, authorId: member.id })] });
    const rig = attachmentRig([heldAttachment({ processingState: 'processing' })], fakes);
    const result = await publishSubmission(caller, rig.ports, { ...base, attachmentIds: [ATTACHMENT_ID] });
    expect(result).toMatchObject({ ok: false, code: 'POLICY_VIOLATION', cause: 'ATTACHMENT_PROCESSING' });
    expect(fakes.submissions).toHaveLength(0);
  });

  it('refuses an unscanned attachment', async () => {
    const fakes = harness({ drafts: [fakeDraft({ id: DRAFT_ID, authorId: member.id })] });
    const rig = attachmentRig([heldAttachment({ scanState: 'pending' })], fakes);
    const result = await publishSubmission(caller, rig.ports, { ...base, attachmentIds: [ATTACHMENT_ID] });
    expect(result).toMatchObject({ ok: false, code: 'POLICY_VIOLATION', cause: 'ATTACHMENT_SCAN_PENDING' });
    expect(fakes.submissions).toHaveLength(0);
  });

  it('refuses an attachment the request omits', async () => {
    const fakes = harness({ drafts: [fakeDraft({ id: DRAFT_ID, authorId: member.id })] });
    const rig = attachmentRig([heldAttachment()], fakes);
    const result = await publishSubmission(caller, rig.ports, { ...base, attachmentIds: [] });
    expect(result).toMatchObject({ ok: false, code: 'POLICY_VIOLATION', cause: 'ATTACHMENT_OMITTED' });
    expect(fakes.submissions).toHaveLength(0);
  });

  it('refuses an attachment that is not held by this draft', async () => {
    const fakes = harness({ drafts: [fakeDraft({ id: DRAFT_ID, authorId: member.id })] });
    const rig = attachmentRig([heldAttachment()], fakes);
    const result = await publishSubmission(caller, rig.ports, { ...base, attachmentIds: ['att_BBBB2'] });
    expect(result).toMatchObject({ ok: false, code: 'POLICY_VIOLATION', cause: 'ATTACHMENT_NOT_OWNED' });
    expect(fakes.submissions).toHaveLength(0);
  });

  it('adopts the draft media into the submission in the same transaction and discards the draft', async () => {
    const fakes = harness({ drafts: [fakeDraft({ id: DRAFT_ID, authorId: member.id })] });
    const rig = attachmentRig([heldAttachment()], fakes);
    const result = await publishSubmission(caller, rig.ports, { ...base, attachmentIds: [ATTACHMENT_ID] });
    expect(result).toMatchObject({ ok: true, submission: { status: 'awaiting_decision' } });
    if (!result.ok || result.queued === true) throw new Error('expected a publication');
    expect(rig.adopted).toEqual([{ draftId: DRAFT_ID, submissionId: result.submission.id }]);
    expect(fakes.drafts.find((draft) => draft.id === DRAFT_ID)).toBeUndefined();
  });

  it('a scan-held attachment creates a withheld submission on its own scan-held path, containsNamedEntity untouched', async () => {
    const fakes = harness({ drafts: [fakeDraft({ id: DRAFT_ID, authorId: member.id })] });
    const rig = attachmentRig([heldAttachment({ scanState: 'held' })], fakes);
    const result = await publishSubmission(caller, rig.ports, { ...base, attachmentIds: [ATTACHMENT_ID] });
    expect(result).toMatchObject({ ok: true, submission: { status: 'withheld', ledgerEligible: true } });
    if (!result.ok || result.queued === true) throw new Error('expected a publication');
    expect(result.submission.legalReviewId).toBeDefined();
    const submission = fakes.submissions.find((row) => row.id === result.submission.id);
    expect(submission?.containsNamedEntity).toBe(false);
    expect(submission?.status).toBe('withheld');
    // the scan-held case carries its own accurate reason, not an author named-entity declaration
    expect(rig.openedLegal).toHaveLength(1);
    expect(rig.openedLegal[0]?.reason).toBe(LEGAL_SCAN_HELD_REASON);
    expect(rig.openedLegal[0]?.reason).not.toBe(LEGAL_NAMED_ENTITY_REASON);
    // the scan-held media is still adopted; nothing stays public before a reviewer decides
    expect(rig.adopted).toEqual([{ draftId: DRAFT_ID, submissionId: result.submission.id }]);
    expect(fakes.indexed).not.toContain(result.submission.id);
  });

  it('the named-entity path is untouched: containsNamedEntity opens its own named-entity case', async () => {
    const fakes = harness();
    const rig = attachmentRig([], fakes);
    const result = await publishSubmission(caller, rig.ports, { ...proposal, containsNamedEntity: true });
    expect(result).toMatchObject({ ok: true, submission: { status: 'withheld' } });
    if (!result.ok || result.queued === true) throw new Error('expected a publication');
    const submission = fakes.submissions.find((row) => row.id === result.submission.id);
    expect(submission?.containsNamedEntity).toBe(true);
    expect(rig.openedLegal).toHaveLength(1);
    expect(rig.openedLegal[0]?.reason).toBe(LEGAL_NAMED_ENTITY_REASON);
  });
});
