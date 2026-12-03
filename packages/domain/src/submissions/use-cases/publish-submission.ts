/**
 * Publishing a submission (`C-014`, `FEAT-003`, `EVT-012`, `EVT-013`).
 *
 * Creates the Submission, allocates its public reference, starts the twenty-one-day clock at
 * `submittedAt` and indexes it for search. `FEAT-003` fixes three start states:
 *
 * - a declared named person or company is held for legal review and starts `withheld`;
 * - a location outside Oyo State is recorded but promises no decision and starts `out_of_area`;
 * - everything else starts `awaiting_decision` on the answer clock.
 *
 * A member whose ward is unresolved is not refused: the submission is accepted with
 * `wardStatus:"unresolved"` and enters the review queue with the member (`C-014`).
 */
import {
  submissionFailure,
  type CostBand,
  type LocationScope,
  type Submission,
  type SubmissionCaller,
  type SubmissionFailure,
  type SubmissionFieldReason,
  type SubmissionStatus,
  type SubmissionType,
} from '../entities.ts';
import {
  countsInPublicRecord,
  decisionDueAt,
  initialSubmissionStatus,
  readBody,
  readContainsNamedEntity,
  readCostBand,
  readLocationScope,
  readLocationText,
  readPillar,
  readResponsibleAuthority,
  readSimilarSubmissionChoice,
  readSubmissionType,
  toIsoSeconds,
} from '../policies.ts';
import {
  attachmentPublicationGate,
  gateItemsOf,
  isAttachmentId,
  type AttachmentGateRefused,
} from '../../attachment/policies.ts';
import type { AttachmentRecord } from '../../attachment/entities.ts';
import {
  LEGAL_HELD_NOTE,
  LEGAL_NAMED_ENTITY_REASON,
  LEGAL_SCAN_HELD_NOTE,
  LEGAL_SCAN_HELD_REASON,
} from '../../legal/policies.ts';
import type { NewSubmission, SubmissionPorts } from '../ports.ts';
import type { CacheFamily } from '../../ports/cache.ts';
import {
  appendSubmissionAudit,
  emitSubmissionAnalytics,
  fingerprintOf,
  lookupReplay,
  recordAnswer,
  reusedKeyFailure,
} from './support.ts';
import { requireMemberCaller } from './save-submission-draft.ts';

/** The `C-014` request. */
export interface PublishSubmissionInput {
  readonly draftId?: string | null;
  readonly type?: string | null;
  readonly body?: string | null;
  readonly pillar?: string | null;
  readonly locationText?: string | null;
  readonly locationScope?: string | null;
  readonly costBand?: string | null;
  readonly responsibleAuthority?: string | null;
  readonly containsNamedEntity?: boolean | null;
  /** Present only when the Similar Submission sheet was shown. */
  readonly similarSubmissionChoice?: string | null;
  /** `web` for the member form; `assisted_intake` on the internal creation path (`C-072`). */
  readonly source?: 'web' | 'assisted_intake' | null;
  /**
   * `C-001` `WRITE_QUEUED`: the original publication instant, preserved on replay when the primary
   * store could not take the write.
   */
  readonly clientSubmittedAt?: string | null;
  /**
   * `C-014` ordered attachment identifiers. Absent, every attachment the draft holds is taken (the
   * shipped form names them by holding them); an explicit list is checked strictly - one held but not
   * named is `ATTACHMENT_OMITTED`, one named but not held is `ATTACHMENT_NOT_OWNED`.
   */
  readonly attachmentIds?: readonly string[] | null;
  /** The transport's `Idempotency-Key` (`C-001`). */
  readonly idempotencyKey?: string;
}

/** The `C-014` answer. */
export interface PublishedSubmission {
  readonly ok: true;
  readonly queued?: false;
  readonly submission: {
    readonly id: string;
    readonly reference: string;
    readonly authorId: string;
    readonly wardId?: string;
    readonly wardStatus: 'resolved' | 'unresolved';
    readonly type: SubmissionType;
    readonly pillar: string;
    readonly locationScope: LocationScope;
    readonly status: SubmissionStatus;
    readonly source: 'web' | 'assisted_intake';
    readonly submittedAt: string;
    readonly decisionDueAt: string;
    readonly ledgerEligible: boolean;
    readonly legalReviewId?: string;
  };
  /**
   * The cache families the publication cleared (`C-075`).
   *
   * A family is listed only once its invalidation answered, so a cache that refused leaves the list
   * empty while the publication itself stands.
   */
  readonly invalidated: readonly CacheFamily[];
}

/** The `WRITE_QUEUED` answer (`C-001`, `C-014`). */
export interface PublicationQueued {
  readonly ok: true;
  readonly queued: true;
  readonly queuedWriteId: string;
  readonly acceptedAt: string;
  readonly replayBy: string;
  readonly durable: true;
}

/** The `C-014` result, or the refusal that stopped it. */
export type PublishSubmissionResult = PublishedSubmission | PublicationQueued | SubmissionFailure;

function isPublishedSubmission(value: unknown): value is PublishedSubmission {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  const submission = record['submission'];
  return (
    record['ok'] === true &&
    typeof submission === 'object' &&
    submission !== null &&
    typeof (submission as Record<string, unknown>)['reference'] === 'string'
  );
}

function isPublicationQueued(value: unknown): value is PublicationQueued {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<string, unknown>)['ok'] === true &&
    (value as Record<string, unknown>)['queued'] === true
  );
}

/**
 * Validates a publication's fields before the record is touched and emits `EVT-013` when they are
 * incomplete.
 *
 * The Submission Form calls this at its own boundary, so the resident fixes every missing field before
 * the out-of-area confirmation or the similarity check. The publication use case calls it again as its
 * first step, so the transport and the use case cannot disagree about what is missing, and the refusal
 * emits the same `EVT-013` whichever boundary caught it.
 *
 * @param caller - The member publishing.
 * @param deps - The submission ports, for the analytics emit.
 * @param input - The publication's fields, as the form submitted them.
 * @returns The `VALIDATION_FAILED` refusal, or `null` when every field is complete.
 */
export async function validatePublication(
  caller: SubmissionCaller,
  deps: SubmissionPorts,
  input: PublishSubmissionInput,
): Promise<SubmissionFailure | null> {
  const fields = readPublicationFields(input);
  if (Object.keys(fields).length === 0) return null;
  return refuseBeforeSubmission(
    deps,
    caller,
    submissionFailure(
      'VALIDATION_FAILED',
      'SUBMISSION_PUBLICATION_INVALID',
      'Check the highlighted fields before publishing.',
      fields,
    ),
  );
}

/**
 * Publishes one submission for the caller.
 *
 * @param caller - The member publishing.
 * @param deps - The member, draft, submission, legal-hold, search, idempotency, queue, cache, audit,
 *   analytics, clock and identifier ports.
 * @param input - The submission's fields, as the form submitted them.
 */
export async function publishSubmission(
  caller: SubmissionCaller,
  deps: SubmissionPorts,
  input: PublishSubmissionInput,
): Promise<PublishSubmissionResult> {
  const refused = requireMemberCaller(caller);
  if (refused !== null) return refused;
  if (caller.kind !== 'member') return refuseBeforeSubmission(deps, caller, unexpectedCaller());

  /** Emits `EVT-013` beside every publication refusal the taxonomy can attribute. */
  const fail = async (failure: SubmissionFailure): Promise<SubmissionFailure> =>
    refuseBeforeSubmission(deps, caller, failure);

  const invalid = await validatePublication(caller, deps, input);
  if (invalid !== null) return invalid;

  const member = await readMember(deps, caller.memberId);
  if (member === 'degraded') {
    return fail(
      submissionFailure(
        'SERVICE_DEGRADED',
        'MEMBER_RECORD_UNAVAILABLE',
        'Your account could not be read, so the submission was not published.',
      ),
    );
  }
  if (member === null) {
    return fail(
      submissionFailure('NOT_FOUND', 'MEMBER_NOT_FOUND', 'That account is no longer available.'),
    );
  }

  // `C-014`: the cap is per account and per ward (`NFR-027`). A limiter that cannot answer refuses
  // the write as degraded rather than admitting it silently, and the answer always names the wait.
  const memberLimit = await consumeSubmissionRateLimit(deps, 'submission_publish', {
    kind: 'member',
    value: member.id,
  });
  if (memberLimit.kind === 'degraded') {
    return fail(
      submissionFailure(
        'SERVICE_DEGRADED',
        'RATE_LIMIT_UNAVAILABLE',
        'The submission could not be checked. Try again in a moment.',
      ),
    );
  }
  if (!memberLimit.allowed) {
    return fail(
      submissionFailure(
        'RATE_LIMITED',
        'SUBMISSION_LIMITED',
        'You have published several submissions recently. Try again later.',
        {},
        { retryAfterSeconds: memberLimit.retryAfterSeconds },
      ),
    );
  }
  if (member.wardId !== undefined) {
    const wardLimit = await consumeSubmissionRateLimit(deps, 'submission_publish_ward', {
      kind: 'ward',
      value: member.wardId,
    });
    if (wardLimit.kind === 'degraded') {
      return fail(
        submissionFailure(
          'SERVICE_DEGRADED',
          'RATE_LIMIT_UNAVAILABLE',
          'The submission could not be checked. Try again in a moment.',
        ),
      );
    }
    if (!wardLimit.allowed) {
      return fail(
        submissionFailure(
          'RATE_LIMITED',
          'WARD_SUBMISSION_LIMITED',
          'This ward has published several submissions today. Try again later.',
          {},
          { retryAfterSeconds: wardLimit.retryAfterSeconds },
        ),
      );
    }
  }

  const draftId =
    typeof input.draftId === 'string' && input.draftId.length > 0 ? input.draftId : null;
  if (draftId !== null) {
    let draft: Awaited<ReturnType<SubmissionPorts['drafts']['findById']>>;
    try {
      draft = await deps.drafts.findById(draftId);
    } catch {
      return fail(
        submissionFailure(
          'SERVICE_DEGRADED',
          'DRAFT_STORE_UNAVAILABLE',
          'Your draft could not be read, so nothing was published.',
        ),
      );
    }
    // `C-014` publishes what the form submitted; a draft that is gone or expired is not a reason to
    // refuse the publication, because the payload already carries every field. It is simply not a
    // draft this member may consume.
    if (draft !== null && draft.authorId !== member.id) {
      return fail(
        submissionFailure(
          'FORBIDDEN_ROLE',
          'DRAFT_OWNED_BY_ANOTHER_MEMBER',
          'That draft belongs to another member.',
        ),
      );
    }
    if (
      draft !== null &&
      Date.parse(draft.expiresAt) <= Date.parse(toIsoSeconds(deps.clock.now()))
    ) {
      return fail(
        submissionFailure('NOT_FOUND', 'DRAFT_EXPIRED', 'That draft is no longer available.'),
      );
    }
    if (draft !== null && draft.status === 'held_for_review') {
      return fail(
        submissionFailure(
          'POLICY_VIOLATION',
          'DRAFT_HELD_FOR_REVIEW',
          'This draft is waiting for an organiser to review it.',
        ),
      );
    }
  }

  // `C-014` / `FEAT-015`: every attachment named in the request is checked against the draft before
  // the submission is created. An undescribed, unprocessed, unscanned or omitted attachment refuses
  // the publication and the draft keeps everything already written; a scan match takes a scan-held
  // path rather than being forced through `containsNamedEntity`.
  let scanHeld = false;
  if (deps.attachments !== undefined && draftId !== null) {
    let held: readonly AttachmentRecord[];
    try {
      held = await deps.attachments.listForDraft(draftId);
    } catch {
      return fail(
        submissionFailure(
          'SERVICE_DEGRADED',
          'ATTACHMENT_STORE_UNAVAILABLE',
          'Your attachments could not be read, so nothing was published.',
        ),
      );
    }
    const requested = readAttachmentIds(input.attachmentIds);
    if (!requested.ok) {
      return fail(
        submissionFailure(
          'VALIDATION_FAILED',
          'SUBMISSION_PUBLICATION_INVALID',
          'Check the highlighted fields before publishing.',
          { attachmentIds: 'PATTERN_MISMATCH' },
        ),
      );
    }
    const requestedIds = requested.value ?? held.map((row) => row.attachment.id);
    const gate = attachmentPublicationGate({
      draftId,
      heldByDraft: gateItemsOf(held.map((row) => ({ ...row, draftId: row.attachment.draftId ?? draftId }))),
      named: gateItemsOf(held.map((row) => ({ ...row, draftId: row.attachment.draftId ?? draftId }))),
      requestedIds,
    });
    if (!gate.ok) return fail(attachmentGateRefusal(gate));
    scanHeld = gate.release.publication === 'withheld';
  }

  const now = toIsoSeconds(deps.clock.now());
  const submittedAt = readClientSubmittedAt(input.clientSubmittedAt) ?? now;
  const containsNamedEntity = readContainsNamedEntity(input.containsNamedEntity).ok
    ? (input.containsNamedEntity ?? false)
    : false;
  const locationScope = input.locationScope as LocationScope;
  // `C-014` `FEAT-015`: a scan match holds the whole submission on its own scan-held path. It is
  // never folded into `containsNamedEntity`, so no false named-entity declaration is recorded, and it
  // is not the named-entity legal case either; the two holds differ in the case's reason.
  const status: SubmissionStatus = scanHeld
    ? 'withheld'
    : initialSubmissionStatus({ containsNamedEntity, locationScope });
  const similarChoice = readSimilarSubmissionChoice(input.similarSubmissionChoice);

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
    input.similarSubmissionChoice,
    input.clientSubmittedAt,
    input.attachmentIds === undefined || input.attachmentIds === null
      ? null
      : [...input.attachmentIds].join(','),
  ]);
  if (input.idempotencyKey !== undefined) {
    const replay = await lookupReplay(
      deps,
      input.idempotencyKey,
      fingerprint,
      (value) => isPublishedSubmission(value) || isPublicationQueued(value),
    );
    if (replay.kind === 'mismatch') return fail(reusedKeyFailure());
    if (replay.kind === 'replay') return replay.result;
  }

  const candidate: NewSubmission = {
    id: deps.identifiers.next('sub'),
    authorId: member.id,
    wardStatus: member.wardStatus,
    ...(member.wardId === undefined ? {} : { wardId: member.wardId }),
    type: input.type as SubmissionType,
    body: input.body as string,
    pillar: input.pillar as Submission['pillar'],
    locationText: input.locationText as string,
    locationScope,
    ...(typeof input.costBand === 'string' && input.costBand.length > 0
      ? { costBand: input.costBand as CostBand }
      : {}),
    ...(typeof input.responsibleAuthority === 'string' && input.responsibleAuthority.length > 0
      ? { responsibleAuthority: input.responsibleAuthority }
      : {}),
    status,
    containsNamedEntity,
    source: input.source === 'assisted_intake' ? 'assisted_intake' : 'web',
    submittedAt,
  };

  let submission: Submission;
  let legalReviewId: string | undefined;
  try {
    submission = await deps.submissions.create(candidate);
    if (status === 'withheld') {
      // `C-014`, `C-054`: a withheld record carries its legal case. A scan-held publication opens its
      // own case with the scan-held reason; it never claims an author declared a named entity, and no
      // person opened it. The note is procedural and says what is happening, not who is involved
      // (`C-023`); a named-entity case keeps its existing reason.
      legalReviewId = await deps.legalHolds.openForDeclaration({
        reviewId: deps.identifiers.next('lrv'),
        submissionId: submission.id,
        requestedById: member.id,
        reason: scanHeld ? LEGAL_SCAN_HELD_REASON : LEGAL_NAMED_ENTITY_REASON,
        publicNote: scanHeld ? LEGAL_SCAN_HELD_NOTE : LEGAL_HELD_NOTE,
        requestedAt: submittedAt,
      });
    }
    if (status === 'awaiting_decision') {
      await deps.search.indexPublished(submission, now);
    }
    if (deps.attachments !== undefined && draftId !== null) {
      // `C-014`, `C-058`: the draft's media moves to the submission in the same transaction, before
      // the draft is discarded; the one permitted parent change.
      await deps.attachments.adoptForSubmission({ draftId, submissionId: submission.id });
    }
    if (draftId !== null) {
      await deps.drafts.discard(draftId);
    }
  } catch {
    return queuePublication(deps, caller, candidate, fingerprint, input.idempotencyKey, status);
  }

  const refusedAudit = await appendSubmissionAudit(deps, {
    actorId: member.id,
    actorRole: 'member',
    action: 'submission.published',
    entityType: 'Submission',
    entityId: submission.id,
    reason: auditReasonFor(status, similarChoice.ok ? similarChoice.value : undefined),
    occurredAt: now,
    ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
  });
  if (refusedAudit !== null) return fail(refusedAudit);

  const invalidated = await invalidatePublicationCaches(deps, status);

  if (submission.wardId !== undefined) {
    await emitSubmissionAnalytics(deps, [
      {
        name: 'submission_published',
        properties: {
          type: submission.type,
          pillar: submission.pillar,
          // The projection carries no personal field; a ward identifier is a public scope (`C-089`).
          ward_id: submission.wardId,
          location_scope: submission.locationScope,
          source: submission.source,
          has_cost_band: submission.costBand !== undefined,
          contains_named_entity: submission.containsNamedEntity,
        },
        subject: { kind: 'member', memberId: member.id },
        locale: member.locale,
      },
    ]);
  }

  const answer: PublishedSubmission = {
    ok: true,
    queued: false,
    submission: {
      id: submission.id,
      reference: submission.reference,
      authorId: submission.authorId,
      ...(submission.wardId === undefined ? {} : { wardId: submission.wardId }),
      wardStatus: submission.wardStatus,
      type: submission.type,
      pillar: submission.pillar,
      locationScope: submission.locationScope,
      status: submission.status,
      source: submission.source,
      submittedAt: submission.submittedAt,
      decisionDueAt: decisionDueAt(submission.submittedAt),
      ledgerEligible: countsInPublicRecord(submission.status),
      ...(legalReviewId === undefined ? {} : { legalReviewId }),
    },
    invalidated,
  };
  if (input.idempotencyKey !== undefined) {
    await recordAnswer(deps, input.idempotencyKey, fingerprint, answer, now);
  }
  return answer;
}

/**
 * Validates the publication's fields.
 *
 * `C-014` names every missing requirement rather than the first one, so a resident fixes the form in
 * one pass. A proposal needs its cost band and authority; an issue does not.
 */
export function readPublicationFields(
  input: PublishSubmissionInput,
): Readonly<Record<string, SubmissionFieldReason>> {
  const fields: Record<string, SubmissionFieldReason> = {};
  const type = readSubmissionType(input.type);
  if (!type.ok) fields[type.field] = type.reason;

  const proposal = type.ok && type.value === 'proposal';

  const body = readBody(input.body, { enforceMinimum: true });
  if (!body.ok) fields[body.field] = body.reason;

  const pillar = readPillar(input.pillar);
  if (!pillar.ok) fields[pillar.field] = pillar.reason;

  const location = readLocationText(input.locationText, { required: true });
  if (!location.ok) fields[location.field] = location.reason;

  const scope = readLocationScope(input.locationScope);
  if (!scope.ok) fields[scope.field] = scope.reason;

  const band = readCostBand(input.costBand, { required: proposal });
  if (!band.ok) fields[band.field] = band.reason;

  const authority = readResponsibleAuthority(input.responsibleAuthority, { required: proposal });
  if (!authority.ok) fields[authority.field] = authority.reason;

  const named = readContainsNamedEntity(input.containsNamedEntity);
  if (!named.ok) fields[named.field] = named.reason;

  const similar = readSimilarSubmissionChoice(input.similarSubmissionChoice);
  if (!similar.ok) fields[similar.field] = similar.reason;

  if (
    input.source !== undefined &&
    input.source !== null &&
    input.source !== 'web' &&
    input.source !== 'assisted_intake'
  ) {
    fields['source'] = 'ENUM_MISMATCH';
  }

  if (
    input.clientSubmittedAt !== undefined &&
    input.clientSubmittedAt !== null &&
    readClientSubmittedAt(input.clientSubmittedAt) === null
  ) {
    fields['clientSubmittedAt'] = 'PATTERN_MISMATCH';
  }

  return fields;
}

/**
 * Reads `C-014` `attachmentIds`. `null` value means the field was not supplied; an explicit list must
 * be an ordered array of `att_` identifiers (`C-001`), or `{ok:false}`.
 */
function readAttachmentIds(
  value: unknown,
): { readonly ok: true; readonly value: readonly string[] | null } | { readonly ok: false } {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (!Array.isArray(value)) return { ok: false };
  for (const id of value as readonly unknown[]) {
    if (!isAttachmentId(id)) return { ok: false };
  }
  return { ok: true, value: [...(value as readonly string[])] };
}

/** Maps a refused attachment gate onto the `C-014` `C-001` shape (`VALIDATION_FAILED` / `POLICY_VIOLATION`). */
function attachmentGateRefusal(gate: AttachmentGateRefused): SubmissionFailure {
  if (gate.causes.length > 0) {
    return submissionFailure(
      'POLICY_VIOLATION',
      gate.causes[0]?.cause ?? 'ATTACHMENT_REFUSED',
      'An attachment stops this publication.',
      gate.fields,
    );
  }
  return submissionFailure(
    'VALIDATION_FAILED',
    'SUBMISSION_PUBLICATION_INVALID',
    'Check the highlighted fields before publishing.',
    gate.fields,
  );
}

/** Reads a `C-001` instant; `null` when it is not one. */
function readClientSubmittedAt(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$/.test(value) ? value : null;
}

/**
 * A stable audit token for the publication, and the Similar Submission choice when the sheet was
 * shown (`FEAT-003` Model Behavior: the choice is recorded either way).
 */
function auditReasonFor(status: SubmissionStatus, choice: string | undefined): string {
  const base = status.toUpperCase();
  return choice === undefined ? base : `${base}_SIMILAR_${choice.toUpperCase()}`;
}

/**
 * Clears the copies a publication makes stale (`C-014`, `C-075`).
 *
 * A submission that starts `withheld` takes a ledger row the moment it is created, because
 * `FEAT-008` keeps a withheld entry visible with its legal note rather than hiding it. That row is
 * the only public figure a publication changes here before the twenty-one-day clock runs out, so the
 * ledger is the one family the withheld path clears; a cached page would otherwise keep serving the
 * ledger as it stood before the declaration.
 *
 * A cache that refuses is not a reason to fail a publication that has already been recorded: the
 * pre-warmer clears the family on its next pass, so the refusal is swallowed and the answer says
 * nothing was invalidated (`C-075`).
 *
 * @param deps - The submission ports, for the optional invalidator the deployable supplies.
 * @param status - The state the submission was created in.
 * @returns The families this publication cleared, in the order they answered.
 */
async function invalidatePublicationCaches(
  deps: SubmissionPorts,
  status: SubmissionStatus,
): Promise<readonly CacheFamily[]> {
  if (status !== 'withheld' || deps.cache === undefined) return [];
  try {
    await deps.cache.invalidate({ family: 'public_ledger' });
    return ['public_ledger'];
  } catch {
    return [];
  }
}

/**
 * Durably queues a publication the primary store refused (`C-001`, `C-014`).
 *
 * The entry keeps the resident's own words, because `C-001` promises the submitted text is never
 * discarded; it never carries a name, a telephone number or a member identifier.
 */
async function queuePublication(
  deps: SubmissionPorts,
  caller: Extract<SubmissionCaller, { kind: 'member' }>,
  candidate: NewSubmission,
  fingerprint: string,
  idempotencyKey: string | undefined,
  status: SubmissionStatus,
): Promise<PublishSubmissionResult> {
  try {
    const at = toIsoSeconds(deps.clock.now());
    const queued = await deps.queuedWrites.enqueue({
      kind: 'submission.publish',
      idempotencyKey: idempotencyKey ?? `qwr_${candidate.id}`,
      at,
      payload: {
        submissionId: candidate.id,
        memberId: candidate.authorId,
        type: candidate.type,
        pillar: candidate.pillar,
        body: candidate.body,
        locationText: candidate.locationText,
        locationScope: candidate.locationScope,
        status,
        submittedAt: candidate.submittedAt,
        ...(candidate.costBand === undefined ? {} : { costBand: candidate.costBand }),
        ...(candidate.responsibleAuthority === undefined
          ? {}
          : { responsibleAuthority: candidate.responsibleAuthority }),
        containsNamedEntity: String(candidate.containsNamedEntity),
        correlationId: caller.correlationId ?? '',
      },
    });
    const answer: PublicationQueued = {
      ok: true,
      queued: true,
      queuedWriteId: queued.queuedWriteId,
      acceptedAt: queued.acceptedAt,
      replayBy: queued.replayBy,
      durable: true,
    };
    if (idempotencyKey !== undefined) {
      await recordAnswer(deps, idempotencyKey, fingerprint, answer, at);
    }
    return answer;
  } catch {
    return submissionFailure(
      'SERVICE_DEGRADED',
      'PRIMARY_STORE_UNAVAILABLE',
      'Your submission could not be published. Try again in a moment.',
    );
  }
}

/**
 * Emits `EVT-013` beside one refusal and returns it unchanged (`C-089`: a failure event carries its
 * correlation identifier; the transport generates one in `C-001` form when the caller supplied none).
 */
async function refuseBeforeSubmission(
  deps: SubmissionPorts,
  caller: SubmissionCaller,
  failure: SubmissionFailure,
): Promise<SubmissionFailure> {
  if (caller.kind === 'member' && caller.correlationId !== undefined) {
    await emitSubmissionAnalytics(deps, [
      {
        name: 'submission_publish_failed',
        properties: { failure_code: failure.code },
        subject: { kind: 'member', memberId: caller.memberId },
        correlationId: caller.correlationId,
      },
    ]);
  }
  return failure;
}

/** Defensive branch for the impossible caller state; never reached after the guard. */
function unexpectedCaller(): SubmissionFailure {
  return submissionFailure(
    'FORBIDDEN_ROLE',
    'CALLER_UNRESOLVED',
    'This action needs a member session.',
  );
}

/** One limiter answer, with a store failure separated from a refusal (`NFR-027`). */
type LimitOutcome =
  | { readonly kind: 'answered'; readonly allowed: boolean; readonly retryAfterSeconds: number }
  | { readonly kind: 'degraded' };

/** Consults the limiter without letting a store failure escape. */
async function consumeSubmissionRateLimit(
  deps: SubmissionPorts,
  bucket: string,
  subject: { readonly kind: 'member' | 'ward'; readonly value: string },
): Promise<LimitOutcome> {
  try {
    const outcome = await deps.rateLimits.consume({ bucket, subject });
    return {
      kind: 'answered',
      allowed: outcome.allowed,
      retryAfterSeconds: outcome.retryAfterSeconds,
    };
  } catch {
    return { kind: 'degraded' };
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
