/**
 * `GET /api/submissions/{reference}` - submission record read (`C-023`, `FEAT-003`, `FEAT-007`,
 * `FEAT-008`, `FEAT-014`, `NFR-001`, `screens/07-submission-detail.md`).
 *
 * Public by contract. The handler parses the transport, hands the reference and the comment page to
 * the domain's `readSubmissionRecord` and prints the record's projection: the submission and its
 * ward, the live decision and the superseded ones, the commitment, the legal note and the
 * discussion.
 *
 * The read is the detail page's own seam, not a second one: `buildRecordReadPorts` wires the ports
 * bundle whose write ports refuse, so a public read can never reach one. `readSubmissionRecord`
 * stays the authority on the rules the record carries - `overdue` is derived from the clock, and a
 * held or taken-down submission answers with its legal note and no body text - so an unknown
 * reference is the domain's `NOT_FOUND` and a store that cannot answer is its `SERVICE_DEGRADED`.
 * This module adds no rule of its own; it projects the record onto the fields `C-023` names.
 *
 * The comment page follows the caller: `C-023` lets a request set `commentCursor` and
 * `commentLimit`, so the handler passes them through and lets the domain refuse a size outside
 * 1-50 with its own field map. The page fixes its size at the contract's default instead.
 *
 * Personal data: the answer carries the published display names the contract prints and no member
 * identifier. `authorId` belongs to the stored row and is not part of `C-023`'s projection, and
 * nothing here adds it.
 */
import type { NextRequest } from 'next/server';
import {
  readSubmissionRecord,
  toIsoSeconds,
  type SubmissionRecord,
  type SubmissionRecordCommitment,
  type SubmissionRecordDecision,
} from '@odp/domain';
import {
  buildRecordReadPorts,
  getDetailRuntime,
  readRecordAttachments,
} from '../../../(record)/s/[reference]/_lib/runtime';
import type { MediaView } from '../../../(record)/s/[reference]/_lib/view';
import { rateLimited } from '../../../../lib/http/rate-limit';
import { readCorrelationId } from '../../../../lib/logging';
import {
  failureResponse,
  readResponse,
  validationResponse,
} from '../../commitments/_lib/route-envelope';

export const dynamic = 'force-dynamic';

/** The submission reference a request addresses. */
interface RecordContext {
  readonly params: Promise<{ readonly reference: string }>;
}

/** One decision, projected onto the fields `C-023` prints. */
function decisionProjection(decision: SubmissionRecordDecision): object {
  return {
    id: decision.id,
    version: decision.version,
    type: decision.type,
    reason: decision.reason,
    authority: decision.authority ?? null,
    signatoryDisplayName: decision.signatoryDisplayName,
    supersedesDecisionId: decision.supersedesDecisionId ?? null,
    publishedAt: decision.publishedAt,
  };
}

/** The commitment an accepted decision created, projected onto the fields `C-023` prints. */
function commitmentProjection(commitment: SubmissionRecordCommitment): object {
  return {
    id: commitment.id,
    owner: commitment.owner,
    costBand: commitment.costBand,
    targetDate: commitment.targetDate,
    status: commitment.status,
    statusReason: commitment.statusReason ?? null,
    withdrawnByAuthor: commitment.withdrawnByAuthor,
    pillar: commitment.pillar,
    budgetLineReference: commitment.budgetLineReference ?? null,
    budgetLineAmount: commitment.budgetLineAmount ?? null,
    budgetLineConfirmedById: commitment.budgetLineConfirmedById ?? null,
    updatedAt: commitment.updatedAt,
  };
}

/**
 * The `C-023` record: the domain's `SubmissionRecord`, projected onto the contract's fields.
 *
 * Optional properties the domain omits (a record with no ward, cost band or responsible authority)
 * are omitted rather than printed as `null`, because the contract types them as values and only the
 * fields whose examples carry `null` are typed nullable there.
 */
function recordProjection(
  record: SubmissionRecord,
  attachments: readonly MediaView[],
): object {
  const submission = record.submission;
  return {
    submission: {
      id: submission.id,
      reference: submission.reference,
      authorDisplayName: submission.authorDisplayName,
      recorderDisplayName: submission.recorderDisplayName ?? null,
      ...(submission.ward === undefined
        ? {}
        : {
            ward: {
              id: submission.ward.id,
              name: submission.ward.name,
              localGovernmentArea: submission.ward.localGovernmentArea,
            },
          }),
      type: submission.type,
      body: submission.body,
      pillar: submission.pillar,
      locationText: submission.locationText,
      locationScope: submission.locationScope,
      ...(submission.costBand === undefined ? {} : { costBand: submission.costBand }),
      ...(submission.responsibleAuthority === undefined
        ? {}
        : { responsibleAuthority: submission.responsibleAuthority }),
      status: submission.status,
      source: submission.source,
      submittedAt: submission.submittedAt,
      withdrawnAt: submission.withdrawnAt ?? null,
      overdue: submission.overdue,
      attachments: attachments.map((attachment) => ({
        id: attachment.id,
        kind: attachment.kind,
        contentType: attachment.contentType,
        width: attachment.width,
        height: attachment.height,
        durationSeconds: attachment.durationSeconds,
        altText: attachment.kind === 'image' ? attachment.description : null,
        caption: attachment.kind === 'video' ? attachment.description : null,
        position: attachment.position,
        thumbnailPath: attachment.thumbnailPath,
        mediaPath: attachment.mediaPath,
        posterPath: attachment.posterPath,
      })),
      backing: {
        backingCount: submission.backing.backingCount,
        checkedBackingCount: submission.backing.checkedBackingCount,
        countState: submission.backing.countState,
        wardSpread: submission.backing.wardSpread.map((row) => ({
          wardId: row.wardId,
          count: row.count,
        })),
      },
    },
    decision: record.decision === null ? null : decisionProjection(record.decision),
    supersededDecisions: record.supersededDecisions.map(decisionProjection),
    commitment: record.commitment === null ? null : commitmentProjection(record.commitment),
    legalNote: record.legalNote,
    discussion: {
      locked: record.discussion.locked,
      // `C-023` fixes no item shape; the record shows a comment's published words, its author's
      // display name and when it was written, and never its moderation state (`C-073`).
      comments: record.discussion.comments.map((comment) => ({
        id: comment.id,
        body: comment.body,
        authorDisplayName: comment.authorDisplayName,
        createdAt: comment.createdAt,
      })),
    },
  };
}

/**
 * Reads the caller's comment page size.
 *
 * A value outside a whole number is passed on as `NaN` rather than parsed leniently, so the domain's
 * own `commentLimit` refusal reports `OUT_OF_BAND` with its field map instead of the boundary
 * accepting `7abc` as seven (`C-023`, `C-001`).
 */
function commentLimitOf(raw: string | null): number | undefined {
  if (raw === null) return undefined;
  return /^[0-9]{1,3}$/.test(raw) ? Number.parseInt(raw, 10) : Number.NaN;
}

/** Answers one submission record. */
async function handleGet(request: NextRequest, context: RecordContext): Promise<Response> {
  const correlation = readCorrelationId(request.headers);
  const correlationId = correlation.correlationId;
  if (!correlation.ok) {
    return validationResponse(
      'CORRELATION_ID_INVALID',
      'The correlation identifier is not in the contract’s form.',
      { 'X-Correlation-Id': 'PATTERN_MISMATCH' },
      correlationId,
    );
  }

  const { reference } = await context.params;
  const params = request.nextUrl.searchParams;
  const cursor = params.get('commentCursor');
  const commentLimit = commentLimitOf(params.get('commentLimit'));

  const runtime = await getDetailRuntime();
  const result = await readSubmissionRecord(
    { kind: 'public' },
    buildRecordReadPorts(runtime.database.db, runtime.platform),
    {
      reference,
      ...(cursor === null ? {} : { commentCursor: cursor }),
      ...(commentLimit === undefined ? {} : { commentLimit }),
    },
  );

  if (!result.ok) return failureResponse(result, correlationId);

  const attachments = await readRecordAttachments(
    runtime,
    result.record.submission.id,
    result.record.submission.status,
  );

  return readResponse({
    correlationId,
    asAt: toIsoSeconds(runtime.platform.clock.now()),
    data: recordProjection(result.record, attachments),
    nextCursor: result.page.nextCursor,
    hasMore: result.page.hasMore,
  });
}

/** Every answer carries the `C-001` rate-limit triple, the public read included. */
export const GET: (request: NextRequest, context: RecordContext) => Promise<Response> =
  rateLimited(handleGet);
