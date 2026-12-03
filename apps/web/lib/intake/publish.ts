/**
 * `recordAssistedIntake` — the `C-058` server-action use case (`FEAT-004`, `FEAT-015`, `FEAT-001`,
 * `FEAT-003`, `EVT-018`, `EVT-019`, `screens/14-assisted-intake.md`).
 *
 * Records the resident's separately recorded consent, creates an organiser-attested Member when no
 * account exists or attaches to the one that does, and publishes the Submission with `recorderId`
 * set (the resident is author, the organiser is recorder). Beyond forty submissions for one ward in
 * one day the submission is held as a `SubmissionDraft` `status:"held_for_review"` with no public
 * reference. Captures are uploaded through `C-094` first and named here by `attachmentIds`; each named
 * attachment must belong to the named draft, be processed and scanned, and carry the description its
 * kind requires. A scan match publishes the whole submission withheld with a `legalReviewId`. A
 * capture still queued/processing/unscanned refuses; the draft keeps the capture and every
 * description. `C-001` `WRITE_QUEUED` is not used here; the durable on-device queue is `C-059`.
 *
 * Idempotent on `clientRecordId`: a replay returns the recorded answer and creates nothing twice.
 */
import {
  appendAuditEvent,
  attachmentPublicationGate,
  draftExpiresAt,
  gateItemsOf,
  initialSubmissionStatus,
  isDraftExpired,
  LEGAL_HELD_NOTE,
  LEGAL_NAMED_ENTITY_REASON,
  LEGAL_SCAN_HELD_NOTE,
  LEGAL_SCAN_HELD_REASON,
  readBody,
  readContainsNamedEntity,
  readCostBand,
  readLocationScope,
  readLocationText,
  readPillar,
  readResponsibleAuthority,
  readSubmissionType,
  toIsoSeconds,
  type AttachmentRecord,
  type NewSubmission,
  type SubmissionDraft,
  type SubmissionFailure,
  type SubmissionFieldReason,
} from '@odp/domain';
import { memberRefusal, readResident, resolveIntakeMember } from './member';
import { policyViolation, serviceDegraded, validationFailed, wardNotAuthorised, notFound } from './failure';
import { consumeAssistedAllowance } from './allowance';
import type { IntakePorts } from './ports';
import {
  ASSISTED_ALLOWANCE_HELD_REASON,
  type IntakeConsent,
  type IntakeSubmissionFields,
  type RecordAssistedIntakeInput,
  type RecordAssistedIntakeResult,
} from './types';

/** Who is recording. A satisfied `ward_organiser` staff session (`C-092`, `C-058`). */
export interface IntakeCaller {
  readonly kind: 'staff';
  readonly staffId: string;
  readonly role: string;
  readonly secondFactorSatisfied: boolean;
  /** Ward ids the organiser holds; recording for another ward is refused. */
  readonly authorisedWardIds: readonly string[];
  readonly correlationId?: string;
}

/** The ward name for the reference slip; `null` when it cannot be read. */
export type WardNameReader = (wardId: string) => Promise<string | null>;

const WARD_NAME_FALLBACK = 'your ward';

/** `C-001` instant check. */
function isIsoSeconds(value: string): boolean {
  return /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$/.test(value);
}

/** Reads + validates `C-058` consent. Consent cannot be skipped. */
function readConsent(raw: IntakeConsent): { readonly ok: boolean; readonly recordedAt: string } {
  const granted = raw?.granted === true;
  const purpose = raw?.purpose === 'assisted_recording';
  const recordedAt = typeof raw?.recordedAt === 'string' ? raw.recordedAt : '';
  return { ok: granted && purpose && isIsoSeconds(recordedAt), recordedAt };
}

/** A validated `C-014` submission. */
export interface ValidatedSubmission {
  readonly type: 'issue' | 'proposal';
  readonly body: string;
  readonly pillar: string;
  readonly locationText: string;
  readonly locationScope: 'in_state' | 'out_of_state';
  readonly costBand?: string;
  readonly responsibleAuthority?: string;
  readonly containsNamedEntity: boolean;
  readonly submittedAt: string;
}

/** Reads + validates `C-014` submission fields; names every missing requirement. */
function readSubmissionFields(
  raw: IntakeSubmissionFields,
  wardId: string,
): { readonly ok: true; readonly value: ValidatedSubmission } | { readonly ok: false; readonly fields: Readonly<Record<string, SubmissionFieldReason>> } {
  const fields: Record<string, SubmissionFieldReason> = {};
  const type = readSubmissionType(raw?.type);
  if (!type.ok) fields[type.field] = type.reason;
  const proposal = type.ok && type.value === 'proposal';
  const body = readBody(raw?.body, { enforceMinimum: true });
  if (!body.ok) fields[body.field] = body.reason;
  const pillar = readPillar(raw?.pillar);
  if (!pillar.ok) fields[pillar.field] = pillar.reason;
  const location = readLocationText(raw?.locationText, { required: true });
  if (!location.ok) fields[location.field] = location.reason;
  const scope = readLocationScope(raw?.locationScope);
  if (!scope.ok) fields[scope.field] = scope.reason;
  const band = readCostBand(raw?.costBand ?? null, { required: proposal });
  if (!band.ok) fields[band.field] = band.reason;
  const authority = readResponsibleAuthority(raw?.responsibleAuthority ?? null, { required: proposal });
  if (!authority.ok) fields[authority.field] = authority.reason;
  const named = readContainsNamedEntity(raw?.containsNamedEntity ?? false);
  if (!named.ok) fields[named.field] = named.reason;
  if (wardId.length === 0) fields['wardId'] = 'REQUIRED';
  if (Object.keys(fields).length > 0) return { ok: false, fields };
  if (!type.ok || !body.ok || !pillar.ok || !location.ok || !scope.ok || !named.ok) return { ok: false, fields };
  return {
    ok: true,
    value: {
      type: type.value,
      body: body.value,
      pillar: pillar.ok ? pillar.value : 'infrastructure',
      locationText: location.ok && location.value !== undefined ? location.value : '',
      locationScope: scope.ok ? scope.value : 'in_state',
      ...(band.ok && band.value !== undefined ? { costBand: band.value } : {}),
      ...(authority.ok && typeof authority.value === 'string' && authority.value.length > 0 ? { responsibleAuthority: authority.value } : {}),
      containsNamedEntity: named.ok ? named.value : false,
      submittedAt: typeof raw?.submittedAt === 'string' && isIsoSeconds(raw.submittedAt) ? raw.submittedAt : toIsoSeconds(new Date(0)),
    },
  };
}

/** A stable `C-001` replay fingerprint for one intake. */
function intakeFingerprint(input: RecordAssistedIntakeInput): string {
  return JSON.stringify({
    clientRecordId: input.clientRecordId,
    resident: {
      fullName: input.resident.fullName,
      telephoneNumber: input.resident.telephoneNumber,
      displayName: input.resident.displayName,
      locale: input.resident.locale,
      memberId: input.resident.memberId,
      declaredAge: input.resident.declaredAge,
    },
    consent: input.consent,
    submission: input.submission,
    draftId: input.draftId ?? null,
    attachmentIds: input.attachmentIds ?? null,
  });
}

/** A simple deterministic hash (no ambient crypto; `C-001` replay compares strings). */
function fingerprintHash(value: string): string {
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

/**
 * Runs the `C-058` publication.
 *
 * @param caller - The satisfied ward-organiser staff session.
 * @param deps - The intake ports.
 * @param input - The `C-058` request.
 * @param readWardName - Resolves a ward's name for the reference slip.
 */
export async function recordAssistedIntake(
  caller: IntakeCaller,
  deps: IntakePorts,
  input: RecordAssistedIntakeInput,
  readWardName: WardNameReader,
): Promise<RecordAssistedIntakeResult> {
  // Auth (`C-092`, `C-058`): a satisfied ward_organiser; every other role is refused.
  if (caller.kind !== 'staff' || caller.role !== 'ward_organiser') {
    return { ok: false, code: 'FORBIDDEN_ROLE', cause: 'WARD_ORGANISER_REQUIRED', message: 'Assisted intake needs a ward organiser.', fields: {} };
  }
  if (!caller.secondFactorSatisfied) {
    return { ok: false, code: 'FORBIDDEN_ROLE', cause: 'SECOND_FACTOR_REQUIRED', message: 'Second factor is not satisfied.', fields: {} };
  }

  // `clientRecordId` is the organiser's own intake item id; required.
  if (typeof input.clientRecordId !== 'string' || input.clientRecordId.trim().length === 0) {
    return validationFailed('INTAKE_INVALID', 'The intake item has no identifier.', { clientRecordId: 'REQUIRED' });
  }

  // Consent is the condition of the record and cannot be skipped (`FEAT-004`, `C-058`).
  const consent = readConsent(input.consent);
  if (!consent.ok) {
    return policyViolation('CONSENT_NOT_RECORDED', 'The resident’s assisted-recording consent must be recorded before publication. The statement must be read again.');
  }

  // Ward authorisation (`C-058`, `FEAT-004`): only a ward the organiser holds; name the correct one.
  const wardId = typeof input.submission?.wardId === 'string' ? input.submission.wardId : '';
  if (wardId.length === 0) {
    return validationFailed('INTAKE_INVALID', 'The intake names no ward.', { 'submission.wardId': 'REQUIRED' });
  }
  if (!caller.authorisedWardIds.includes(wardId)) {
    return wardNotAuthorised(caller.authorisedWardIds);
  }

  // Resident (`C-058`); a resident who gives no number cannot be recorded.
  const resident = readResident(input.resident);
  if (!resident.ok) {
    if (resident.fields['resident.telephoneNumber'] === 'REQUIRED' || resident.fields['resident.telephoneNumber'] === 'PATTERN_MISMATCH') {
      // The call keeps an unpublished draft instead of publishing; no member can be created without a number.
      return policyViolation('TELEPHONE_NUMBER_REQUIRED', 'A resident who gives no number cannot be recorded. The draft is kept unpublished so it can be completed later.', resident.fields as Record<string, import('@odp/domain').SubmissionFieldReason>);
    }
    return validationFailed('INTAKE_INVALID', 'Check the resident’s details.', resident.fields as Record<string, import('@odp/domain').SubmissionFieldReason>);
  }

  // Submission (`C-014`); proposal requires cost band + authority.
  const submission = readSubmissionFields(input.submission, wardId);
  if (!submission.ok) {
    return validationFailed('SUBMISSION_PUBLICATION_INVALID', 'Check the highlighted fields before recording.', submission.fields);
  }

  // `C-001` idempotent replay on `clientRecordId` (`C-058`, `C-072`, `C-059`).
  const fingerprint = fingerprintHash(intakeFingerprint(input));
  const replayKey = `assisted-intake:${caller.staffId}:${input.clientRecordId}`;
  let recorded: { readonly fingerprint: string; readonly result: unknown } | null = null;
  try {
    recorded = await deps.idempotency.read(replayKey);
  } catch {
    return serviceDegraded('IDEMPOTENCY_STORE_UNAVAILABLE', 'The intake could not be checked. Try again in a moment.');
  }
  if (recorded !== null) {
    if (recorded.fingerprint !== fingerprint) {
      return { ok: false, code: 'CONFLICT_ALREADY_DECIDED', cause: 'REUSED_WITH_DIFFERENT_PAYLOAD', message: 'This intake item already recorded a different submission.', fields: {} };
    }
    return recorded.result as RecordAssistedIntakeResult;
  }

  const now = toIsoSeconds(deps.clock.now());
  const submittedAt = submission.value.submittedAt === toIsoSeconds(new Date(0)) ? now : submission.value.submittedAt;

  // Resident identity (`FEAT-001`, `C-058`, `C-095`).
  const resolved = await resolveIntakeMember(
    deps.members,
    deps.identifiers,
    deps.clock,
    resident.value,
    wardId,
    { staffId: caller.staffId },
  );
  if ('refused' in resolved) return memberRefusal(resolved.refused);
  const member = resolved.member;

  // Draft + attachments (`C-095`, `C-094`, `C-058`).
  const draftId = typeof input.draftId === 'string' && input.draftId.length > 0 ? input.draftId : null;
  let scanHeld = false;
  let adoptedAttachments: readonly AttachmentRecord[] = [];
  const attachmentIds: string[] = [];
  if (draftId !== null) {
    let draft: SubmissionDraft | null;
    try {
      draft = await deps.drafts.findById(draftId);
    } catch {
      return serviceDegraded('DRAFT_STORE_UNAVAILABLE', 'The draft could not be read, so nothing was published.');
    }
    if (draft === null) return notFound('DRAFT_NOT_FOUND', 'That draft is no longer available.');
    if (draft.authorId !== undefined && draft.authorId !== null && draft.authorId !== member.id) return { ok: false, code: 'POLICY_VIOLATION', cause: 'ATTACHMENT_NOT_OWNED', message: 'An attachment belongs to another draft.', fields: {} };
    if (isDraftExpired(draft.expiresAt, now)) return notFound('DRAFT_EXPIRED', 'That draft is no longer available.');
    if ((draft.wardId ?? wardId) !== wardId) return wardNotAuthorised(caller.authorisedWardIds);

    let held: readonly AttachmentRecord[];
    try {
      held = await deps.attachments.listForDraft(draftId);
    } catch {
      return serviceDegraded('ATTACHMENT_STORE_UNAVAILABLE', 'The attachments could not be read, so nothing was published.');
    }
    // `C-058`: `attachmentIds` is required and must name every attachment the draft holds.
    const named = input.attachmentIds;
    if (named === undefined || named === null) {
      return validationFailed('SUBMISSION_PUBLICATION_INVALID', 'Name every capture the draft holds.', { attachmentIds: 'REQUIRED' });
    }
    const requested = [...named];
    if (held.length > 0 && requested.length === 0) {
      return { ok: false, code: 'POLICY_VIOLATION', cause: 'ATTACHMENT_OMITTED', message: 'The draft holds a capture the request does not name.', fields: {} };
    }
    const gate = attachmentPublicationGate({
      draftId,
      heldByDraft: gateItemsOf(held.map((row) => ({ ...row, draftId: row.attachment.draftId ?? draftId }))),
      named: gateItemsOf(held.map((row) => ({ ...row, draftId: row.attachment.draftId ?? draftId }))),
      requestedIds: requested,
    });
    if (!gate.ok) return attachmentGateRefusal(gate);
    scanHeld = gate.release.publication === 'withheld';
    adoptedAttachments = held;
    attachmentIds.push(...requested);
  } else if (input.attachmentIds !== undefined && input.attachmentIds !== null && input.attachmentIds.length > 0) {
    // Captures named without a draft cannot be verified.
    return { ok: false, code: 'POLICY_VIOLATION', cause: 'ATTACHMENT_NOT_OWNED', message: 'An attachment belongs to another draft.', fields: {} };
  }

  // Assisted allowance (`FEAT-004`, `C-058`): beyond forty for one ward in a day → held draft.
  let allowance;
  try {
    allowance = await consumeAssistedAllowance({ cache: deps.cache, clock: deps.clock }, wardId);
  } catch {
    return serviceDegraded('ALLOWANCE_STORE_UNAVAILABLE', 'The allowance could not be checked. Try again in a moment.');
  }

  // Record consent separately (`FEAT-004`, `C-058`, `C-034`).
  const consentId = deps.identifiers.next('cns');
  try {
    await deps.consents.create({
      id: consentId,
      memberId: member.id,
      purpose: 'assisted_recording',
      granted: true,
      recordedAt: isIsoSeconds(consent.recordedAt) ? consent.recordedAt : now,
    });
  } catch {
    return serviceDegraded('CONSENT_STORE_UNAVAILABLE', 'The consent could not be recorded, so nothing was published.');
  }

  if (!allowance.allowed) {
    // Beyond forty: hold the draft for review; no public reference is issued. Captures stay with it.
    const draftIdForHeld = draftId ?? deps.identifiers.next('sdr');
    const held: SubmissionDraft = {
      id: draftIdForHeld,
      authorId: member.id,
      recorderId: caller.staffId,
      wardId,
      wardStatus: 'resolved',
      type: submission.value.type,
      body: submission.value.body,
      pillar: submission.value.pillar as NonNullable<SubmissionDraft['pillar']>,
      locationText: submission.value.locationText,
      locationScope: submission.value.locationScope,
      ...(submission.value.costBand === undefined ? {} : { costBand: submission.value.costBand as NonNullable<SubmissionDraft['costBand']> }),
      ...(submission.value.responsibleAuthority === undefined ? {} : { responsibleAuthority: submission.value.responsibleAuthority }),
      containsNamedEntity: submission.value.containsNamedEntity,
      status: 'held_for_review',
      heldReason: ASSISTED_ALLOWANCE_HELD_REASON,
      createdAt: now,
      updatedAt: now,
      expiresAt: draftExpiresAt(now),
    };
    try {
      if (draftId === null) await deps.drafts.create(held);
      else await deps.drafts.update(held);
    } catch {
      return serviceDegraded('DRAFT_STORE_UNAVAILABLE', 'The held draft could not be saved. Try again in a moment.');
    }
    const result: RecordAssistedIntakeResult = {
      ok: true,
      data: {
        held: true,
        submissionDraft: {
          id: held.id,
          status: 'held_for_review',
          heldReason: ASSISTED_ALLOWANCE_HELD_REASON,
          expiresAt: held.expiresAt,
          attachmentIds: [...attachmentIds],
        },
        referenceIssued: false,
      },
    };
    await appendAuditEvent(
      { store: deps.audit, identifiers: deps.identifiers },
      { actorId: caller.staffId, actorRole: 'ward_organiser', action: 'assisted_intake.held', entityType: 'SubmissionDraft', entityId: held.id, reason: 'ASSISTED_ALLOWANCE_EXCEEDED', occurredAt: now, ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }) },
    );
    // `EVT-019` `assisted_intake_held`; a telemetry failure never fails the write (`C-089`).
    try { await deps.telemetry.emit('assisted_intake_held', { held_reason: ASSISTED_ALLOWANCE_HELD_REASON }); } catch { /* analytics never fails the write */ }
    await recordReplay(deps, replayKey, fingerprint, result, now);
    return result;
  }

  // Publish (`C-014`, `C-058`). `recorderId` = organiser; author = resident.
  const containsNamedEntity = submission.value.containsNamedEntity;
  const locationScope = submission.value.locationScope;
  const status = scanHeld ? 'withheld' : initialSubmissionStatus({ containsNamedEntity, locationScope });

  const candidate: NewSubmission = {
    id: deps.identifiers.next('sub'),
    authorId: member.id,
    recorderId: caller.staffId,
    wardId,
    wardStatus: 'resolved',
    type: submission.value.type,
    body: submission.value.body,
    pillar: submission.value.pillar as NonNullable<NewSubmission['pillar']>,
    locationText: submission.value.locationText,
    locationScope,
    ...(submission.value.costBand === undefined ? {} : { costBand: submission.value.costBand as NonNullable<NewSubmission['costBand']> }),
    ...(submission.value.responsibleAuthority === undefined ? {} : { responsibleAuthority: submission.value.responsibleAuthority }),
    status,
    containsNamedEntity,
    source: 'assisted_intake',
    submittedAt,
  };

  let created;
  let legalReviewId: string | undefined;
  try {
    created = await deps.submissions.create(candidate);
    if (status === 'withheld') {
      legalReviewId = await deps.legalHolds.openForDeclaration({
        reviewId: deps.identifiers.next('lrv'),
        submissionId: created.id,
        requestedById: member.id,
        reason: scanHeld ? LEGAL_SCAN_HELD_REASON : LEGAL_NAMED_ENTITY_REASON,
        publicNote: scanHeld ? LEGAL_SCAN_HELD_NOTE : LEGAL_HELD_NOTE,
        requestedAt: submittedAt,
      });
    }
    if (status === 'awaiting_decision') {
      await deps.search.indexPublished(created, now);
    }
    if (draftId !== null) {
      await deps.attachments.adoptForSubmission({ draftId, submissionId: created.id });
      await deps.drafts.discard(draftId);
    }
  } catch {
    return serviceDegraded('PRIMARY_WRITE_UNAVAILABLE', 'The submission could not be recorded. Try again in a moment.');
  }

  const audit = await appendAuditEvent(
    { store: deps.audit, identifiers: deps.identifiers },
    { actorId: caller.staffId, actorRole: 'ward_organiser', action: 'submission.published', entityType: 'Submission', entityId: created.id, reason: status.toUpperCase(), occurredAt: now, ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }) },
  );
  if (!audit.ok) return serviceDegraded('AUDIT_UNAVAILABLE', 'The change could not be recorded.');

  // Cache invalidation (`C-075`); a refusal never fails the publication.
  try {
    await deps.cacheInvalidation.invalidate({ family: 'public_ledger' });
  } catch { /* pre-warm clears it next pass */ }

  // `submission_published` (`EVT-012`) + `assisted_intake_recorded` (`EVT-018`). A telemetry failure never fails the write.
  try {
    await deps.telemetry.emit('submission_published', {
      type: created.type,
      pillar: created.pillar,
      ward_id: created.wardId ?? wardId,
      location_scope: created.locationScope,
      source: 'assisted_intake',
      has_cost_band: created.costBand !== undefined,
      contains_named_entity: created.containsNamedEntity,
    });
  } catch { /* analytics never fails the write */ }
  try { await deps.telemetry.emit('assisted_intake_recorded', { ward_id: wardId, offline_replay: false }); } catch { /* analytics never fails the write */ }

  const wardName = (await readWardName(wardId).catch(() => null)) ?? WARD_NAME_FALLBACK;
  const result: RecordAssistedIntakeResult = {
    ok: true,
    data: {
      submission: {
        id: created.id,
        reference: created.reference,
        authorId: created.authorId,
        recorderId: caller.staffId,
        wardId,
        status: created.status,
        source: 'assisted_intake',
        submittedAt: created.submittedAt,
        attachments: adoptedAttachments.map((row) => ({ id: row.attachment.id, kind: row.attachment.kind, position: row.attachment.position, scanState: row.attachment.scanState })),
        ...(legalReviewId === undefined ? {} : { legalReviewId }),
      },
      account: { created: resolved.created, verificationMethod: member.verificationMethod },
      consent: { id: consentId, purpose: 'assisted_recording', granted: true },
      referenceSlip: { reference: created.reference, wardName, recordedAt: now },
    },
  };
  await recordReplay(deps, replayKey, fingerprint, result, now);
  return result;
}

/** Stores the recorded answer for `C-001` replay; a store failure does not fail the write. */
async function recordReplay(deps: IntakePorts, key: string, fingerprint: string, result: unknown, at: string): Promise<void> {
  try {
    await deps.idempotency.record(key, { fingerprint, result }, at);
  } catch { /* replay is best-effort; the write stands */ }
}

/** Maps a refused attachment gate onto the `C-001` shape (`C-014`, `C-058`). */
function attachmentGateRefusal(gate: { readonly causes: readonly { readonly cause: string }[]; readonly fields: Readonly<Record<string, SubmissionFieldReason>> }): SubmissionFailure {
  if (gate.causes.length > 0) {
    return { ok: false, code: 'POLICY_VIOLATION', cause: gate.causes[0]?.cause ?? 'ATTACHMENT_REFUSED', message: 'An attachment stops this publication.', fields: gate.fields };
  }
  return validationFailed('SUBMISSION_PUBLICATION_INVALID', 'Check the highlighted fields before recording.', gate.fields);
}

