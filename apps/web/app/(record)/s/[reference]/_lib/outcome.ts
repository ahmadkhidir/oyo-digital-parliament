/**
 * The Submission Detail's outcomes, worded once (`screens/07-submission-detail.md`, `C-001`).
 *
 * The screen's three writes answer with a redirect, so the outcome a reader sees is a token in the
 * query string. This module turns those tokens into the sentence the page renders, and maps a
 * domain refusal onto the same token set, so the refusal and the notice never drift apart.
 *
 * The wait a rate-limit refusal carries is rendered through the locale's own plural templates, and
 * the legal review's date is the date the `C-015` refusal returned, never a sentence the page
 * invents.
 */
import type { NoticeTone } from '@odp/ui';
import type {
  BackingFailure,
  DiscourseFailure,
  LegalFailure,
  ModerationFailure,
  SubmissionFailure,
} from '@odp/domain';
import { formatWait, interpolate } from '../../../../../lib/i18n/format';
import type { LaunchLocale, Messages } from '../../../../../messages';

/** One notice the screen renders, already translated. */
export interface DetailNotice {
  readonly tone: NoticeTone;
  readonly role: 'alert' | 'status';
  readonly title?: string;
  readonly message: string;
  readonly action?: { readonly href: string; readonly label: string };
}

/** The successful write a redirect reports. */
export type DetailOutcomeStatus =
  | 'backed'
  | 'backing_withdrawn'
  | 'submission_withdrawn'
  | 'comment_posted'
  | 'comment_held'
  | 'comment_queued'
  | 'comment_withdrawn'
  | 'report_sent'
  | 'appeal_sent';

/** Everything a returned page reads from its address. */
export interface DetailOutcomeInput {
  readonly status: string | null;
  readonly error: string | null;
  readonly waitSeconds: number | null;
  /** The legal review's next date, already formatted for reading; only a legal-hold refusal uses it. */
  readonly reviewDate: string | null;
}

/** The wait sentence for a refused write (`C-001` `retryAfterSeconds`). */
function waitSentence(messages: Messages, locale: LaunchLocale, seconds: number | null): string {
  return formatWait(messages.wait, locale, seconds ?? 60);
}

/**
 * The token a `C-017` refusal becomes (`C-017` Failure codes).
 *
 * The author's own submission is the one refusal the screen words as an explanation rather than a
 * failure, because `FEAT-005` says the author is shown as author, not as a backer.
 */
export function backErrorToken(failure: BackingFailure): string {
  if (failure.code === 'CONFLICT_DUPLICATE_BACKING') return 'back_duplicate';
  if (failure.code === 'RATE_LIMITED') return 'back_limited';
  if (failure.code === 'POLICY_VIOLATION') {
    switch (failure.cause) {
      case 'AUTHOR_CANNOT_BACK_OWN_SUBMISSION':
        return 'back_author';
      case 'WARD_UNRESOLVED':
        return 'back_ward';
      case 'SUBMISSION_WITHDRAWN':
        return 'back_withdrawn';
      default:
        return 'back_failed';
    }
  }
  return 'back_failed';
}

/** The token a `C-018` refusal becomes. */
export function unbackErrorToken(failure: BackingFailure): string {
  if (failure.code === 'NOT_FOUND') return 'unback_missing';
  if (failure.code === 'CONFLICT_ALREADY_DECIDED') return 'unback_already';
  return 'unback_failed';
}

/** The token a `C-015` refusal becomes. */
export function withdrawErrorToken(failure: SubmissionFailure): string {
  switch (failure.code) {
    case 'LEGAL_HOLD':
      return 'withdraw_hold';
    case 'FORBIDDEN_ROLE':
      return 'withdraw_forbidden';
    case 'CONFLICT_ALREADY_DECIDED':
      return 'withdraw_already';
    case 'UNAUTHENTICATED':
      return 'session';
    default:
      return 'withdraw_failed';
  }
}

/**
 * The token a `C-019` refusal becomes.
 *
 * A malformed comment carries a field reason, which the returned page renders under the control;
 * the whole-attempt sentence says the comment was not posted.
 */
export function commentErrorToken(failure: DiscourseFailure): string {
  if (failure.code === 'VALIDATION_FAILED') return 'comment_invalid';
  if (failure.code === 'RATE_LIMITED') return 'comment_limited';
  if (failure.code === 'POLICY_VIOLATION') {
    switch (failure.cause) {
      case 'THREAD_LOCKED':
        return 'comment_locked';
      case 'SUBMISSION_WITHDRAWN':
        return 'comment_submission_withdrawn';
      default:
        return 'comment_failed';
    }
  }
  if (failure.code === 'UNAUTHENTICATED') return 'session';
  return 'comment_failed';
}

/** The token a `C-020` refusal becomes. */
export function commentWithdrawErrorToken(failure: DiscourseFailure): string {
  switch (failure.code) {
    case 'LEGAL_HOLD':
      return 'comment_withdraw_hold';
    case 'FORBIDDEN_ROLE':
      return 'comment_withdraw_forbidden';
    case 'CONFLICT_ALREADY_DECIDED':
      return failure.cause === 'COMMENT_REMOVED'
        ? 'comment_withdraw_removed'
        : 'comment_withdraw_already';
    case 'UNAUTHENTICATED':
      return 'session';
    default:
      return 'comment_withdraw_failed';
  }
}

/** The token a `C-022` refusal becomes. */
export function reportErrorToken(failure: LegalFailure): string {
  switch (failure.code) {
    case 'VALIDATION_FAILED':
      return 'report_invalid';
    case 'LEGAL_HOLD':
      return 'report_hold';
    case 'RATE_LIMITED':
      return 'report_limited';
    case 'UNAUTHENTICATED':
      return 'session';
    default:
      return 'report_failed';
  }
}

/** The token a `C-021` refusal becomes. */
export function appealErrorToken(failure: ModerationFailure): string {
  switch (failure.code) {
    case 'VALIDATION_FAILED':
      return 'appeal_invalid';
    case 'FORBIDDEN_ROLE':
      return 'appeal_forbidden';
    case 'POLICY_VIOLATION':
      return failure.cause === 'COMMENT_NOT_REMOVED' ? 'appeal_not_removed' : 'appeal_failed';
    case 'CONFLICT_ALREADY_DECIDED':
      return failure.cause === 'APPEAL_ALREADY_OPEN' ? 'appeal_open' : 'appeal_decided';
    case 'UNAUTHENTICATED':
      return 'session';
    default:
      return 'appeal_failed';
  }
}

/**
 * The sentence a field-level refusal puts under its control (`C-001`).
 *
 * The token set is the contract's, not a sentence the action invents; an unknown token still says
 * something a reader can act on rather than leaving the control unmarked.
 */
export function fieldReasonMessage(messages: Messages, reason: string | null): string | null {
  if (reason === null) return null;
  const fields = messages.submissionDetail.errors.fields;
  switch (reason) {
    case 'REQUIRED':
      return fields.required;
    case 'TOO_SHORT':
      return fields.tooShort;
    case 'TOO_LONG':
      return fields.tooLong;
    default:
      return fields.check;
  }
}

/** The success token for a write, or `null` when the outcome is not one. */
export function outcomeStatus(value: string | null): DetailOutcomeStatus | null {
  switch (value) {
    case 'backed':
    case 'backing_withdrawn':
    case 'submission_withdrawn':
    case 'comment_posted':
    case 'comment_held':
    case 'comment_queued':
    case 'comment_withdrawn':
    case 'report_sent':
    case 'appeal_sent':
      return value;
    default:
      return null;
  }
}

/** The sentence a successful write reports, or `null`. */
function statusNotice(copy: Messages['submissionDetail'], status: DetailOutcomeStatus): DetailNotice {
  switch (status) {
    case 'backed':
      return { tone: 'success', role: 'status', message: copy.notices.backed };
    case 'backing_withdrawn':
      return { tone: 'success', role: 'status', message: copy.notices.backingWithdrawn };
    case 'submission_withdrawn':
      return { tone: 'success', role: 'status', message: copy.notices.submissionWithdrawn };
    case 'comment_posted':
      return { tone: 'success', role: 'status', message: copy.notices.commentPosted };
    case 'comment_held':
      return {
        tone: 'warning',
        role: 'status',
        title: copy.discussion.heldHeading,
        message: copy.notices.commentHeld,
      };
    case 'comment_queued':
      return { tone: 'info', role: 'status', message: copy.notices.commentQueued };
    case 'comment_withdrawn':
      return { tone: 'success', role: 'status', message: copy.notices.commentWithdrawn };
    case 'report_sent':
      return { tone: 'success', role: 'status', message: copy.notices.reportSent };
    case 'appeal_sent':
      return { tone: 'success', role: 'status', message: copy.notices.appealSent };
  }
}

/**
 * Describes the outcome a returned page renders.
 *
 * @param messages - The locale's catalogue.
 * @param locale - The locale in force.
 * @param input - The address's status and error tokens and their formatted values.
 */
export function noticeForOutcome(
  messages: Messages,
  locale: LaunchLocale,
  input: DetailOutcomeInput,
): DetailNotice | null {
  const copy = messages.submissionDetail;
  const status = outcomeStatus(input.status);
  if (status !== null) return statusNotice(copy, status);

  const error = input.error;
  if (error === null) return null;
  const errors = copy.errors;
  const discussion = copy.discussion;
  switch (error) {
    case 'session':
      return { tone: 'error', role: 'alert', message: errors.session };
    case 'back_author':
      return { tone: 'info', role: 'status', message: errors.backAuthor };
    case 'back_duplicate':
      return { tone: 'info', role: 'status', message: errors.backDuplicate };
    case 'back_ward':
      return {
        tone: 'warning',
        role: 'alert',
        message: errors.backWard,
        action: { href: '/join/ward', label: copy.backing.wardResolve },
      };
    case 'back_withdrawn':
      return { tone: 'warning', role: 'alert', message: errors.backWithdrawn };
    case 'back_limited':
      return {
        tone: 'warning',
        role: 'alert',
        message: interpolate(errors.backLimited, {
          wait: waitSentence(messages, locale, input.waitSeconds),
        }),
      };
    case 'back_failed':
      return { tone: 'error', role: 'alert', message: errors.backFailed };
    case 'unback_missing':
      return { tone: 'warning', role: 'alert', message: errors.unbackMissing };
    case 'unback_already':
      return { tone: 'warning', role: 'alert', message: errors.unbackAlready };
    case 'unback_failed':
      return { tone: 'error', role: 'alert', message: errors.unbackFailed };
    case 'withdraw_forbidden':
      return { tone: 'warning', role: 'alert', message: errors.withdrawForbidden };
    case 'withdraw_already':
      return { tone: 'warning', role: 'alert', message: errors.withdrawAlready };
    case 'withdraw_hold':
      return {
        tone: 'warning',
        role: 'alert',
        message:
          input.reviewDate === null
            ? errors.withdrawFailed
            : interpolate(errors.withdrawHold, { date: input.reviewDate }),
      };
    case 'withdraw_failed':
      return { tone: 'error', role: 'alert', message: errors.withdrawFailed };
    case 'comment_invalid':
      return { tone: 'error', role: 'alert', message: discussion.errors.invalid };
    case 'comment_locked':
      return { tone: 'warning', role: 'alert', message: discussion.errors.locked };
    case 'comment_submission_withdrawn':
      return { tone: 'warning', role: 'alert', message: discussion.errors.submissionWithdrawn };
    case 'comment_limited':
      return {
        tone: 'warning',
        role: 'alert',
        message: interpolate(discussion.errors.limited, {
          wait: waitSentence(messages, locale, input.waitSeconds),
        }),
      };
    case 'comment_failed':
      return { tone: 'error', role: 'alert', message: discussion.errors.failed };
    case 'comment_withdraw_forbidden':
      return { tone: 'warning', role: 'alert', message: discussion.errors.withdrawForbidden };
    case 'comment_withdraw_removed':
      return { tone: 'warning', role: 'alert', message: discussion.errors.withdrawRemoved };
    case 'comment_withdraw_already':
      return { tone: 'warning', role: 'alert', message: discussion.errors.withdrawAlready };
    case 'comment_withdraw_hold':
      return {
        tone: 'warning',
        role: 'alert',
        message:
          input.reviewDate === null
            ? discussion.errors.withdrawFailed
            : interpolate(discussion.errors.withdrawHold, { date: input.reviewDate }),
      };
    case 'comment_withdraw_failed':
      return { tone: 'error', role: 'alert', message: discussion.errors.withdrawFailed };
    case 'report_invalid':
      return { tone: 'error', role: 'alert', message: discussion.report.errors.invalid };
    case 'report_hold':
      return {
        tone: 'warning',
        role: 'alert',
        message:
          input.reviewDate === null
            ? discussion.report.errors.holdUnknown
            : interpolate(discussion.report.errors.hold, { date: input.reviewDate }),
      };
    case 'report_limited':
      return {
        tone: 'warning',
        role: 'alert',
        message: interpolate(discussion.report.errors.limited, {
          wait: waitSentence(messages, locale, input.waitSeconds),
        }),
      };
    case 'report_failed':
      return { tone: 'error', role: 'alert', message: discussion.report.errors.failed };
    case 'appeal_invalid':
      return { tone: 'error', role: 'alert', message: discussion.appeal.errors.invalid };
    case 'appeal_forbidden':
      return { tone: 'warning', role: 'alert', message: discussion.appeal.errors.forbidden };
    case 'appeal_not_removed':
      return { tone: 'warning', role: 'alert', message: discussion.appeal.errors.notRemoved };
    case 'appeal_open':
      return { tone: 'warning', role: 'alert', message: discussion.appeal.errors.open };
    case 'appeal_decided':
      return { tone: 'warning', role: 'alert', message: discussion.appeal.errors.decided };
    case 'appeal_failed':
      return { tone: 'error', role: 'alert', message: discussion.appeal.errors.failed };
    default:
      return null;
  }
}

/** Whether a token names a refusal the page words (used to drop an unrecognised address). */
export function isKnownErrorToken(value: string | null): boolean {
  if (value === null) return false;
  return [
    'session',
    'back_author',
    'back_duplicate',
    'back_ward',
    'back_withdrawn',
    'back_limited',
    'back_failed',
    'unback_missing',
    'unback_already',
    'unback_failed',
    'withdraw_forbidden',
    'withdraw_already',
    'withdraw_hold',
    'withdraw_failed',
    'comment_invalid',
    'comment_locked',
    'comment_submission_withdrawn',
    'comment_limited',
    'comment_failed',
    'comment_withdraw_forbidden',
    'comment_withdraw_removed',
    'comment_withdraw_already',
    'comment_withdraw_hold',
    'comment_withdraw_failed',
    'report_invalid',
    'report_hold',
    'report_limited',
    'report_failed',
    'appeal_invalid',
    'appeal_forbidden',
    'appeal_not_removed',
    'appeal_open',
    'appeal_decided',
    'appeal_failed',
  ].includes(value);
}
