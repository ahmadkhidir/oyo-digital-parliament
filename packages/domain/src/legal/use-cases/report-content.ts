/**
 * Reporting content for legal review (`C-022`, `FEAT-014`, `EVT-043`, `screens/07-submission-detail.md`).
 *
 * A member names exactly one submission or comment and says why it needs a legal look. The report raises
 * a `LegalReview` in `open` and changes nothing else: it never withdraws the item, never hides it and
 * never touches a count, because only the legal reviewer decides (`C-054`). The same member reporting
 * the same item while its case is open receives the recorded case and no second row; a different
 * member meeting an open case is told the case exists and the date it is next looked at.
 *
 * The report is rate limited per account, writes one audit event and emits `EVT-043`. It carries no
 * member name, telephone number or ward into the case, the audit or the event.
 */
import {
  legalFailure,
  type ContentReported,
  type LegalCaller,
  type LegalFailure,
  type LegalFieldReason,
  type LegalReview,
  type ReportContentResult,
} from '../entities.ts';
import { ATTACHMENT_ID_PATTERN } from '../../attachment/entities.ts';
import {
  LEGAL_REASON_MAX_LENGTH,
  isCommentId,
  isSubmissionId,
  legalReviewDateOf,
  readRequiredText,
} from '../policies.ts';
import type { LegalPorts } from '../ports.ts';
import {
  appendLegalAudit,
  emitLegalAnalytics,
  fingerprintOf,
  lookupReplay,
  nowIso,
  recordAnswer,
  requireMemberSession,
  reusedKeyFailure,
} from './support.ts';

/** The `C-022` request. */
export interface ReportContentInput {
  readonly submissionId?: string | null;
  readonly commentId?: string | null;
  /** The media the report is about, in order (`C-022`, `FEAT-015`). */
  readonly attachmentIds?: readonly string[] | null;
  readonly reason: string;
  /** The transport's `Idempotency-Key`, which `C-001` requires on a state-changing call. */
  readonly idempotencyKey?: string;
}

/** The validated request, or the fields that stopped it. */
type ParsedReport =
  | {
      readonly ok: true;
      readonly submissionId?: string;
      readonly commentId?: string;
      readonly attachmentIds: readonly string[];
      readonly reason: string;
    }
  | { readonly ok: false; readonly fields: Readonly<Record<string, LegalFieldReason>> };

/** Whether a value is the recorded answer this use case produces (`C-001` replay narrowing). */
function isContentReported(value: unknown): value is ContentReported {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  const review = record['legalReview'];
  return (
    record['ok'] === true &&
    typeof review === 'object' &&
    review !== null &&
    typeof (review as Record<string, unknown>)['id'] === 'string' &&
    (review as Record<string, unknown>)['status'] === 'open'
  );
}

/**
 * Raises the legal case a member's report asks for.
 *
 * @param caller - The reporting member's session.
 * @param deps - The review, item, limiter, replay, audit, analytics, clock and identifier ports.
 * @param input - The item and the reason the member gave.
 */
export async function reportContent(
  caller: LegalCaller,
  deps: LegalPorts,
  input: ReportContentInput,
): Promise<ReportContentResult> {
  const refused = requireMemberSession(caller);
  if (refused !== null) return refused;
  if (caller.kind !== 'member') {
    // `requireMemberSession` admits only a member; this branch satisfies the narrowing.
    return legalFailure(
      'FORBIDDEN_ROLE',
      'MEMBER_SESSION_REQUIRED',
      'A staff or system session cannot report content as a member.',
    );
  }

  const parsed = readReport(input);
  if (!parsed.ok) {
    return legalFailure(
      'VALIDATION_FAILED',
      'CONTENT_REPORT_INVALID',
      'Check the report before sending it.',
      parsed.fields,
    );
  }

  const fingerprint = fingerprintOf([
    caller.memberId,
    parsed.submissionId ?? null,
    parsed.commentId ?? null,
    parsed.attachmentIds.join(','),
    parsed.reason,
  ]);
  if (input.idempotencyKey !== undefined) {
    const replay = await lookupReplay(deps, input.idempotencyKey, fingerprint, isContentReported);
    if (replay.kind === 'mismatch') return reusedKeyFailure();
    if (replay.kind === 'replay') return replay.result;
  }

  const target = await readTarget(deps, parsed);
  if (!target.ok) return target.failure;

  const refusedMedia = await verifyReportedMedia(deps, parsed);
  if (refusedMedia !== null) return refusedMedia;

  const limit = await consumeReportLimit(deps, caller.memberId);
  if (limit !== null) return limit;

  let open: LegalReview | null;
  try {
    open = await deps.legalReviews.findOpenForItem({
      ...(parsed.submissionId === undefined ? {} : { submissionId: parsed.submissionId }),
      ...(parsed.commentId === undefined ? {} : { commentId: parsed.commentId }),
    });
  } catch {
    return legalFailure(
      'SERVICE_DEGRADED',
      'LEGAL_REVIEW_STORE_UNAVAILABLE',
      'The legal state of this item could not be read, so no report was recorded.',
    );
  }
  if (open !== null) {
    // The same member repeating the same report is a replay, not a second case (`C-022`).
    if (open.requestedById === caller.memberId) {
      const answer: ContentReported = {
        ok: true,
        legalReview: projectReported(open),
        idempotentReplay: true,
      };
      if (input.idempotencyKey !== undefined) {
        await recordAnswer(deps, input.idempotencyKey, fingerprint, answer, nowIso(deps));
      }
      return answer;
    }
    return legalFailure(
      'LEGAL_HOLD',
      'CASE_ALREADY_OPEN',
      'A legal case is already open for this item, so the report was not recorded.',
      {},
      { existingLegalReviewId: open.id, reviewDate: open.reviewAt },
    );
  }

  const now = nowIso(deps);
  let review: LegalReview;
  try {
    review = await deps.legalReviews.create({
      id: deps.identifiers.next('lrv'),
      ...(parsed.submissionId === undefined ? {} : { submissionId: parsed.submissionId }),
      ...(parsed.commentId === undefined ? {} : { commentId: parsed.commentId }),
      requestedById: caller.memberId,
      reason: parsed.reason,
      status: 'open',
      requestedAt: now,
      reviewAt: legalReviewDateOf(now),
      ...(parsed.attachmentIds.length === 0
        ? {}
        : { reportedAttachmentIds: parsed.attachmentIds }),
    });
  } catch {
    return legalFailure(
      'SERVICE_DEGRADED',
      'LEGAL_REVIEW_STORE_UNAVAILABLE',
      'The legal case could not be recorded. Try again in a moment.',
    );
  }

  const refusedAudit = await appendLegalAudit(deps, {
    actorId: caller.memberId,
    actorRole: 'member',
    action: 'legal.review_requested',
    entityType: 'LegalReview',
    entityId: review.id,
    reason: 'CONTENT_REPORTED',
    occurredAt: now,
    ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
  });
  if (refusedAudit !== null) return refusedAudit;

  await emitLegalAnalytics(deps, [
    {
      name: 'legal_review_requested',
      properties: {
        case_type: parsed.submissionId === undefined ? 'comment' : 'submission',
        source: 'report',
      },
      subject: { kind: 'member', memberId: caller.memberId },
    },
  ]);

  const answer: ContentReported = { ok: true, legalReview: projectReported(review) };
  if (input.idempotencyKey !== undefined) {
    await recordAnswer(deps, input.idempotencyKey, fingerprint, answer, now);
  }
  return answer;
}

/** Validates the item and the reason before any store is touched (`C-022` names them all at once). */
function readReport(input: ReportContentInput): ParsedReport {
  const fields: Record<string, LegalFieldReason> = {};
  const hasSubmission =
    input.submissionId !== undefined && input.submissionId !== null && input.submissionId !== '';
  const hasComment =
    input.commentId !== undefined && input.commentId !== null && input.commentId !== '';

  if (hasSubmission === hasComment) {
    fields['submissionId'] = 'EXACTLY_ONE_OF';
    fields['commentId'] = 'EXACTLY_ONE_OF';
  } else if (hasSubmission && !isSubmissionId(input.submissionId)) {
    fields['submissionId'] = 'PATTERN_MISMATCH';
  } else if (hasComment && !isCommentId(input.commentId)) {
    fields['commentId'] = 'PATTERN_MISMATCH';
  }

  const reason = readRequiredText(input.reason, 'reason', LEGAL_REASON_MAX_LENGTH);
  if (!reason.ok) fields[reason.field] = reason.reason;

  const attachmentIds = readReportedAttachmentIds(input.attachmentIds);
  if (!attachmentIds.ok) {
    fields['attachmentIds'] = attachmentIds.reason;
  } else if (hasComment && attachmentIds.value.length > 0) {
    fields['attachmentIds'] = 'ENUM_MISMATCH';
  }

  if (Object.keys(fields).length > 0) return { ok: false, fields };
  if (!reason.ok || !attachmentIds.ok) {
    // Unreachable: a missing reason or a bad list populated `fields` above.
    return { ok: false, fields };
  }
  return {
    ok: true,
    ...(hasSubmission && typeof input.submissionId === 'string'
      ? { submissionId: input.submissionId }
      : {}),
    ...(hasComment && typeof input.commentId === 'string' ? { commentId: input.commentId } : {}),
    attachmentIds: attachmentIds.value,
    reason: reason.value,
  };
}

/** Reads the reported media identifiers: at most six, each in the `att_` form (`C-022`). */
function readReportedAttachmentIds(
  value: unknown,
): { readonly ok: true; readonly value: readonly string[] } | {
  readonly ok: false;
  readonly reason: LegalFieldReason;
} {
  if (value === undefined || value === null) return { ok: true, value: [] };
  if (!Array.isArray(value)) return { ok: false, reason: 'PATTERN_MISMATCH' };
  if (value.length > 6) return { ok: false, reason: 'OUT_OF_BAND' };
  const ids: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || !ATTACHMENT_ID_PATTERN.test(item)) {
      return { ok: false, reason: 'PATTERN_MISMATCH' };
    }
    ids.push(item);
  }
  return { ok: true, value: ids };
}

/**
 * Confirms every reported identifier belongs to the named submission (`C-022`).
 *
 * A report about media opens the same submission-level case, and the case names the media by identifier
 * rather than carrying them. An identifier that belongs to another submission, or is still held with a
 * draft, is refused rather than filed against the wrong item.
 */
async function verifyReportedMedia(
  deps: LegalPorts,
  parsed: Extract<ParsedReport, { ok: true }>,
): Promise<LegalFailure | null> {
  if (parsed.attachmentIds.length === 0) return null;
  if (parsed.submissionId === undefined) {
    return legalFailure(
      'VALIDATION_FAILED',
      'CONTENT_REPORT_INVALID',
      'Only a submission carries media a report can name.',
      { attachmentIds: 'ENUM_MISMATCH' },
    );
  }
  if (deps.media === undefined) {
    return legalFailure(
      'SERVICE_DEGRADED',
      'MEDIA_STORE_UNAVAILABLE',
      'The submission’s media could not be read, so no report was recorded.',
    );
  }

  let media: Awaited<ReturnType<NonNullable<LegalPorts['media']>['listForSubmission']>>;
  try {
    media = await deps.media.listForSubmission(parsed.submissionId);
  } catch {
    return legalFailure(
      'SERVICE_DEGRADED',
      'MEDIA_STORE_UNAVAILABLE',
      'The submission’s media could not be read, so no report was recorded.',
    );
  }
  const carried = new Set(media.map((row) => row.attachmentId));
  const foreign = parsed.attachmentIds.find((id) => !carried.has(id));
  if (foreign !== undefined) {
    return legalFailure(
      'POLICY_VIOLATION',
      'ATTACHMENT_NOT_ON_SUBMISSION',
      'One of the media you named does not belong to this submission.',
    );
  }
  return null;
}

/** Confirms the reported item exists, answering `NOT_FOUND` when it does not (`C-022`). */
async function readTarget(
  deps: LegalPorts,
  parsed: Extract<ParsedReport, { ok: true }>,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly failure: ReportContentResult }> {
  if (parsed.submissionId !== undefined) {
    let submission: Awaited<ReturnType<LegalPorts['submissions']['findById']>>;
    try {
      submission = await deps.submissions.findById(parsed.submissionId);
    } catch {
      return {
        ok: false,
        failure: legalFailure(
          'SERVICE_DEGRADED',
          'SUBMISSION_STORE_UNAVAILABLE',
          'That submission could not be read, so no report was recorded.',
        ),
      };
    }
    return submission === null
      ? {
          ok: false,
          failure: legalFailure(
            'NOT_FOUND',
            'SUBMISSION_NOT_FOUND',
            'That submission does not exist.',
          ),
        }
      : { ok: true };
  }

  if (parsed.commentId !== undefined) {
    let comment: Awaited<ReturnType<LegalPorts['comments']['findById']>>;
    try {
      comment = await deps.comments.findById(parsed.commentId);
    } catch {
      return {
        ok: false,
        failure: legalFailure(
          'SERVICE_DEGRADED',
          'COMMENT_STORE_UNAVAILABLE',
          'That comment could not be read, so no report was recorded.',
        ),
      };
    }
    return comment === null
      ? {
          ok: false,
          failure: legalFailure('NOT_FOUND', 'COMMENT_NOT_FOUND', 'That comment does not exist.'),
        }
      : { ok: true };
  }

  // Unreachable: `readReport` required exactly one item.
  return {
    ok: false,
    failure: legalFailure(
      'VALIDATION_FAILED',
      'CONTENT_REPORT_INVALID',
      'A report must name exactly one item.',
    ),
  };
}

/** Consults the per-account limiter; `null` means the report may proceed (`C-022`). */
async function consumeReportLimit(
  deps: LegalPorts,
  memberId: string,
): Promise<LegalFailure | null> {
  let outcome: Awaited<ReturnType<LegalPorts['rateLimits']['consume']>>;
  try {
    outcome = await deps.rateLimits.consume({
      bucket: 'content_report',
      subject: { kind: 'member', value: memberId },
    });
  } catch {
    return legalFailure(
      'SERVICE_DEGRADED',
      'RATE_LIMIT_UNAVAILABLE',
      'The report could not be checked. Try again in a moment.',
    );
  }
  if (outcome.allowed) return null;
  return legalFailure(
    'RATE_LIMITED',
    'REPORT_RATE_LIMITED',
    'You have sent several reports in a short time. Try again when the wait is over.',
    {},
    { retryAfterSeconds: outcome.retryAfterSeconds },
  );
}

/** Projects the recorded case into the `C-022` answer, inventing no field. */
function projectReported(review: LegalReview): ContentReported['legalReview'] {
  return {
    id: review.id,
    submissionId: review.submissionId ?? null,
    commentId: review.commentId ?? null,
    requestedById: review.requestedById,
    reason: review.reason,
    reportedAttachmentIds: review.reportedAttachmentIds ?? [],
    status: 'open',
    requestedAt: review.requestedAt,
  };
}
