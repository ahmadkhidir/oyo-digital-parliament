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
import type { BackingFailure, SubmissionFailure } from '@odp/domain';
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
export type DetailOutcomeStatus = 'backed' | 'backing_withdrawn' | 'submission_withdrawn';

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

/** The success token for a write, or `null` when the outcome is not one. */
export function outcomeStatus(value: string | null): DetailOutcomeStatus | null {
  return value === 'backed' || value === 'backing_withdrawn' || value === 'submission_withdrawn'
    ? value
    : null;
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
  if (status === 'backed') {
    return { tone: 'success', role: 'status', message: copy.notices.backed };
  }
  if (status === 'backing_withdrawn') {
    return { tone: 'success', role: 'status', message: copy.notices.backingWithdrawn };
  }
  if (status === 'submission_withdrawn') {
    return { tone: 'success', role: 'status', message: copy.notices.submissionWithdrawn };
  }

  const error = input.error;
  if (error === null) return null;
  const errors = copy.errors;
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
  ].includes(value);
}
