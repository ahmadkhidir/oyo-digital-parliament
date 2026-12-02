/**
 * The Submission Form's outcomes, worded once (`screens/06-submission-form.md`, `C-001`).
 *
 * A server action answers with a redirect, so the outcome a resident reads is a token in the query
 * string and an echo record holding their values. This module turns those tokens into the sentences
 * the screen renders: a whole-attempt notice, a per-field failure under its control, the out-of-area
 * confirmation, and the success panel for a publication or a backing. No component assembles a
 * sentence, and no raw enum token reaches a reader.
 */
import type { NoticeTone } from '@odp/ui';
import { formatWait } from '../../../../lib/i18n/format';
import type { LaunchLocale, Messages } from '../../../../messages';

/** The catalogue slice this module words. */
export type SubmitCopy = Messages['submit'];

/** One notice the screen renders, already translated. */
export interface NoticeView {
  readonly tone: NoticeTone;
  readonly role: 'alert' | 'status';
  readonly heading?: string;
  readonly message: string;
  readonly action?: { readonly href: string; readonly label: string };
}

/** How a publication finished (`C-014`). */
export type PublishOutcomeState = 'awaiting' | 'withheld' | 'out_of_area' | 'queued';

/** The success panel the screen renders instead of the form. */
export type OutcomePanel =
  | {
      readonly kind: 'published';
      readonly reference: string | null;
      readonly state: PublishOutcomeState;
    }
  | { readonly kind: 'backed'; readonly reference: string };

/** Everything one returned page reads. */
export interface OutcomeInput {
  readonly status: string | null;
  readonly error: string | null;
  /** `retryAfterSeconds` a rate-limit refusal carried, already parsed. */
  readonly waitSeconds: number | null;
  readonly reference: string | null;
  /** The published `Submission.status`, as the success redirect carries it. */
  readonly publishedState: string | null;
  readonly locale: LaunchLocale;
}

/** One rendered outcome: what the page puts above (or instead of) the form. */
export interface SubmitOutcome {
  readonly notice: NoticeView | null;
  readonly panel: OutcomePanel | null;
  readonly outOfAreaConfirmation: boolean;
  readonly fieldErrors: Readonly<Record<string, string>>;
}

/** The published statuses that change what the success panel says. */
const PUBLISHED_STATES: Readonly<Record<string, PublishOutcomeState>> = {
  awaiting_decision: 'awaiting',
  decided: 'awaiting',
  withheld: 'withheld',
  out_of_area: 'out_of_area',
  queued: 'queued',
};

/** Maps a returned `Submission.status` to the success panel's state. */
export function publishedStateOf(value: string | null): PublishOutcomeState {
  return value === null ? 'awaiting' : (PUBLISHED_STATES[value] ?? 'awaiting');
}

/** A `wait` sentence for a refused write (`C-001` `retryAfterSeconds`). */
function waitSentence(
  messages: Messages,
  locale: LaunchLocale,
  seconds: number | null,
): string {
  return formatWait(messages.wait, locale, seconds ?? 60);
}

/** The translated sentence for one field failure (`C-014` `fields`). */
export function fieldMessage(copy: SubmitCopy, field: string, reason: string): string {
  if (field === 'similarSubmissionChoice') return copy.errors.generic;
  const table = copy.errors[field as keyof SubmitCopy['errors']];
  if (table === undefined || typeof table === 'string') return copy.errors.generic;
  return (table as Readonly<Record<string, string>>)[reason] ?? copy.errors.generic;
}

/** The per-field sentences the page renders under the controls, keyed by control id. */
export function fieldMessages(
  copy: SubmitCopy,
  fields: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> {
  const messages: Record<string, string> = {};
  for (const [field, reason] of Object.entries(fields)) {
    messages[field] = fieldMessage(copy, field, reason);
  }
  return messages;
}

/**
 * Describes the outcome a returned page renders.
 *
 * A refusal names the field tokens under their controls and states the whole attempt once; a
 * success renders its panel instead of the form, because there is nothing left to correct.
 */
export function describeOutcome(
  messages: Messages,
  input: OutcomeInput,
): SubmitOutcome {
  const copy = messages.submit;

  if (input.status === 'published') {
    const reference =
      input.reference !== null && /^ODP-[0-9]{6}$/.test(input.reference) ? input.reference : null;
    return {
      notice: null,
      panel: {
        kind: 'published',
        reference,
        state: publishedStateOf(input.publishedState),
      },
      outOfAreaConfirmation: false,
      fieldErrors: {},
    };
  }

  if (input.status === 'backed') {
    const reference =
      input.reference !== null && /^ODP-[0-9]{6}$/.test(input.reference) ? input.reference : null;
    if (reference !== null) {
      return {
        notice: null,
        panel: { kind: 'backed', reference },
        outOfAreaConfirmation: false,
        fieldErrors: {},
      };
    }
  }

  if (input.status === 'draft_saved') {
    return {
      notice: { tone: 'success', role: 'status', message: copy.draftSaved },
      panel: null,
      outOfAreaConfirmation: false,
      fieldErrors: {},
    };
  }

  if (input.status === 'draft_discarded') {
    return {
      notice: { tone: 'neutral', role: 'status', message: copy.draftDiscarded },
      panel: null,
      outOfAreaConfirmation: false,
      fieldErrors: {},
    };
  }

  const error = input.error;
  if (error === 'draft_expired' || error === 'draft_missing') {
    return {
      notice: {
        tone: 'warning',
        role: 'alert',
        message: error === 'draft_expired' ? copy.draftExpired : copy.draftMissing,
        action: { href: '/submit?fresh=1', label: copy.startFresh },
      },
      panel: null,
      outOfAreaConfirmation: false,
      fieldErrors: {},
    };
  }
  if (error === 'draft_unavailable') {
    return {
      notice: {
        tone: 'warning',
        role: 'alert',
        message: copy.draftUnavailable,
        action: { href: '/submit', label: copy.retry },
      },
      panel: null,
      outOfAreaConfirmation: false,
      fieldErrors: {},
    };
  }
  if (error === 'draft_held') {
    return {
      notice: { tone: 'warning', role: 'alert', message: copy.draftHeld },
      panel: null,
      outOfAreaConfirmation: false,
      fieldErrors: {},
    };
  }
  if (error === 'draft_failed') {
    return {
      notice: { tone: 'error', role: 'alert', message: copy.draftSaveFailed },
      panel: null,
      outOfAreaConfirmation: false,
      fieldErrors: {},
    };
  }
  if (error === 'rate_limited') {
    return {
      notice: {
        tone: 'warning',
        role: 'alert',
        heading: copy.rateLimited.heading,
        message: copy.rateLimited.body.replace(
          '{wait}',
          waitSentence(messages, input.locale, input.waitSeconds),
        ),
      },
      panel: null,
      outOfAreaConfirmation: false,
      fieldErrors: {},
    };
  }
  if (error === 'publish_failed') {
    return {
      notice: {
        tone: 'error',
        role: 'alert',
        heading: copy.publishFailed.heading,
        message: copy.publishFailed.body,
      },
      panel: null,
      outOfAreaConfirmation: false,
      fieldErrors: {},
    };
  }
  if (error === 'attachment_processing') {
    return {
      notice: { tone: 'info', role: 'status', message: copy.upload.blocked },
      panel: null,
      outOfAreaConfirmation: false,
      fieldErrors: {},
    };
  }
  if (error === 'attachment_scan_pending') {
    return {
      notice: {
        tone: 'info',
        role: 'status',
        heading: copy.upload.processing,
        message: copy.upload.blocked,
      },
      panel: null,
      outOfAreaConfirmation: false,
      fieldErrors: {},
    };
  }
  if (error === 'attachment_failed' || error === 'attachment_unavailable') {
    return {
      notice: {
        tone: 'warning',
        role: 'alert',
        message: error === 'attachment_failed' ? copy.upload.failed : copy.upload.server,
      },
      panel: null,
      outOfAreaConfirmation: false,
      fieldErrors: {},
    };
  }
  if (error === 'attachment_refused') {
    return {
      notice: { tone: 'warning', role: 'alert', message: copy.upload.server },
      panel: null,
      outOfAreaConfirmation: false,
      fieldErrors: {},
    };
  }
  if (error === 'similar_expired') {
    return {
      notice: { tone: 'warning', role: 'alert', message: copy.similar.unavailable },
      panel: null,
      outOfAreaConfirmation: false,
      fieldErrors: {},
    };
  }
  if (error === 'out_of_area') {
    return {
      notice: null,
      panel: null,
      outOfAreaConfirmation: true,
      fieldErrors: {},
    };
  }
  if (error === 'session') {
    return {
      notice: {
        tone: 'error',
        role: 'alert',
        heading: copy.errorHeading,
        message: copy.errorBody,
      },
      panel: null,
      outOfAreaConfirmation: false,
      fieldErrors: {},
    };
  }

  const backingNotice = backingFailure(messages, error, input);
  if (backingNotice !== null) {
    return {
      notice: backingNotice,
      panel: null,
      outOfAreaConfirmation: false,
      fieldErrors: {},
    };
  }

  return { notice: null, panel: null, outOfAreaConfirmation: false, fieldErrors: {} };
}

/** The sheet's backing refusals, worded; `null` when the token names none of them. */
function backingFailure(
  messages: Messages,
  error: string | null,
  input: OutcomeInput,
): NoticeView | null {
  const copy = messages.submit;
  switch (error) {
    case 'back_failed':
    case 'back_duplicate':
    case 'back_ward':
    case 'back_withdrawn':
      return {
        tone: 'warning',
        role: 'alert',
        message:
          error === 'back_duplicate'
            ? copy.similar.backDuplicate
            : error === 'back_ward'
              ? copy.similar.backWard
              : error === 'back_withdrawn'
                ? copy.similar.backWithdrawn
                : copy.similar.backFailed,
      };
    case 'back_limited':
      return {
        tone: 'warning',
        role: 'alert',
        message: copy.similar.backLimited.replace(
          '{wait}',
          waitSentence(messages, input.locale, input.waitSeconds),
        ),
      };
    default:
      return null;
  }
}
