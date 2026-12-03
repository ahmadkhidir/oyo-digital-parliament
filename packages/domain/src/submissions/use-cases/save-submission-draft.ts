/**
 * Saving a private submission draft (`C-012`, `FEAT-003`, `EVT-010`).
 *
 * A draft is private from the moment it is written: it never publishes, never becomes public and never
 * appears in search. It lives for thirty days from its creation and is then discarded by the expiry
 * sweep; a save against an expired identifier is `NOT_FOUND`, exactly as if the row were gone.
 *
 * The ward recorded on the draft is the member's own, read from the account. `C-012`'s request repeats
 * the form's ward fields so a restored form can render them, but a client cannot choose which ward a
 * submission will be recorded against (`FEAT-003`).
 */
import {
  submissionFailure,
  type SubmissionCaller,
  type SubmissionDraft,
  type SubmissionFailure,
  type SubmissionFieldReason,
} from '../entities.ts';
import {
  draftExpiresAt,
  isDraftExpired,
  readBody,
  readCostBand,
  readLocationScope,
  readLocationText,
  readPillar,
  readResponsibleAuthority,
  readSubmissionType,
  toIsoSeconds,
} from '../policies.ts';
import type { SubmissionPorts } from '../ports.ts';
import {
  appendSubmissionAudit,
  emitSubmissionAnalytics,
  fingerprintOf,
  lookupReplay,
  recordAnswer,
  reusedKeyFailure,
} from './support.ts';

/** The `C-012` request. Every field but `draftId` is optional: a draft may be saved half-written. */
export interface SaveSubmissionDraftInput {
  readonly draftId?: string | null;
  readonly type?: string | null;
  readonly body?: string | null;
  readonly pillar?: string | null;
  readonly locationText?: string | null;
  readonly locationScope?: string | null;
  readonly costBand?: string | null;
  readonly responsibleAuthority?: string | null;
  readonly containsNamedEntity?: boolean | null;
  /** Echoed by the form; the account's own ward is what the draft records. */
  readonly wardId?: string | null;
  readonly wardStatus?: string | null;
  /** The transport's `Idempotency-Key` (`C-001`). */
  readonly idempotencyKey?: string;
}

/** The `C-012` answer. */
export interface DraftSaved {
  readonly ok: true;
  readonly id: string;
  readonly authorId: string;
  readonly status: 'draft';
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly expiresAt: string;
}

/** The `C-012` result, or the refusal that stopped it. */
export type SaveSubmissionDraftResult = DraftSaved | DraftSaveQueued | SubmissionFailure;

/** The `WRITE_QUEUED` answer: the primary store refused, the durable queue accepted (`C-001`). */
export interface DraftSaveQueued {
  readonly ok: true;
  readonly queued: true;
  readonly queuedWriteId: string;
  readonly acceptedAt: string;
  readonly replayBy: string;
  readonly durable: true;
}

/** Narrows an untyped replay value back to this use case's answer. */
function isDraftSaved(value: unknown): value is DraftSaved {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    record['ok'] === true &&
    typeof record['id'] === 'string' &&
    typeof record['authorId'] === 'string' &&
    record['status'] === 'draft'
  );
}

function isDraftSaveQueued(value: unknown): value is DraftSaveQueued {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<string, unknown>)['ok'] === true &&
    (value as Record<string, unknown>)['queued'] === true
  );
}

/**
 * Saves one draft for the caller.
 *
 * @param caller - The member whose draft this is.
 * @param deps - The member, draft, search, idempotency, audit, analytics, clock and identifier ports.
 * @param input - Whatever the resident has typed so far.
 */
export async function saveSubmissionDraft(
  caller: SubmissionCaller,
  deps: SubmissionPorts,
  input: SaveSubmissionDraftInput,
): Promise<SaveSubmissionDraftResult> {
  const refused = requireMemberCaller(caller);
  if (refused !== null) return refused;
  if (caller.kind !== 'member') return unexpectedCaller();

  const member = await readMember(deps, caller.memberId);
  if (member === 'degraded') {
    return submissionFailure(
      'SERVICE_DEGRADED',
      'MEMBER_RECORD_UNAVAILABLE',
      'Your account could not be read, so the draft was not saved.',
    );
  }
  if (member === null) {
    return submissionFailure(
      'NOT_FOUND',
      'MEMBER_NOT_FOUND',
      'That account is no longer available.',
    );
  }

  const fields = readDraftFields(input);
  if (Object.keys(fields).length > 0) {
    return submissionFailure(
      'VALIDATION_FAILED',
      'DRAFT_SAVE_INVALID',
      'Check the highlighted fields and save again.',
      fields,
    );
  }

  const now = toIsoSeconds(deps.clock.now());
  const draftId =
    typeof input.draftId === 'string' && input.draftId.length > 0 ? input.draftId : null;
  const fingerprint = fingerprintOf([
    draftId,
    input.type,
    input.body,
    input.pillar,
    input.locationText,
    input.locationScope,
    input.costBand,
    input.responsibleAuthority,
    input.containsNamedEntity,
  ]);

  if (input.idempotencyKey !== undefined) {
    const replay = await lookupReplay(
      deps,
      input.idempotencyKey,
      fingerprint,
      (value): value is DraftSaved | DraftSaveQueued =>
        isDraftSaved(value) || isDraftSaveQueued(value),
    );
    if (replay.kind === 'mismatch') return reusedKeyFailure();
    if (replay.kind === 'replay') return replay.result;
  }

  let existing: SubmissionDraft | null = null;
  if (draftId !== null) {
    try {
      existing = await deps.drafts.findById(draftId);
    } catch {
      return submissionFailure(
        'SERVICE_DEGRADED',
        'DRAFT_STORE_UNAVAILABLE',
        'Your draft could not be read, so nothing was changed.',
      );
    }
    if (existing === null) {
      return submissionFailure(
        'NOT_FOUND',
        'DRAFT_NOT_FOUND',
        'That draft is no longer available.',
      );
    }
    if (existing.authorId !== member.id) {
      return submissionFailure(
        'FORBIDDEN_ROLE',
        'DRAFT_OWNED_BY_ANOTHER_MEMBER',
        'That draft belongs to another member.',
      );
    }
    if (isDraftExpired(existing.expiresAt, now)) {
      return submissionFailure('NOT_FOUND', 'DRAFT_EXPIRED', 'That draft is no longer available.');
    }
    if (existing.status === 'held_for_review') {
      return submissionFailure(
        'POLICY_VIOLATION',
        'DRAFT_HELD_FOR_REVIEW',
        'This draft is waiting for an organiser to review it. You can publish it once that is done.',
      );
    }
  }

  const draft: SubmissionDraft = {
    id: existing?.id ?? deps.identifiers.next('sdr'),
    authorId: member.id,
    wardStatus: member.wardStatus,
    ...(member.wardId === undefined ? {} : { wardId: member.wardId }),
    status: 'draft',
    ...mergeOptional('type', input.type, existing),
    ...mergeOptional('body', input.body, existing),
    ...mergeOptional('pillar', input.pillar, existing),
    ...mergeOptional('locationText', input.locationText, existing),
    ...mergeOptional('locationScope', input.locationScope, existing),
    ...mergeOptional('costBand', input.costBand, existing),
    ...mergeOptional('responsibleAuthority', input.responsibleAuthority, existing),
    ...mergeOptional('containsNamedEntity', input.containsNamedEntity, existing),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    // The window runs from creation: a draft that is repeatedly reopened still expires (`NFR` data
    // lifecycle), and the expiry sweep reads this column.
    expiresAt: existing?.expiresAt ?? draftExpiresAt(now),
  };

  try {
    if (existing === null) {
      await deps.drafts.create(draft);
    } else {
      await deps.drafts.update(draft);
    }
  } catch {
    return queueDraftSave(deps, draft, fingerprint, input.idempotencyKey);
  }

  const refusedAudit = await appendSubmissionAudit(deps, {
    actorId: member.id,
    actorRole: 'member',
    action: 'submission.draft_saved',
    entityType: 'SubmissionDraft',
    entityId: draft.id,
    reason: existing === null ? 'CREATED' : 'UPDATED',
    occurredAt: now,
    ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
  });
  if (refusedAudit !== null) return refusedAudit;

  // `EVT-010` fires when a draft first carries both facts the taxonomy records.
  const completeNow = draft.type !== undefined && draft.pillar !== undefined;
  const completeBefore = existing?.type !== undefined && existing?.pillar !== undefined;
  if (completeNow && !completeBefore && draft.type !== undefined && draft.pillar !== undefined) {
    await emitSubmissionAnalytics(deps, [
      {
        name: 'submission_drafted',
        properties: { type: draft.type, pillar: draft.pillar },
        subject: { kind: 'member', memberId: member.id },
        locale: member.locale,
      },
    ]);
  }

  const answer: DraftSaved = {
    ok: true,
    id: draft.id,
    authorId: member.id,
    status: 'draft',
    createdAt: draft.createdAt,
    updatedAt: draft.updatedAt,
    expiresAt: draft.expiresAt,
  };
  if (input.idempotencyKey !== undefined) {
    await recordAnswer(deps, input.idempotencyKey, fingerprint, answer, now);
  }
  return answer;
}

/**
 * Validates the draft's fields.
 *
 * A draft is not publication, so the minimum body length is not enforced here: a resident saving one
 * sentence has not asked to publish it. The maxima and the enum members are the record's own, so a
 * draft cannot hold a value publication would later refuse.
 */
export function readDraftFields(
  input: SaveSubmissionDraftInput,
): Readonly<Record<string, SubmissionFieldReason>> {
  const fields: Record<string, SubmissionFieldReason> = {};

  // A draft form submits `''` for a select the resident has not reached yet; that is an absent
  // field, not a wrong one, and a draft stores nothing rather than refusing the save.
  const absent = (value: unknown): boolean => value === undefined || value === null || value === '';

  const type = absent(input.type) ? null : readSubmissionType(input.type);
  if (type !== null && !type.ok) fields[type.field] = type.reason;

  const body = absent(input.body) ? null : readBody(input.body, { enforceMinimum: false });
  if (body !== null && !body.ok) fields[body.field] = body.reason;

  const pillar = absent(input.pillar) ? null : readPillar(input.pillar);
  if (pillar !== null && !pillar.ok) fields[pillar.field] = pillar.reason;

  const location = absent(input.locationText)
    ? null
    : readLocationText(input.locationText, { required: false });
  if (location !== null && !location.ok) fields[location.field] = location.reason;

  const scope = absent(input.locationScope) ? null : readLocationScope(input.locationScope);
  if (scope !== null && !scope.ok) fields[scope.field] = scope.reason;

  const band = absent(input.costBand) ? null : readCostBand(input.costBand, { required: false });
  if (band !== null && !band.ok) fields[band.field] = band.reason;

  const authority = absent(input.responsibleAuthority)
    ? null
    : readResponsibleAuthority(input.responsibleAuthority, { required: false });
  if (authority !== null && !authority.ok) fields[authority.field] = authority.reason;

  if (
    input.containsNamedEntity !== undefined &&
    input.containsNamedEntity !== null &&
    typeof input.containsNamedEntity !== 'boolean'
  ) {
    fields['containsNamedEntity'] = 'PATTERN_MISMATCH';
  }

  return fields;
}

/**
 * Refuses a caller who is not the member whose draft this would be (`C-012`).
 *
 * Exported so the draft discard and the publication give the same answer for the same caller.
 */
export function requireMemberCaller(caller: SubmissionCaller): SubmissionFailure | null {
  if (caller.kind === 'public') {
    return submissionFailure(
      'UNAUTHENTICATED',
      'MEMBER_SESSION_REQUIRED',
      'Sign in to work on a submission.',
      {},
      { recoveryPath: '/sign-in' },
    );
  }
  if (caller.kind === 'staff') {
    return submissionFailure(
      'FORBIDDEN_ROLE',
      'MEMBER_SESSION_REQUIRED',
      'A staff session cannot work on a member’s submission.',
    );
  }
  return null;
}

/** Defensive branch for the impossible caller state; never reached after the guard. */
function unexpectedCaller(): SubmissionFailure {
  return submissionFailure(
    'FORBIDDEN_ROLE',
    'CALLER_UNRESOLVED',
    'This action needs a member session.',
  );
}

/** The draft columns backed by a Postgres enum, which has no empty member. */
const DRAFT_CHOICE_FIELDS: ReadonlySet<keyof SubmissionDraft> = new Set([
  'type',
  'pillar',
  'locationScope',
  'costBand',
]);

/**
 * Takes the incoming value when the resident supplied one, else keeps what the draft held.
 *
 * A draft form posts `''` for a select the resident has not reached. For a choice column that is the
 * same absence as an omitted field, so it never overwrites the draft and never reaches an enum column
 * that would refuse it. A text column keeps `''` as the resident's own cleared text.
 */
function mergeOptional<K extends keyof SubmissionDraft>(
  key: K,
  incoming: unknown,
  existing: SubmissionDraft | null,
): Partial<Record<K, SubmissionDraft[K]>> {
  if (isSupplied(key, incoming)) {
    return { [key]: incoming as SubmissionDraft[K] } as Partial<Record<K, SubmissionDraft[K]>>;
  }
  const current = existing?.[key];
  if (current === undefined) return {};
  return { [key]: current } as Partial<Record<K, SubmissionDraft[K]>>;
}

/** Whether the incoming value is a value: an omitted field, or an unchosen enum, is not. */
function isSupplied(key: keyof SubmissionDraft, incoming: unknown): boolean {
  if (incoming === undefined || incoming === null) return false;
  return !(incoming === '' && DRAFT_CHOICE_FIELDS.has(key));
}

/**
 * Durably queues a draft the primary store refused (`C-001`, `C-012`).
 *
 * The entry keeps the resident's own words, because `C-001` promises the submitted text is never
 * discarded; it never carries a name, a telephone number or a member identifier.
 */
async function queueDraftSave(
  deps: SubmissionPorts,
  draft: SubmissionDraft,
  fingerprint: string,
  idempotencyKey: string | undefined,
): Promise<SaveSubmissionDraftResult> {
  try {
    const queued = await deps.queuedWrites.enqueue({
      kind: 'submission.draft_save',
      idempotencyKey: idempotencyKey ?? `qwr_${draft.id}`,
      at: draft.updatedAt,
      payload: {
        draftId: draft.id,
        ...(draft.authorId === undefined ? {} : { authorId: draft.authorId }),
        ...(draft.type === undefined ? {} : { type: draft.type }),
        ...(draft.body === undefined ? {} : { body: draft.body }),
        ...(draft.pillar === undefined ? {} : { pillar: draft.pillar }),
        ...(draft.locationText === undefined ? {} : { locationText: draft.locationText }),
        ...(draft.locationScope === undefined ? {} : { locationScope: draft.locationScope }),
        ...(draft.costBand === undefined ? {} : { costBand: draft.costBand }),
        ...(draft.responsibleAuthority === undefined
          ? {}
          : { responsibleAuthority: draft.responsibleAuthority }),
        containsNamedEntity: String(draft.containsNamedEntity ?? false),
      },
    });
    const answer: DraftSaveQueued = {
      ok: true,
      queued: true,
      queuedWriteId: queued.queuedWriteId,
      acceptedAt: queued.acceptedAt,
      replayBy: queued.replayBy,
      durable: true,
    };
    if (idempotencyKey !== undefined) {
      await recordAnswer(deps, idempotencyKey, fingerprint, answer, draft.updatedAt);
    }
    return answer;
  } catch {
    return submissionFailure(
      'SERVICE_DEGRADED',
      'DRAFT_STORE_UNAVAILABLE',
      'Your draft could not be saved. Try again in a moment.',
    );
  }
}

/** Reads the caller's member row, separating "no such row" from "the store did not answer". */
async function readMember(
  deps: SubmissionPorts,
  memberId: string,
): Promise<Awaited<ReturnType<SubmissionPorts['members']['get']>> | 'degraded'> {
  try {
    return await deps.members.get(memberId);
  } catch {
    return 'degraded';
  }
}
