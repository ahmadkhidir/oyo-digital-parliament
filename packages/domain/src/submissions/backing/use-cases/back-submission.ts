/**
 * Recording one backing (`C-017`, `FEAT-005`).
 *
 * A member with a resolved ward backs a published submission once. The write stamps the member's
 * identity state and ward as they are at that instant, so the Checked share and the ward spread stay a
 * truthful record of when support was given even after the member moves or is checked.
 *
 * The concentration rule does not reject anybody: when it fires, the member's backing is recorded and
 * the published count reads `under_review` until the case clears (`C-085`). That is the difference
 * between this rule and a cap, and it is why the member is told the count is held rather than refused.
 */
import {
  submissionFailure,
  type SubmissionCaller,
  type SubmissionFailure,
} from '../../entities.ts';
import { isSubmissionReference } from '../../policies.ts';
import {
  appendSubmissionAudit,
  fingerprintOf,
  lookupReplay,
  recordAnswer,
  reusedKeyFailure,
} from '../../use-cases/support.ts';
import { requireMemberCaller } from '../../use-cases/save-submission-draft.ts';
import {
  backingFailure,
  type Backing,
  type BackingCounts,
  type BackingFailure,
} from '../entities.ts';
import { hasResolvedWard, isBackableSubmission, isOwnSubmission } from '../policies.ts';
import type { BackingPorts } from '../ports.ts';
import { emitBackingAnalytics, nowIso, readBackingCounts } from './support.ts';

/** The `C-017` request. */
export interface BackSubmissionInput {
  /** The submission's public reference. */
  readonly reference: string;
  /**
   * `C-017` says the identity state is advisory and the server stamps the authoritative value, so a
   * mismatch is ignored rather than refused. It is accepted here only so a caller that sends it is not
   * silently dropped.
   */
  readonly identityStateAtBacking?: string | null;
  /** The transport's `Idempotency-Key` (`C-001`). */
  readonly idempotencyKey?: string;
}

/** The `C-017` answer: the backing that was written and the summary it changed. */
export interface BackingRecorded {
  readonly ok: true;
  readonly backing: Backing;
  readonly counts: BackingCounts;
}

/** The `WRITE_QUEUED` answer (`C-001`): the primary store could not take the write. */
export interface BackingQueued {
  readonly ok: true;
  readonly queued: true;
  readonly queuedWriteId: string;
  readonly acceptedAt: string;
  readonly replayBy: string;
  readonly durable: true;
}

/** The `C-017` result, or the refusal that stopped it. */
export type BackSubmissionResult = BackingRecorded | BackingQueued | BackingFailure;

function isBackingRecorded(value: unknown): value is BackingRecorded {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  const backing = record['backing'];
  return (
    record['ok'] === true &&
    typeof backing === 'object' &&
    backing !== null &&
    typeof (backing as Record<string, unknown>)['id'] === 'string'
  );
}

function isBackingQueued(value: unknown): value is BackingQueued {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<string, unknown>)['ok'] === true &&
    (value as Record<string, unknown>)['queued'] === true
  );
}

function isBackSubmissionResult(value: unknown): value is BackingRecorded | BackingQueued {
  return isBackingRecorded(value) || isBackingQueued(value);
}

/**
 * Records one backing for the caller.
 *
 * @param caller - The member backing the submission.
 * @param deps - The member, submission, backing, limiter, queue, idempotency, audit, analytics, clock
 *   and identifier ports.
 * @param input - The submission reference and the transport's idempotency key.
 */
export async function backSubmission(
  caller: SubmissionCaller,
  deps: BackingPorts,
  input: BackSubmissionInput,
): Promise<BackSubmissionResult> {
  const refused = requireMemberCaller(caller);
  if (refused !== null) return refused;
  if (caller.kind !== 'member') return unexpectedCaller();

  if (!isSubmissionReference(input.reference)) {
    return backingFailure(
      'VALIDATION_FAILED',
      'SUBMISSION_REFERENCE_INVALID',
      'That reference is not one the record uses.',
      { reference: 'PATTERN_MISMATCH' },
    );
  }

  const fingerprint = fingerprintOf([input.reference]);
  if (input.idempotencyKey !== undefined) {
    const replay = await lookupReplay(
      deps,
      input.idempotencyKey,
      fingerprint,
      isBackSubmissionResult,
    );
    if (replay.kind === 'mismatch') return reusedKeyFailure();
    if (replay.kind === 'replay') return replay.result;
  }

  let member: Awaited<ReturnType<BackingPorts['members']['get']>>;
  try {
    member = await deps.members.get(caller.memberId);
  } catch {
    return backingFailure(
      'SERVICE_DEGRADED',
      'MEMBER_RECORD_UNAVAILABLE',
      'Your account could not be read, so nothing was recorded.',
    );
  }
  if (member === null) {
    return backingFailure('NOT_FOUND', 'MEMBER_NOT_FOUND', 'That account is no longer available.');
  }
  // `FEAT-005`: no ward means no ward spread, so the backing is refused until the ward is resolved.
  if (!hasResolvedWard(member)) {
    return backingFailure(
      'POLICY_VIOLATION',
      'WARD_UNRESOLVED',
      'Resolve your ward before backing a submission, so your support counts towards it.',
    );
  }

  let submission: Awaited<ReturnType<BackingPorts['submissions']['findByReference']>>;
  try {
    submission = await deps.submissions.findByReference(input.reference);
  } catch {
    return backingFailure(
      'SERVICE_DEGRADED',
      'SUBMISSION_STORE_UNAVAILABLE',
      'That submission could not be read, so nothing was recorded.',
    );
  }
  if (submission === null) {
    return backingFailure('NOT_FOUND', 'SUBMISSION_NOT_FOUND', 'That submission does not exist.');
  }
  if (!isBackableSubmission(submission)) {
    return backingFailure(
      'POLICY_VIOLATION',
      'SUBMISSION_WITHDRAWN',
      'This submission was withdrawn by its author, so it cannot be backed.',
    );
  }
  if (isOwnSubmission(submission, caller.memberId)) {
    return backingFailure(
      'POLICY_VIOLATION',
      'AUTHOR_CANNOT_BACK_OWN_SUBMISSION',
      'You wrote this submission, so the record shows you as its author rather than as a backer.',
    );
  }

  let existing: Awaited<ReturnType<BackingPorts['backings']['findLatestForMember']>>;
  try {
    existing = await deps.backings.findLatestForMember({
      submissionId: submission.id,
      memberId: caller.memberId,
    });
  } catch {
    return backingFailure(
      'SERVICE_DEGRADED',
      'BACKING_STORE_UNAVAILABLE',
      'Your backing could not be checked, so nothing was recorded.',
    );
  }
  if (existing !== null && existing.state === 'active') {
    return duplicateBacking();
  }

  // `C-017`: the cap is per account and per ward (`NFR-027`). A limiter that cannot answer refuses the
  // write as degraded rather than admitting it silently, and the answer always names the wait.
  const memberLimit = await consumeBackingRateLimit(deps, 'backing_create', {
    kind: 'member',
    value: member.id,
  });
  if (memberLimit.kind === 'degraded') {
    return backingFailure(
      'SERVICE_DEGRADED',
      'RATE_LIMIT_UNAVAILABLE',
      'The backing could not be checked. Try again in a moment.',
    );
  }
  if (!memberLimit.allowed) {
    return backingFailure(
      'RATE_LIMITED',
      'BACKING_LIMITED',
      'You have backed several submissions recently. Try again later.',
      {},
      { retryAfterSeconds: memberLimit.retryAfterSeconds },
    );
  }
  const wardLimit = await consumeBackingRateLimit(deps, 'backing_create_ward', {
    kind: 'ward',
    value: member.wardId,
  });
  if (wardLimit.kind === 'degraded') {
    return backingFailure(
      'SERVICE_DEGRADED',
      'RATE_LIMIT_UNAVAILABLE',
      'The backing could not be checked. Try again in a moment.',
    );
  }
  if (!wardLimit.allowed) {
    return backingFailure(
      'RATE_LIMITED',
      'WARD_BACKING_LIMITED',
      'Your ward has backed several submissions today. Try again later.',
      {},
      { retryAfterSeconds: wardLimit.retryAfterSeconds },
    );
  }

  const now = nowIso(deps);
  const candidate = {
    id: deps.identifiers.next('bkg'),
    submissionId: submission.id,
    memberId: member.id,
    identityStateAtBacking: member.identityState,
    wardIdAtBacking: member.wardId,
    createdAt: now,
  };

  let created: Backing | null;
  try {
    created = await deps.backings.create(candidate);
  } catch {
    // `C-001` `WRITE_QUEUED`: the member's action is not lost when the primary store will not take it,
    // and the same key replays the queue entry rather than recording a second backing.
    return queueBacking(deps, input, candidate);
  }
  if (created === null) return duplicateBacking();

  let counts: BackingCounts;
  try {
    counts = await readBackingCounts(deps, submission.id, now);
  } catch {
    return backingFailure(
      'SERVICE_DEGRADED',
      'BACKING_STORE_UNAVAILABLE',
      'The backing was recorded but its count could not be read. Reload the page.',
    );
  }

  // `C-090`, `NFR-028`: the write and its audit record commit together or not at all.
  const refusedAudit = await appendSubmissionAudit(deps, {
    actorId: caller.memberId,
    actorRole: 'member',
    action: 'backing.created',
    entityType: 'Backing',
    entityId: created.id,
    reason: 'MEMBER_BACKED_SUBMISSION',
    occurredAt: now,
    ...(caller.correlationId === undefined ? {} : { correlationId: caller.correlationId }),
  });
  if (refusedAudit !== null) return refusedAudit;

  await emitBackingAnalytics(deps, [
    {
      subject: { kind: 'member', memberId: caller.memberId },
      locale: member.locale,
      name: 'backing_recorded',
      properties: {
        submission_id: submission.id,
        identity_state_at_backing: created.identityStateAtBacking,
      },
    },
  ]);

  const answer: BackingRecorded = { ok: true, backing: created, counts };
  if (input.idempotencyKey !== undefined) {
    await recordAnswer(deps, input.idempotencyKey, fingerprint, answer, now);
  }
  return answer;
}

/** The `C-017` duplicate answer, with the field token the contract prints. */
function duplicateBacking(): BackingFailure {
  return backingFailure(
    'CONFLICT_DUPLICATE_BACKING',
    'BACKING_ALREADY_ACTIVE',
    'You have already backed this submission. Withdraw your backing if you want to remove it.',
    { submissionId: 'ALREADY_SET' },
  );
}

/** The limiter outcome, with a store failure folded into a refusal rather than an exception. */
type LimitOutcome =
  | { readonly kind: 'answered'; readonly allowed: boolean; readonly retryAfterSeconds: number }
  | { readonly kind: 'degraded' };

async function consumeBackingRateLimit(
  deps: BackingPorts,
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

/**
 * Durably queues a backing the primary store would not take (`C-001` `WRITE_QUEUED`).
 *
 * The entry carries the identifiers and the two snapshots only; it holds no name and no telephone
 * number, so a queued write is no more identifying than the backing row it becomes.
 */
async function queueBacking(
  deps: BackingPorts,
  input: BackSubmissionInput,
  candidate: {
    readonly submissionId: string;
    readonly memberId: string;
    readonly identityStateAtBacking: string;
    readonly wardIdAtBacking: string;
    readonly createdAt: string;
  },
): Promise<BackSubmissionResult> {
  if (input.idempotencyKey === undefined) {
    return backingFailure(
      'SERVICE_DEGRADED',
      'BACKING_STORE_UNAVAILABLE',
      'The backing could not be recorded. Try again in a moment.',
    );
  }
  let queued: Awaited<ReturnType<BackingPorts['queuedWrites']['enqueue']>>;
  try {
    queued = await deps.queuedWrites.enqueue({
      kind: 'backing.create',
      idempotencyKey: input.idempotencyKey,
      at: candidate.createdAt,
      payload: {
        submissionId: candidate.submissionId,
        memberId: candidate.memberId,
        identityStateAtBacking: candidate.identityStateAtBacking,
        wardIdAtBacking: candidate.wardIdAtBacking,
        createdAt: candidate.createdAt,
      },
    });
  } catch {
    return backingFailure(
      'SERVICE_DEGRADED',
      'BACKING_STORE_UNAVAILABLE',
      'The backing could not be recorded. Try again in a moment.',
    );
  }
  return {
    ok: true,
    queued: true,
    queuedWriteId: queued.queuedWriteId,
    acceptedAt: queued.acceptedAt,
    replayBy: queued.replayBy,
    durable: true,
  };
}

/** Defensive branch for the impossible caller state; never reached after the guard. */
function unexpectedCaller(): SubmissionFailure {
  return submissionFailure(
    'FORBIDDEN_ROLE',
    'CALLER_UNRESOLVED',
    'This action needs a member session.',
  );
}
