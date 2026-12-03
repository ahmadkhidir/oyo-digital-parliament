/**
 * `C-095` assisted-intake draft create/resume + discard (`FEAT-004`, `FEAT-015`, `NFR-008`, `NFR-027`,
 * `screens/14-assisted-intake.md`).
 *
 * `POST /api/admin/intake/drafts` creates the private `SubmissionDraft` a capture upload needs, or
 * returns the live draft the same intake item already holds. The draft is attributed to the resident's
 * Member: `resident.memberId` links an existing account; `null` creates an organiser-attested Member in
 * the Registered state exactly as `C-058` does, so `C-058` attaches to it rather than a second account.
 * The organiser is `recorderId`. Created `status:"draft"`, `wardStatus:"resolved"`, owned by the
 * organiser, reachable only through a staff session holding its ward. Idempotent on `clientRecordId`
 * scoped to the organiser; the same id carrying different resident details is refused. Thirty-day
 * expiry. `DELETE` discards an unpublished draft with its attachments; never deletes the account.
 */
import { appendAuditEvent, draftExpiresAt, toIsoSeconds, type SubmissionDraft } from '@odp/domain';
import type { IntakePorts } from './ports';
import type { IntakeCaller } from './publish';
import { readResident, resolveIntakeMember, memberRefusal } from './member';
import { conflictAlreadyDecided, notFound, serviceDegraded, validationFailed, wardNotAuthorised, forbiddenRole } from './failure';

/** `C-095` reserve request. */
export interface ReserveIntakeDraftInput {
  readonly clientRecordId: string;
  readonly wardId: string;
  readonly resident: unknown;
}

/** `C-095` reserve answer. */
export interface ReserveIntakeDraftOk {
  readonly ok: true;
  readonly status: 200 | 201;
  readonly data: {
    readonly draft: {
      readonly id: string;
      readonly status: 'draft' | 'held_for_review';
      readonly wardId: string;
      readonly authorId: string;
      readonly recorderId: string;
      readonly createdAt: string;
      readonly expiresAt: string;
    };
    readonly account: { readonly created: boolean; readonly verificationMethod: 'organiser_attestation' | 'self_code' };
    readonly resident: { readonly memberId: string; readonly displayName: string; readonly identityState: 'registered' | 'checked' };
  };
  readonly idempotentReplay: boolean;
}

/** `C-095` idempotency key namespace. */
const REPLAY_PREFIX = 'intake-draft:';

/** Whether two resident payloads name the same person. */
function sameResident(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Creates or resumes the assisted-intake draft (`C-095`). */
export async function reserveIntakeDraft(
  caller: IntakeCaller,
  deps: IntakePorts,
  input: ReserveIntakeDraftInput,
): Promise<ReserveIntakeDraftOk | import('@odp/domain').SubmissionFailure> {
  if (caller.kind !== 'staff' || caller.role !== 'ward_organiser') return forbiddenRole('WARD_ORGANISER_REQUIRED', 'Assisted intake needs a ward organiser.');
  if (!caller.secondFactorSatisfied) return forbiddenRole('SECOND_FACTOR_REQUIRED', 'Second factor is not satisfied.');

  if (typeof input.clientRecordId !== 'string' || input.clientRecordId.trim().length === 0) {
    return validationFailed('INTAKE_INVALID', 'The intake item has no identifier.', { clientRecordId: 'REQUIRED' });
  }
  const wardId = typeof input.wardId === 'string' ? input.wardId : '';
  if (wardId.length === 0) return validationFailed('INTAKE_INVALID', 'The intake names no ward.', { wardId: 'REQUIRED' });
  if (!caller.authorisedWardIds.includes(wardId)) return wardNotAuthorised(caller.authorisedWardIds);

  // C-095 says the screen calls this only after consent; consent itself is recorded by C-058.
  const resident = readResident(input.resident);
  if (!resident.ok) {
    return validationFailed('INTAKE_INVALID', 'Check the resident’s details.', resident.fields as Record<string, import('@odp/domain').SubmissionFieldReason>);
  }

  // Idempotent on `clientRecordId` scoped to the organiser.
  const replayKey = `${REPLAY_PREFIX}${caller.staffId}:${input.clientRecordId}`;
  let recorded: { readonly fingerprint: string; readonly result: unknown } | null = null;
  try {
    recorded = await deps.idempotency.read(replayKey);
  } catch {
    return serviceDegraded('IDEMPOTENCY_STORE_UNAVAILABLE', 'The draft could not be checked. Try again in a moment.');
  }
  if (recorded !== null) {
    const prior = recorded.result as { readonly draftId: string; readonly resident: unknown };
    if (!sameResident(prior.resident, resident.value)) {
      return conflictAlreadyDecided('DUPLICATE_CLIENT_RECORD_ID', 'This intake item already holds a draft for a different resident.');
    }
    // Return the live draft, not a discarded/expired one.
    let live: SubmissionDraft | null = null;
    try {
      live = await deps.drafts.findById(prior.draftId);
    } catch {
      return serviceDegraded('DRAFT_STORE_UNAVAILABLE', 'The draft could not be read.');
    }
    const now = toIsoSeconds(deps.clock.now());
    if (live === null || live.status === 'held_for_review' || toIsoSeconds(new Date(live.expiresAt)) <= now || live.expiresAt <= now) {
      // discarded/expired drafts are unknown; re-record only under a new clientRecordId
      return notFound('DRAFT_NOT_FOUND', 'That draft is no longer available.');
    }
    return answer(live, { created: false, verificationMethod: 'organiser_attestation' }, resident.value, true);
  }

  // Resolve/create the resident member.
  const resolved = await resolveIntakeMember(deps.members, deps.identifiers, deps.clock, resident.value, wardId, { staffId: caller.staffId });
  if ('refused' in resolved) return memberRefusal(resolved.refused);

  const now = toIsoSeconds(deps.clock.now());
  const draft: SubmissionDraft = {
    id: deps.identifiers.next('sdr'),
    authorId: resolved.member.id,
    recorderId: caller.staffId,
    wardId,
    wardStatus: 'resolved',
    status: 'draft',
    createdAt: now,
    updatedAt: now,
    expiresAt: draftExpiresAt(now),
  };
  try {
    await deps.drafts.create(draft);
  } catch {
    return serviceDegraded('PRIMARY_WRITE_UNAVAILABLE', 'The draft could not be saved. The intake stays queued; retry with the same identifier.');
  }

  const audit = await appendAuditEvent(
    { store: deps.audit, identifiers: deps.identifiers },
    { actorId: caller.staffId, actorRole: 'ward_organiser', action: 'submission_draft.intake_reserved', entityType: 'SubmissionDraft', entityId: draft.id, occurredAt: now, ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }) },
  );
  if (!audit.ok) return serviceDegraded('AUDIT_UNAVAILABLE', 'The change could not be recorded.');

  // Record the replay marker; a store failure does not fail the write.
  try {
    await deps.idempotency.record(replayKey, { fingerprint: '', result: { draftId: draft.id, resident: resident.value } }, now);
  } catch { /* replay best-effort */ }

  return answer(draft, { created: resolved.created, verificationMethod: resolved.member.verificationMethod }, resident.value, false);
}

/** Builds the `C-095` answer. */
function answer(
  draft: SubmissionDraft,
  account: { readonly created: boolean; readonly verificationMethod: 'organiser_attestation' | 'self_code' },
  resident: { readonly displayName: string; readonly memberId: string | null },
  idempotentReplay: boolean,
): ReserveIntakeDraftOk {
  // Re-read identityState from the draft linkage is not available here; memberId is set.
  return {
    ok: true,
    status: idempotentReplay ? 200 : 201,
    data: {
      draft: {
        id: draft.id,
        status: draft.status,
        wardId: draft.wardId ?? '',
        authorId: draft.authorId,
        recorderId: draft.recorderId ?? '',
        createdAt: draft.createdAt,
        expiresAt: draft.expiresAt,
      },
      account,
      resident: {
        memberId: draft.authorId,
        displayName: resident.displayName,
        identityState: 'registered',
      },
    },
    idempotentReplay,
  };
}

/** `C-095` discard an unpublished intake draft + its attachments. */
export async function discardIntakeDraft(
  caller: IntakeCaller,
  deps: IntakePorts,
  draftId: string,
): Promise<{ readonly ok: true } | import('@odp/domain').SubmissionFailure> {
  if (caller.kind !== 'staff' || caller.role !== 'ward_organiser') return forbiddenRole('WARD_ORGANISER_REQUIRED', 'Assisted intake needs a ward organiser.');
  if (!caller.secondFactorSatisfied) return forbiddenRole('SECOND_FACTOR_REQUIRED', 'Second factor is not satisfied.');

  let draft: SubmissionDraft | null;
  try {
    draft = await deps.drafts.findById(draftId);
  } catch {
    return serviceDegraded('DRAFT_STORE_UNAVAILABLE', 'The draft could not be read.');
  }
  const now = toIsoSeconds(deps.clock.now());
  if (draft === null || draft.recorderId !== caller.staffId) return notFound('DRAFT_NOT_FOUND', 'That draft is no longer available.');
  if (draft.expiresAt <= now) return notFound('DRAFT_NOT_FOUND', 'That draft is no longer available.');
  if (draft.wardId !== undefined && !caller.authorisedWardIds.includes(draft.wardId)) return notFound('DRAFT_NOT_FOUND', 'That draft is no longer available.');
  if (draft.status === 'held_for_review') return { ok: false, code: 'POLICY_VIOLATION', cause: 'DRAFT_HELD_FOR_REVIEW', message: 'This draft is waiting for review.', fields: {} };

  // Discard attachments + stored media with it (`C-095`, `C-013`, `C-094`); the route runs
  // `discardDraftAttachments` against the same draft before/alongside this removal.
  try {
    await deps.drafts.discard(draftId);
  } catch {
    return serviceDegraded('MEDIA_STORAGE_UNAVAILABLE', 'The discard did not complete. Retry.');
  }

  await appendAuditEvent(
    { store: deps.audit, identifiers: deps.identifiers },
    { actorId: caller.staffId, actorRole: 'ward_organiser', action: 'submission_draft.discarded', entityType: 'SubmissionDraft', entityId: draftId, occurredAt: now, ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }) },
  );
  return { ok: true };
}
