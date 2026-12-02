/**
 * Clearing, withholding, taking down or restoring a held item (`C-054`, `FEAT-014`, `EVT-044`,
 * `EVT-045`, `screens/18-legal-review.md`).
 *
 * Every outcome requires the reviewer's reason. A withheld or taken-down submission stays in the ledger
 * with its public note and a taken-down comment stays in the moderation log; removal is a state change,
 * never a delete. Clearing publishes the item, and clearing a withheld or taken-down item is a restore
 * that records what it reversed. A public note that repeats the allegation it is meant to describe is
 * refused, because the note must state the category without creating the exposure the review exists to
 * contain.
 *
 * Releasing a hold that follows a defamation claim needs the campaign director's approval. The fact is a
 * declared one (`LegalClaimPort`), because `schema.md` records no claim type and no approval on
 * `LegalReview`; the rule itself is the domain's.
 *
 * The write appends one audit event, emits `EVT-044` and, for a takedown, `EVT-045`, clears the affected
 * public caches and asks the notice port to tell the author. When the case concerns a submission that
 * carries media, it also emits `EVT-051` (media withheld or taken down), `EVT-052` (media restored) or
 * `EVT-053` (media deleted under a legal duty) with only the category, the case type and the days out
 * of view. A refused audit fails the write; a refused notice or event never does.
 */
import {
  legalFailure,
  type DecideLegalReviewResult,
  type LegalAnalyticsEvent,
  type LegalCaller,
  type LegalCommentItem,
  type LegalDecisionResult,
  type LegalDecisionStatus,
  type LegalFailure,
  type LegalFieldReason,
  type LegalReasonCategory,
  type LegalReview,
  type LegalReviewStatus,
  type LegalSubmissionItem,
} from '../entities.ts';
import {
  LEGAL_OUTCOME_REASON_MAX_LENGTH,
  LEGAL_PUBLIC_NOTE_MAX_LENGTH,
  LEGAL_RESTORED_NOTE,
  commentStatusForDecision,
  daysOpenOf,
  daysWithheldOf,
  isLegalDecisionStatus,
  isLegalReasonCategory,
  isLegalReviewId,
  mediaVisibilityForDecision,
  publicNoteForDecision,
  publicNoteRepeatsAllegation,
  readOptionalText,
  readRequiredText,
  restoredFromOf,
  submissionStatusForDecision,
} from '../policies.ts';
import { mediaDeletionIsPermitted } from '../../attachment/policies.ts';
import type {
  LegalDecisionWrite,
  LegalPorts,
  LegalSubmissionMedia,
} from '../ports.ts';
import {
  appendLegalAudit,
  emitLegalAnalytics,
  fingerprintOf,
  invalidateLegalCaches,
  lookupReplay,
  nowIso,
  recordAnswer,
  requireLegalReviewer,
  reusedKeyFailure,
} from './support.ts';

/** The `C-054` request. */
export interface DecideLegalReviewInput {
  readonly legalReviewId: string;
  readonly status: string;
  /** The category the decision publishes; required on every decision (`C-054`). */
  readonly reasonCategory?: string | null;
  readonly outcomeReason: string;
  /** Required for `withheld` and `takedown`; the note the ledger publishes. */
  readonly publicNote?: string | null;
  /** Whether the law requires the submission's media itself removed (`C-054`). */
  readonly deleteMediaUnderLegalDuty?: boolean | null;
  /** The transport's `Idempotency-Key`, which `C-001` requires on a state-changing call. */
  readonly idempotencyKey?: string;
}

/** The validated request, or the fields that stopped it. */
type ParsedDecision =
  | {
      readonly ok: true;
      readonly status: LegalDecisionStatus;
      readonly reasonCategory: LegalReasonCategory;
      readonly outcomeReason: string;
      readonly publicNote?: string;
      readonly deleteMediaUnderLegalDuty: boolean;
    }
  | { readonly ok: false; readonly fields: Readonly<Record<string, LegalFieldReason>> };

/** Whether a value is the recorded answer this use case produces (`C-001` replay narrowing). */
function isLegalDecisionResult(value: unknown): value is LegalDecisionResult {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  const review = record['legalReview'];
  return (
    record['ok'] === true &&
    typeof review === 'object' &&
    review !== null &&
    typeof (review as Record<string, unknown>)['id'] === 'string' &&
    typeof (review as Record<string, unknown>)['status'] === 'string'
  );
}

/**
 * Records one legal decision for the caller.
 *
 * @param caller - The legal reviewer's satisfied staff session.
 * @param deps - The review, item, claim, notice, cache, audit, analytics, clock and identifier ports.
 * @param input - The case, the outcome, the reason and, where required, the public note.
 */
export async function decideLegalReview(
  caller: LegalCaller,
  deps: LegalPorts,
  input: DecideLegalReviewInput,
): Promise<DecideLegalReviewResult> {
  const refused = requireLegalReviewer(caller);
  if (refused !== null) return refused;
  if (caller.kind !== 'staff') {
    // `requireLegalReviewer` admits only a legal reviewer; this branch satisfies the narrowing.
    return legalFailure(
      'FORBIDDEN_ROLE',
      'ROLE_NOT_PERMITTED',
      'This surface needs the legal reviewer session.',
    );
  }

  const parsed = readDecision(input);
  if (!parsed.ok) {
    return legalFailure(
      'VALIDATION_FAILED',
      'LEGAL_DECISION_INVALID',
      'Check the decision before recording it.',
      parsed.fields,
    );
  }

  const fingerprint = fingerprintOf([
    caller.staffId,
    input.legalReviewId,
    parsed.status,
    parsed.reasonCategory,
    parsed.outcomeReason,
    parsed.publicNote ?? null,
    parsed.deleteMediaUnderLegalDuty,
  ]);
  if (input.idempotencyKey !== undefined) {
    const replay = await lookupReplay(
      deps,
      input.idempotencyKey,
      fingerprint,
      isLegalDecisionResult,
    );
    if (replay.kind === 'mismatch') return reusedKeyFailure();
    if (replay.kind === 'replay') return replay.result;
  }

  let review: LegalReview | null;
  try {
    review = await deps.legalReviews.findById(input.legalReviewId);
  } catch {
    return legalFailure(
      'SERVICE_DEGRADED',
      'LEGAL_REVIEW_STORE_UNAVAILABLE',
      'That case could not be read, so nothing was decided.',
    );
  }
  if (review === null) {
    return legalFailure('NOT_FOUND', 'LEGAL_REVIEW_NOT_FOUND', 'That case does not exist.');
  }

  const restoredFrom = restoredFromOf(review.status);
  if (review.status !== 'open' && (parsed.status !== 'cleared' || restoredFrom === null)) {
    return legalFailure(
      'CONFLICT_ALREADY_DECIDED',
      'LEGAL_REVIEW_ALREADY_DECIDED',
      'That case has already been decided. Restoring a withheld or taken-down item is a new decision.',
    );
  }

  const item = await readItem(deps, review);
  if (!item.ok) return item.failure;

  const note = decisionNote(parsed.status, parsed.publicNote, restoredFrom);
  if (parsed.status !== 'cleared' || restoredFrom === null) {
    const repeats = publicNoteRepeatsAllegation(note, [
      item.heldText,
      review.reason,
      parsed.outcomeReason,
    ]);
    if (repeats) {
      return legalFailure(
        'POLICY_VIOLATION',
        'PUBLIC_NOTE_REPEATS_ALLEGATION',
        'The public note repeats the allegation. State the category of the reason instead.',
      );
    }
  }

  const refusedApproval = await requireDirectorApproval(deps, review, parsed.status);
  if (refusedApproval !== null) return refusedApproval;

  const caseType = item.comment === null ? 'submission' : 'comment';
  const mediaRows = await readSubmissionMedia(deps, item, parsed.deleteMediaUnderLegalDuty);
  if ('failure' in mediaRows) return mediaRows.failure;
  const attachmentIds = mediaRows.rows.map((row) => row.attachmentId);

  if (parsed.deleteMediaUnderLegalDuty) {
    if (caseType === 'comment') {
      return legalFailure(
        'POLICY_VIOLATION',
        'COMMENT_HAS_NO_MEDIA',
        'A comment carries no media, so no media deletion can be recorded against this case.',
      );
    }
    if (
      !mediaDeletionIsPermitted({
        status: parsed.status,
        reasonCategory: parsed.reasonCategory,
        caseType,
      })
    ) {
      return legalFailure(
        'POLICY_VIOLATION',
        'MEDIA_DELETION_NOT_PERMITTED',
        'Media is deleted only when a takedown records illegal content on a submission case.',
      );
    }
    if (deps.media === undefined) {
      return legalFailure(
        'SERVICE_DEGRADED',
        'MEDIA_DELETION_FAILED',
        'The media store is unavailable, so no deletion was recorded.',
      );
    }
  }

  const now = nowIso(deps);
  let written: LegalDecisionWrite;
  try {
    written = await deps.legalReviews.decide({
      reviewId: review.id,
      status: parsed.status,
      reasonCategory: parsed.reasonCategory,
      reviewerId: caller.staffId,
      outcomeReason: parsed.outcomeReason,
      publicNote: note,
      decidedAt: now,
      ...(item.submission === null
        ? {}
        : {
            submissionStatus: submissionStatusForDecision(parsed.status, item.submission.status),
          }),
      ...(item.comment === null
        ? {}
        : { commentStatus: commentStatusForDecision(parsed.status, item.comment.status) }),
      ...(parsed.deleteMediaUnderLegalDuty
        ? { mediaDeletion: { at: now, attachmentIds } }
        : {}),
    });
  } catch {
    return parsed.deleteMediaUnderLegalDuty
      ? legalFailure(
          'SERVICE_DEGRADED',
          'MEDIA_DELETION_FAILED',
          'The media could not be deleted, so no deletion was recorded. Try again.',
        )
      : legalFailure(
          'SERVICE_DEGRADED',
          'LEGAL_DECISION_UNAVAILABLE',
          'The decision could not be recorded. Try again in a moment.',
        );
  }

  const refusedAudit = await appendLegalAudit(deps, {
    actorId: caller.staffId,
    actorRole: 'legal_reviewer',
    action: auditActionFor(parsed.status, restoredFrom),
    entityType: item.comment === null ? 'Submission' : 'Comment',
    entityId: item.comment === null ? (item.submission?.id ?? review.id) : item.comment.id,
    reason: auditReasonFor(parsed.status, restoredFrom),
    occurredAt: now,
    ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
  });
  if (refusedAudit !== null) return refusedAudit;

  if (parsed.deleteMediaUnderLegalDuty && written.media === undefined) {
    return legalFailure(
      'SERVICE_DEGRADED',
      'MEDIA_DELETION_FAILED',
      'The media store did not confirm the deletion, so the decision is not complete. Try again.',
    );
  }

  const cachedReference =
    item.submission !== null
      ? item.submission.reference
      : item.comment === null
        ? undefined
        : (await referenceForComment(deps, item.comment)).reference;
  await invalidateLegalCaches(deps, {
    ...(cachedReference === undefined ? {} : { reference: cachedReference }),
    families: item.submission === null ? [] : ['public_ledger', 'search_results'],
  });

  if (item.submission !== null && attachmentIds.length > 0 && deps.media !== undefined) {
    try {
      await deps.media.invalidateForSubmission({
        submissionId: item.submission.id,
        attachmentIds,
      });
    } catch {
      return legalFailure(
        'SERVICE_DEGRADED',
        'MEDIA_INVALIDATION_FAILED',
        'The media cache could not be cleared, so the decision is not complete. Try again.',
      );
    }
  }

  const notice = await queueAuthorNotice(deps, {
    reviewId: review.id,
    caseType: item.comment === null ? 'submission' : 'comment',
    outcome: parsed.status,
    authorId: item.authorId,
    at: now,
  });

  const events: LegalAnalyticsEvent[] = [
    {
      name: 'legal_review_decided',
      properties: { outcome: parsed.status, days_open: daysOpenOf(review, now) },
      subject: { kind: 'staff', staffId: caller.staffId },
    },
    ...(parsed.status === 'takedown'
      ? [
          {
            name: 'takedown_published' as const,
            properties: { case_type: caseType },
            subject: { kind: 'staff' as const, staffId: caller.staffId },
          },
        ]
      : []),
    ...mediaAnalyticsEvents({
      caseType,
      status: parsed.status,
      reasonCategory: parsed.reasonCategory,
      restoredFrom,
      // Media already removed under an earlier legal duty is not in public view now, so it neither
      // leaves nor returns with this decision (`analytics.md`, `C-054`).
      liveMediaCount: mediaRows.rows.filter((row) => row.mediaDeletedAt === undefined).length,
      deletedCount: written.media?.deletedCount ?? 0,
      daysWithheld: daysWithheldOf(review, now),
      staffId: caller.staffId,
    }),
  ];
  await emitLegalAnalytics(deps, events);

  const answer = decisionResult(written, {
    status: parsed.status,
    reasonCategory: parsed.reasonCategory,
    reviewerId: caller.staffId,
    outcomeReason: parsed.outcomeReason,
    publicNote: note,
    decidedAt: now,
    restoredFrom,
    noticeChannel: notice.channel,
    noticeQueued: notice.queued,
    mediaVisibility: mediaVisibilityForDecision({
      decision: parsed.status,
      ...(item.submission === null ? {} : { current: item.submission.status }),
      caseType,
      mediaDeleted: parsed.deleteMediaUnderLegalDuty,
    }),
    attachmentCount: written.media?.attachmentCount ?? attachmentIds.length,
    deletedCount: written.media?.deletedCount ?? 0,
    mediaDeletedAt: written.review.mediaDeletedAt ?? null,
  });
  if (input.idempotencyKey !== undefined) {
    await recordAnswer(deps, input.idempotencyKey, fingerprint, answer, now);
  }
  return answer;
}

/** Validates the decision's fields before the record is touched (`C-054` names them all at once). */
function readDecision(input: DecideLegalReviewInput): ParsedDecision {
  const fields: Record<string, LegalFieldReason> = {};
  if (typeof input.legalReviewId !== 'string' || input.legalReviewId === '') {
    fields['legalReviewId'] = 'REQUIRED';
  } else if (!isLegalReviewId(input.legalReviewId)) {
    fields['legalReviewId'] = 'PATTERN_MISMATCH';
  }

  const status = isLegalDecisionStatus(input.status) ? input.status : null;
  if (input.status === undefined || input.status === null || input.status === '') {
    fields['status'] = 'REQUIRED';
  } else if (status === null) {
    fields['status'] = 'ENUM_MISMATCH';
  }

  const reasonCategory = isLegalReasonCategory(input.reasonCategory)
    ? input.reasonCategory
    : null;
  if (
    input.reasonCategory === undefined ||
    input.reasonCategory === null ||
    input.reasonCategory === ''
  ) {
    fields['reasonCategory'] = 'REQUIRED';
  } else if (reasonCategory === null) {
    fields['reasonCategory'] = 'ENUM_MISMATCH';
  }

  const outcomeReason = readRequiredText(
    input.outcomeReason,
    'outcomeReason',
    LEGAL_OUTCOME_REASON_MAX_LENGTH,
  );
  if (!outcomeReason.ok) fields[outcomeReason.field] = outcomeReason.reason;

  const publicNote = readOptionalText(input.publicNote, 'publicNote', LEGAL_PUBLIC_NOTE_MAX_LENGTH);
  if (!publicNote.ok) fields[publicNote.field] = publicNote.reason;
  if (status !== null && status !== 'cleared' && publicNote.ok && publicNote.value === undefined) {
    fields['publicNote'] = 'REQUIRED';
  }

  const deleteMediaUnderLegalDuty = input.deleteMediaUnderLegalDuty ?? false;
  if (
    input.deleteMediaUnderLegalDuty !== undefined &&
    input.deleteMediaUnderLegalDuty !== null &&
    typeof input.deleteMediaUnderLegalDuty !== 'boolean'
  ) {
    fields['deleteMediaUnderLegalDuty'] = 'ENUM_MISMATCH';
  }

  if (Object.keys(fields).length > 0) return { ok: false, fields };
  if (status === null || reasonCategory === null || !outcomeReason.ok || !publicNote.ok) {
    // Unreachable: a missing field populated `fields` above.
    return { ok: false, fields };
  }
  return {
    ok: true,
    status,
    reasonCategory,
    outcomeReason: outcomeReason.value,
    ...(publicNote.value === undefined ? {} : { publicNote: publicNote.value }),
    deleteMediaUnderLegalDuty,
  };
}

/** Reads the item the case concerns, for the note rule and the author's notice (`C-054`). */
async function readItem(
  deps: LegalPorts,
  review: LegalReview,
): Promise<
  | {
      readonly ok: true;
      readonly heldText: string;
      readonly authorId: string;
      readonly submission: LegalSubmissionItem | null;
      readonly comment: LegalCommentItem | null;
    }
  | { readonly ok: false; readonly failure: DecideLegalReviewResult }
> {
  if ((review.commentId !== undefined) === (review.submissionId !== undefined)) {
    return {
      ok: false,
      failure: legalFailure(
        'SERVICE_DEGRADED',
        'LEGAL_REVIEW_MALFORMED',
        'The case must name exactly one submission or comment, so nothing was decided.',
      ),
    };
  }

  if (review.commentId !== undefined) {
    let comment: LegalCommentItem | null;
    try {
      comment = await deps.comments.findById(review.commentId);
    } catch {
      return {
        ok: false,
        failure: legalFailure(
          'SERVICE_DEGRADED',
          'COMMENT_STORE_UNAVAILABLE',
          'The held comment could not be read, so nothing was decided.',
        ),
      };
    }
    return comment === null
      ? {
          ok: false,
          failure: legalFailure(
            'NOT_FOUND',
            'COMMENT_NOT_FOUND',
            'The comment this case concerns no longer exists.',
          ),
        }
      : { ok: true, heldText: comment.body, authorId: comment.authorId, submission: null, comment };
  }

  if (review.submissionId !== undefined) {
    let submission: LegalSubmissionItem | null;
    try {
      submission = await deps.submissions.findById(review.submissionId);
    } catch {
      return {
        ok: false,
        failure: legalFailure(
          'SERVICE_DEGRADED',
          'SUBMISSION_STORE_UNAVAILABLE',
          'The held submission could not be read, so nothing was decided.',
        ),
      };
    }
    return submission === null
      ? {
          ok: false,
          failure: legalFailure(
            'NOT_FOUND',
            'SUBMISSION_NOT_FOUND',
            'The submission this case concerns no longer exists.',
          ),
        }
      : {
          ok: true,
          heldText: submission.body,
          authorId: submission.authorId,
          submission,
          comment: null,
        };
  }

  // A row with neither item cannot be decided; the record is malformed rather than absent.
  return {
    ok: false,
    failure: legalFailure(
      'SERVICE_DEGRADED',
      'LEGAL_REVIEW_MALFORMED',
      'The case names neither a submission nor a comment, so nothing was decided.',
    ),
  };
}

/** The note the decision records: the category note, the reviewed note or the restore note. */
function decisionNote(
  status: LegalDecisionStatus,
  suppliedNote: string | undefined,
  restoredFrom: Exclude<LegalReviewStatus, 'open' | 'cleared'> | null,
): string {
  if (restoredFrom !== null) return LEGAL_RESTORED_NOTE;
  return publicNoteForDecision(status, suppliedNote);
}

/** Refuses a release of a defamation hold until the campaign director approves it (`C-054`). */
async function requireDirectorApproval(
  deps: LegalPorts,
  review: LegalReview,
  status: LegalDecisionStatus,
): Promise<LegalFailure | null> {
  if (status !== 'cleared') return null;
  let isClaim: boolean;
  let approved: boolean;
  try {
    isClaim = await deps.claims.isDefamationClaim(review.id);
    approved = isClaim ? await deps.claims.hasDirectorApproval(review.id) : true;
  } catch {
    return legalFailure(
      'SERVICE_DEGRADED',
      'CLAIM_STATE_UNAVAILABLE',
      'Whether this case follows a defamation claim could not be read, so nothing was decided.',
    );
  }
  if (!isClaim || approved) return null;
  return legalFailure(
    'POLICY_VIOLATION',
    'DIRECTOR_APPROVAL_REQUIRED',
    'Releasing a hold that follows a defamation claim needs the campaign director’s approval.',
    {},
    { approvalBy: 'campaign_director' },
  );
}

/** The public reference a comment's submission page is cached under (`C-075`). */
async function referenceForComment(
  deps: LegalPorts,
  comment: LegalCommentItem,
): Promise<{ readonly reference?: string }> {
  try {
    const submission = await deps.submissions.findById(comment.submissionId);
    return submission === null ? {} : { reference: submission.reference };
  } catch {
    // The write stands; the page is stale for one more TTL (`C-075`).
    return {};
  }
}

/** Puts the author's outcome notice on the queue; a refusal never fails the decision (`C-054`). */
async function queueAuthorNotice(
  deps: LegalPorts,
  input: {
    readonly reviewId: string;
    readonly caseType: 'submission' | 'comment';
    readonly outcome: LegalDecisionStatus;
    readonly authorId: string;
    readonly at: string;
  },
): Promise<{ readonly queued: boolean; readonly channel: 'sms' | 'in_product' }> {
  try {
    return await deps.notices.notifyOutcome({
      recipientMemberId: input.authorId,
      reviewId: input.reviewId,
      caseType: input.caseType,
      outcome: input.outcome,
      at: input.at,
    });
  } catch {
    return { queued: false, channel: 'sms' };
  }
}

/**
 * The `EVT-051` to `EVT-053` events a decision's media move produces (`analytics.md`, `C-089`).
 *
 * A media event records that media left public view, returned, or was deleted under a legal duty, and
 * carries only the category, the case type and - for a restore - the days it was out of view. It never
 * carries a file, a filename, a description, a storage address, alt text, a caption or personal data.
 * A comment carries no media, and media already deleted under an earlier duty neither leaves nor
 * returns with this decision.
 */
function mediaAnalyticsEvents(input: {
  readonly caseType: 'submission' | 'comment';
  readonly status: LegalDecisionStatus;
  readonly reasonCategory: LegalReasonCategory;
  readonly restoredFrom: Exclude<LegalReviewStatus, 'open' | 'cleared'> | null;
  readonly liveMediaCount: number;
  readonly deletedCount: number;
  readonly daysWithheld: number;
  readonly staffId: string;
}): LegalAnalyticsEvent[] {
  if (input.caseType !== 'submission') return [];
  const subject = { kind: 'staff' as const, staffId: input.staffId };
  const events: LegalAnalyticsEvent[] = [];
  if (input.status === 'cleared') {
    if (input.restoredFrom !== null && input.liveMediaCount > 0) {
      events.push({
        name: 'media_restored',
        properties: {
          reason_category: input.reasonCategory,
          days_withheld: input.daysWithheld,
        },
        subject,
      });
    }
  } else if (input.liveMediaCount > 0) {
    events.push({
      name: 'media_withheld',
      properties: { reason_category: input.reasonCategory, case_type: input.caseType },
      subject,
    });
  }
  if (input.deletedCount > 0) {
    events.push({
      name: 'media_deleted_under_legal_duty',
      properties: { reason_category: input.reasonCategory },
      subject,
    });
  }
  return events;
}

/** The stable audit verb for the decision (`C-090`). */
function auditActionFor(
  status: LegalDecisionStatus,
  restoredFrom: Exclude<LegalReviewStatus, 'open' | 'cleared'> | null,
): string {
  if (restoredFrom !== null) return 'legal.restored';
  switch (status) {
    case 'cleared':
      return 'legal.cleared';
    case 'withheld':
      return 'legal.withheld';
    case 'takedown':
      return 'legal.takedown';
  }
}

/** The audit reason is a stable token, never the reviewer's sentence or the held text (`C-090`). */
function auditReasonFor(
  status: LegalDecisionStatus,
  restoredFrom: Exclude<LegalReviewStatus, 'open' | 'cleared'> | null,
): string {
  if (restoredFrom !== null) return 'LEGAL_RESTORED_RECORDED';
  switch (status) {
    case 'cleared':
      return 'LEGAL_CLEARED_RECORDED';
    case 'withheld':
      return 'LEGAL_WITHHELD_RECORDED';
    case 'takedown':
      return 'LEGAL_TAKEDOWN_RECORDED';
  }
}

/**
 * Reads the submission's media, and separates a refusal from a submission that carries none.
 *
 * A comment carries no media, so its answer is an empty list rather than a store read. A store that
 * cannot answer refuses the whole decision when a deletion was asked for, because a deletion recorded
 * without a known target would be a false record.
 */
async function readSubmissionMedia(
  deps: LegalPorts,
  item: { readonly submission: LegalSubmissionItem | null },
  deleting: boolean,
): Promise<
  | { readonly rows: readonly LegalSubmissionMedia[] }
  | { readonly failure: DecideLegalReviewResult }
> {
  if (item.submission === null || deps.media === undefined) return { rows: [] };
  try {
    return { rows: await deps.media.listForSubmission(item.submission.id) };
  } catch {
    return {
      failure: legalFailure(
        'SERVICE_DEGRADED',
        deleting ? 'MEDIA_DELETION_FAILED' : 'MEDIA_STORE_UNAVAILABLE',
        deleting
          ? 'The media could not be read, so no deletion was recorded.'
          : 'The submission’s media could not be read, so nothing was decided.',
      ),
    };
  }
}

/** Narrows the written decision back into the `C-054` answer. */
function decisionResult(
  write: LegalDecisionWrite,
  decision: {
    readonly status: LegalDecisionStatus;
    readonly reasonCategory: LegalReasonCategory;
    readonly reviewerId: string;
    readonly outcomeReason: string;
    readonly publicNote: string;
    readonly decidedAt: string;
    readonly restoredFrom: Exclude<LegalReviewStatus, 'open' | 'cleared'> | null;
    readonly noticeQueued: boolean;
    readonly noticeChannel: 'sms' | 'in_product';
    readonly mediaVisibility: 'public' | 'private' | 'deleted';
    readonly attachmentCount: number;
    readonly deletedCount: number;
    readonly mediaDeletedAt: string | null;
  },
): LegalDecisionResult {
  return {
    ok: true,
    legalReview: {
      id: write.review.id,
      status: decision.status,
      reasonCategory: decision.reasonCategory,
      reviewerId: decision.reviewerId,
      outcomeReason: decision.outcomeReason,
      publicNote: decision.publicNote,
      mediaDeletedAt: decision.mediaDeletedAt,
      decidedAt: decision.decidedAt,
    },
    submission:
      write.submission === null
        ? null
        : {
            reference: write.submission.reference,
            status: write.submission.status,
            ledgerEligible: true,
          },
    comment: write.comment === null ? null : { id: write.comment.id, status: write.comment.status },
    media: {
      visibility: decision.mediaVisibility,
      attachmentCount: decision.attachmentCount,
      deletedCount: decision.deletedCount,
    },
    notice: { queued: decision.noticeQueued, channel: decision.noticeChannel },
    ...(decision.restoredFrom === null ? {} : { restoredFrom: decision.restoredFrom }),
  };
}
