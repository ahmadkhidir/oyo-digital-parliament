/**
 * In-memory ports for the legal tests. Test-only: nothing here is exported from the module barrel.
 *
 * The fakes keep the same rules the adapters must keep - a decision and the item status move together,
 * a decided case cannot be decided twice unless it is being restored, the queue is ordered by request
 * time and pages with a cursor - so a use-case test exercises the rule it names without a database.
 * `packages/db` proves the SQL side separately.
 */
import type { AuditEventRecord } from '../audit/entities.ts';
import type { CacheInvalidation, CacheInvalidationPort } from '../ports/cache.ts';
import type {
  LegalAnalyticsEvent,
  LegalCaseType,
  LegalCommentItem,
  LegalDecisionStatus,
  LegalReview,
  LegalSubmissionItem,
} from './entities.ts';
import { LEGAL_QUEUE_DEFAULT_LIMIT, legalReviewDateOf } from './policies.ts';
import type {
  LegalCaseRecord,
  LegalDecisionWrite,
  LegalDecisionWriteInput,
  LegalPorts,
  LegalSubmissionMedia,
  NewLegalReview,
} from './ports.ts';

/** The fixed instant every fake answers with (`C-001` form). */
export const FAKE_NOW = '2026-11-18T09:00:00Z';

/** One notice the legal port was asked to queue. */
export interface LegalNoticeCall {
  readonly recipientMemberId: string;
  readonly reviewId: string;
  readonly caseType: LegalCaseType;
  readonly outcome: LegalDecisionStatus;
  readonly at: string;
}

/** What a test passes in. */
export interface LegalHarnessOptions {
  readonly legalReviews?: readonly LegalReview[];
  readonly submissions?: readonly LegalSubmissionItem[];
  readonly comments?: readonly LegalCommentItem[];
  /** The display name each requester is shown under; never a real name or a member identifier. */
  readonly requesterNames?: Readonly<Record<string, string>>;
  /** Whether a legal reviewer is on duty; defaults to true. */
  readonly reviewerAvailable?: boolean;
  /** Cases that follow a defamation claim (`C-054`). */
  readonly defamationClaimReviewIds?: readonly string[];
  /** Cases the campaign director has approved releasing. */
  readonly directorApprovedReviewIds?: readonly string[];
  /** The limiter's answer; defaults to allowed. */
  readonly rateLimit?: { readonly allowed: boolean; readonly retryAfterSeconds: number };
  /** The channel a notice is queued on; defaults to `sms`. */
  readonly noticeChannel?: 'sms' | 'in_product';
  /** The instant the fake clock reads, so a deadline test can move the window. */
  readonly now?: string;
  /** Makes the legal-review store throw. */
  readonly reviewStoreUnavailable?: boolean;
  /** Makes the submission and comment stores throw. */
  readonly itemStoreUnavailable?: boolean;
  /** Makes the reviewer-availability store throw. */
  readonly reviewerStoreUnavailable?: boolean;
  /** Makes the claim store throw. */
  readonly claimStoreUnavailable?: boolean;
  /** Makes the limiter throw. */
  readonly rateLimitUnavailable?: boolean;
  /** Makes the notice port refuse, which must not fail a decision (`C-054`). */
  readonly noticeUnavailable?: boolean;
  /** The media each submission carries (`FEAT-015`, `C-054`). */
  readonly media?: readonly (LegalSubmissionMedia & { readonly submissionId: string })[];
  /** Makes the media store throw, for the deletion and invalidation rules (`C-054`). */
  readonly mediaStoreUnavailable?: boolean;
  /** Makes the media cache invalidation throw, which must prevent a success answer (`C-054`). */
  readonly mediaInvalidationUnavailable?: boolean;
  /** Makes the audit append throw, for the failed-append rule (`C-090`, `NFR-028`). */
  readonly auditUnavailable?: boolean;
  /** Makes the analytics emit throw, which must not fail the write (`C-089`). */
  readonly analyticsUnavailable?: boolean;
  /** Makes the read cache throw, for the `C-075` rule that a refusal never fails the write. */
  readonly cacheUnavailable?: boolean;
  /** The invalidator a next-read test shares with its cache (`C-075`). */
  readonly cache?: CacheInvalidationPort;
}

/** The live state a test may inspect after a use case runs. */
export interface LegalHarness {
  readonly ports: LegalPorts;
  readonly audit: AuditEventRecord[];
  readonly analytics: LegalAnalyticsEvent[];
  readonly notices: LegalNoticeCall[];
  readonly reviews: LegalReview[];
  readonly submissions: LegalSubmissionItem[];
  readonly comments: LegalCommentItem[];
  readonly invalidations: CacheInvalidation[];
  readonly media: (LegalSubmissionMedia & { submissionId: string })[];
  readonly mediaInvalidations: string[];
  readonly idempotency: Map<string, { fingerprint: string; result: unknown }>;
  readonly rateLimitCalls: { bucket: string; subject: { kind: 'member'; value: string } }[];
}

/** A legal review with every schema field, for tests that only vary one. */
export function fakeLegalReview(
  overrides: Partial<LegalReview> & Pick<LegalReview, 'id' | 'requestedById' | 'reason'>,
): LegalReview {
  const requestedAt = overrides.requestedAt ?? FAKE_NOW;
  return {
    status: 'open',
    requestedAt,
    reviewAt: legalReviewDateOf(requestedAt),
    ...overrides,
  };
}

/** A submission item with every field the legal module reads. */
export function fakeSubmissionItem(
  overrides: Partial<LegalSubmissionItem> &
    Pick<LegalSubmissionItem, 'id' | 'reference' | 'authorId'>,
): LegalSubmissionItem {
  return {
    body: 'The contractor began work on the road before the tender was advertised in this ward.',
    status: 'awaiting_decision',
    ...overrides,
  };
}

/** A comment item with every field the legal module reads. */
export function fakeCommentItem(
  overrides: Partial<LegalCommentItem> & Pick<LegalCommentItem, 'id' | 'submissionId' | 'authorId'>,
): LegalCommentItem {
  return {
    body: 'The tender was never advertised, so how did this contractor get chosen?',
    status: 'published',
    ...overrides,
  };
}

/** Builds the port bundle and the state a test can assert against. */
export function createLegalHarness(options: LegalHarnessOptions = {}): LegalHarness {
  const reviews = (options.legalReviews ?? []).map((row) => ({ ...row }));
  const submissions = (options.submissions ?? []).map((row) => ({ ...row }));
  const comments = (options.comments ?? []).map((row) => ({ ...row }));
  const requesterNames = new Map(Object.entries(options.requesterNames ?? {}));
  const claims = new Set(options.defamationClaimReviewIds ?? []);
  const approvals = new Set(options.directorApprovedReviewIds ?? []);
  const audit: AuditEventRecord[] = [];
  const analytics: LegalAnalyticsEvent[] = [];
  const notices: LegalNoticeCall[] = [];
  const invalidations: CacheInvalidation[] = [];
  const media = (options.media ?? []).map((row) => ({ ...row }));
  const mediaInvalidations: string[] = [];
  const idempotency = new Map<string, { fingerprint: string; result: unknown }>();
  const rateLimitCalls: { bucket: string; subject: { kind: 'member'; value: string } }[] = [];
  const clockNow = options.now ?? FAKE_NOW;
  let identifierCounter = 0;
  let sequence = 0;

  const guardReviews = (): void => {
    if (options.reviewStoreUnavailable === true)
      throw new Error('the legal review store is unavailable');
  };
  const guardItems = (): void => {
    if (options.itemStoreUnavailable === true) throw new Error('the item store is unavailable');
  };

  const findSubmission = (submissionId: string): LegalSubmissionItem | null =>
    submissions.find((row) => row.id === submissionId) ?? null;
  const findComment = (commentId: string): LegalCommentItem | null =>
    comments.find((row) => row.id === commentId) ?? null;

  const heldTextOf = (review: LegalReview): string => {
    if (review.commentId !== undefined) return findComment(review.commentId)?.body ?? '';
    if (review.submissionId !== undefined) return findSubmission(review.submissionId)?.body ?? '';
    return '';
  };

  const displayNameOf = (requestedById: string): string => {
    const named = requesterNames.get(requestedById);
    if (named !== undefined) return named;
    return requestedById.startsWith('stf_') ? 'A staff member' : 'A resident';
  };

  const ports: LegalPorts = {
    legalReviews: {
      async findById(reviewId) {
        guardReviews();
        return reviews.find((row) => row.id === reviewId) ?? null;
      },

      async findOpenForItem(input) {
        guardReviews();
        return (
          reviews.find(
            (row) =>
              row.status === 'open' &&
              ((input.submissionId !== undefined && row.submissionId === input.submissionId) ||
                (input.commentId !== undefined && row.commentId === input.commentId)),
          ) ?? null
        );
      },

      async create(input: NewLegalReview) {
        guardReviews();
        const review: LegalReview = {
          id: input.id,
          ...(input.submissionId === undefined ? {} : { submissionId: input.submissionId }),
          ...(input.commentId === undefined ? {} : { commentId: input.commentId }),
          requestedById: input.requestedById,
          reason: input.reason,
          status: input.status,
          ...(input.publicNote === undefined ? {} : { publicNote: input.publicNote }),
          ...(input.reportedAttachmentIds === undefined
            ? {}
            : { reportedAttachmentIds: input.reportedAttachmentIds }),
          requestedAt: input.requestedAt,
          reviewAt: input.reviewAt,
        };
        reviews.push(review);
        return review;
      },

      async readQueue(query) {
        guardReviews();
        const filtered =
          query.status === undefined
            ? reviews
            : reviews.filter((row) => row.status === query.status);
        const sorted = [...filtered].sort(
          (left, right) =>
            left.requestedAt.localeCompare(right.requestedAt) || left.id.localeCompare(right.id),
        );
        const offset = parseCursor(query.cursor);
        const page = sorted.slice(offset, offset + query.limit);
        const nextOffset = offset + page.length;
        const cases: LegalCaseRecord[] = page.map((review) => ({
          review,
          heldText: heldTextOf(review),
          requestedByDisplayName: displayNameOf(review.requestedById),
        }));
        return {
          cases,
          openCount: reviews.filter((row) => row.status === 'open').length,
          nextCursor:
            nextOffset < sorted.length ? `cur_${String(nextOffset).padStart(4, '0')}` : null,
        };
      },

      async decide(input: LegalDecisionWriteInput): Promise<LegalDecisionWrite> {
        guardReviews();
        const index = reviews.findIndex((row) => row.id === input.reviewId);
        const existing = reviews[index];
        if (existing === undefined) throw new Error('the legal review is missing');
        if (
          existing.status !== 'open' &&
          !(
            input.status === 'cleared' &&
            (existing.status === 'withheld' || existing.status === 'takedown')
          )
        ) {
          throw new Error('the legal review is already decided');
        }
        const review: LegalReview = {
          ...existing,
          status: input.status,
          ...(input.reasonCategory === undefined ? {} : { reasonCategory: input.reasonCategory }),
          reviewerId: input.reviewerId,
          outcomeReason: input.outcomeReason,
          publicNote: input.publicNote,
          decidedAt: input.decidedAt,
          ...(input.mediaDeletion === undefined
            ? {}
            : { mediaDeletedAt: input.mediaDeletion.at }),
        };
        reviews[index] = review;

        let submission: LegalSubmissionItem | null = null;
        if (input.submissionStatus !== undefined && review.submissionId !== undefined) {
          const itemIndex = submissions.findIndex((row) => row.id === review.submissionId);
          const item = submissions[itemIndex];
          if (item === undefined) throw new Error('the submission is missing');
          submission = { ...item, status: input.submissionStatus };
          submissions[itemIndex] = submission;
        }

        let comment: LegalCommentItem | null = null;
        if (input.commentStatus !== undefined && review.commentId !== undefined) {
          const itemIndex = comments.findIndex((row) => row.id === review.commentId);
          const item = comments[itemIndex];
          if (item === undefined) throw new Error('the comment is missing');
          comment = { ...item, status: input.commentStatus };
          comments[itemIndex] = comment;
        }

        let attachmentCount = 0;
        let deletedCount = 0;
        if (review.submissionId !== undefined) {
          attachmentCount = media.filter(
            (row) => row.submissionId === review.submissionId,
          ).length;
          if (input.mediaDeletion !== undefined) {
            if (options.mediaStoreUnavailable === true) {
              throw new Error('the media store is unavailable');
            }
            const at = input.mediaDeletion.at;
            const targets = new Set(input.mediaDeletion.attachmentIds);
            media.forEach((row, mediaIndex) => {
              if (row.submissionId === review.submissionId && targets.has(row.attachmentId)) {
                if (row.mediaDeletedAt === undefined) {
                  media[mediaIndex] = { ...row, mediaDeletedAt: at };
                  deletedCount += 1;
                }
              }
            });
          }
        }

        return { review, submission, comment, media: { attachmentCount, deletedCount } };
      },

      async setReviewAt(input) {
        guardReviews();
        const index = reviews.findIndex((row) => row.id === input.reviewId);
        const existing = reviews[index];
        if (existing === undefined) throw new Error('the legal review is missing');
        const review: LegalReview = { ...existing, reviewAt: input.reviewAt };
        reviews[index] = review;
        return review;
      },
    },

    submissions: {
      async findById(submissionId) {
        guardItems();
        return findSubmission(submissionId);
      },
    },

    comments: {
      async findById(commentId) {
        guardItems();
        return findComment(commentId);
      },
    },

    media: {
      async listForSubmission(submissionId) {
        if (options.mediaStoreUnavailable === true) {
          throw new Error('the media store is unavailable');
        }
        return media.filter((row) => row.submissionId === submissionId);
      },
      async invalidateForSubmission(input) {
        if (options.mediaInvalidationUnavailable === true) {
          throw new Error('the media cache could not be cleared');
        }
        mediaInvalidations.push(input.submissionId);
      },
    },

    reviewers: {
      async isAvailable() {
        if (options.reviewerStoreUnavailable === true) {
          throw new Error('the reviewer register is unavailable');
        }
        return options.reviewerAvailable ?? true;
      },
    },

    claims: {
      async isDefamationClaim(reviewId) {
        if (options.claimStoreUnavailable === true)
          throw new Error('the claim store is unavailable');
        return claims.has(reviewId);
      },
      async hasDirectorApproval(reviewId) {
        if (options.claimStoreUnavailable === true)
          throw new Error('the claim store is unavailable');
        return approvals.has(reviewId);
      },
    },

    rateLimits: {
      async consume(input) {
        if (options.rateLimitUnavailable === true) throw new Error('the limiter is unavailable');
        rateLimitCalls.push({ bucket: input.bucket, subject: input.subject });
        return options.rateLimit ?? { allowed: true, retryAfterSeconds: 0 };
      },
    },

    notices: {
      async notifyOutcome(input) {
        if (options.noticeUnavailable === true) throw new Error('the notice queue is unavailable');
        notices.push({ ...input });
        return { queued: true, channel: options.noticeChannel ?? 'sms' };
      },
    },

    idempotency: {
      async read(key) {
        return idempotency.get(key) ?? null;
      },
      async record(key, answer) {
        idempotency.set(key, { ...answer });
      },
    },

    cache: {
      async invalidate(invalidation) {
        if (options.cacheUnavailable === true) throw new Error('the read cache is unavailable');
        const outcome =
          options.cache === undefined
            ? { generation: invalidations.length + 1 }
            : await options.cache.invalidate(invalidation);
        // Recorded only once the invalidation answered: a refusal cleared nothing (`C-075`).
        invalidations.push(invalidation);
        return outcome;
      },
    },

    audit: {
      async append(event) {
        if (options.auditUnavailable === true) throw new Error('the audit log is unavailable');
        sequence += 1;
        audit.push({ ...event });
        return { sequence };
      },
    },

    analytics: {
      async emit(event) {
        if (options.analyticsUnavailable === true) throw new Error('the analytics store is down');
        analytics.push(event);
      },
    },

    clock: {
      now: () => new Date(Date.parse(clockNow)),
    },

    identifiers: {
      next: (prefix) => {
        identifierCounter += 1;
        return `${prefix}_${identifierCounter.toString(36).toUpperCase().padStart(4, '0')}`;
      },
    },
  };

  return {
    ports,
    audit,
    analytics,
    notices,
    reviews,
    submissions,
    comments,
    invalidations,
    media,
    mediaInvalidations,
    idempotency,
    rateLimitCalls,
  };
}

/** `C-001` cursor decoding for a fake page. */
function parseCursor(cursor: string | undefined): number {
  if (cursor === undefined) return 0;
  const parsed = Number.parseInt(cursor.replace(/^cur_/, ''), 10);
  return Number.isNaN(parsed) || parsed < 0 ? 0 : parsed;
}

/** The page size a fake answers with when a test passes none. */
export const DEFAULT_LEGAL_LIMIT = LEGAL_QUEUE_DEFAULT_LIMIT;
