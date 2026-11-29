/**
 * The Decision Composer's presentation model (`screens/16-decision-composer.md`, `C-041`, `C-043`,
 * `C-044`).
 *
 * The page reads the submission, the live decision, its commitment and the reservation; this module
 * turns them into the sentences the screen prints and into the form's starting values. A revision is
 * prefilled from what is live so the person changing one field does not retype the rest, and nothing
 * here decides whether a decision may publish — that stays with the domain use case.
 */
import {
  decisionDueAt,
  type Commitment,
  type Decision,
  type DecisionCaseStatus,
  type DecisionCostBand,
  type DecisionDraft,
  type DecisionDraftHolder,
  type DecisionPillar,
  type DecisionType,
  type Submission,
} from '@odp/domain';
import type { LaunchLocale, Messages } from '../../../../../messages';

/** The form's values, exactly as the controls hold them. */
export interface DecisionFormValues {
  readonly type: string;
  readonly reason: string;
  readonly owner: string;
  readonly costBand: string;
  readonly targetDate: string;
  readonly pillar: string;
  readonly authority: string;
  readonly idempotencyKey: string;
}

/** The submission panel. */
export interface ComposerSubmissionView {
  readonly reference: string;
  readonly body: string;
  readonly wardName: string | null;
  readonly statusLabel: string;
  readonly status: DecisionCaseStatus;
  readonly submittedText: string;
  readonly dueText: string;
  readonly backingText: string;
}

/** The live decision, when one exists. */
export interface ComposerExistingView {
  readonly version: number;
  readonly typeLabel: string;
  readonly publishedText: string;
  readonly reason: string;
  readonly authority: string | null;
  readonly owner: string | null;
  readonly costBandLabel: string | null;
  readonly targetDate: string | null;
  readonly pillarLabel: string | null;
}

/** A reservation this screen must state. */
export interface ComposerReservationView {
  readonly heldByAnother: boolean;
  readonly holderName: string;
  readonly reservedUntilText: string;
}

/** The whole composer, resolved for one locale. */
export interface ComposerView {
  readonly submission: ComposerSubmissionView;
  readonly existing: ComposerExistingView | null;
  readonly reservation: ComposerReservationView | null;
  readonly initialValues: DecisionFormValues;
}

/** Formats a calendar date without letting the reader's timezone move it. */
export function formatComposerCalendarDate(locale: LaunchLocale, date: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(
    new Date(`${date}T12:00:00Z`),
  );
}

/** Formats a `C-001` instant in the reader's locale. */
export function formatComposerInstant(locale: LaunchLocale, instant: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(instant));
}

/** Formats a reservation with its time, because it expires within a day. */
export function formatComposerReservation(locale: LaunchLocale, instant: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(instant),
  );
}

/** Fills a one-placeholder sentence from the catalogue. */
function fill(template: string, values: Readonly<Record<string, string | number>>): string {
  return Object.entries(values).reduce(
    (sentence, [key, value]) => sentence.replaceAll(`{${key}}`, String(value)),
    template,
  );
}

/** The pillar's published label, or the raw key when the catalogue has none. */
export function pillarLabel(copy: Messages['staff']['composer'], pillar: string): string {
  const options = copy.pillar.options as Readonly<Record<string, string>>;
  return options[pillar] ?? pillar;
}

/** The cost band's published label, or the raw key when the catalogue has none. */
export function costBandLabel(copy: Messages['staff']['composer'], band: string): string {
  const options = copy.costBand.options as Readonly<Record<string, string>>;
  return options[band] ?? band;
}

/** The decision type's published label. */
export function decisionTypeLabel(copy: Messages['staff']['composer'], type: string): string {
  switch (type) {
    case 'commit':
      return copy.type.commit;
    case 'decline':
      return copy.type.decline;
    case 'refer':
      return copy.type.refer;
    default:
      return type;
  }
}

/**
 * The values the form starts with.
 *
 * A live decision prefills the fields the revision changes; otherwise the submission's own pillar is
 * the sensible starting point and every other field is empty.
 */
export function initialFormValues(input: {
  readonly submission: Submission;
  readonly decision: Decision | null;
  readonly commitment: Commitment | null;
  /** The caller's own live draft, restored with its content (`C-041`). */
  readonly draft: DecisionDraft | null;
  readonly idempotencyKey: string;
}): DecisionFormValues {
  return {
    type: input.draft?.type ?? input.decision?.type ?? 'commit',
    reason: input.draft?.reason ?? input.decision?.reason ?? '',
    owner: input.draft?.owner ?? input.commitment?.owner ?? '',
    costBand: input.draft?.costBand ?? input.commitment?.costBand ?? '',
    targetDate: input.draft?.targetDate ?? input.commitment?.targetDate ?? '',
    pillar: input.draft?.pillar ?? input.commitment?.pillar ?? input.submission.pillar,
    authority: input.draft?.authority ?? input.decision?.authority ?? '',
    idempotencyKey: input.idempotencyKey,
  };
}

/**
 * Builds the composer's view.
 *
 * @param input - The submission, its live decision and commitment, the reservation and the reader.
 */
export function buildComposerView(input: {
  readonly copy: Messages['staff']['composer'];
  readonly queueCopy: Messages['staff']['queue'];
  readonly locale: LaunchLocale;
  readonly submission: Submission;
  readonly wardName: string | null;
  readonly backingCount: number;
  readonly checkedBackingCount: number;
  readonly decision: Decision | null;
  readonly commitment: Commitment | null;
  readonly holder: DecisionDraftHolder | null;
  readonly draft: DecisionDraft | null;
  readonly viewerStaffId: string;
  readonly idempotencyKey: string;
}): ComposerView {
  const { copy, queueCopy, locale, submission, decision, commitment, holder } = input;
  const submitted = formatComposerInstant(locale, submission.submittedAt);
  const due = formatComposerInstant(locale, decisionDueAt(submission.submittedAt));

  const backingText =
    input.backingCount === 0
      ? queueCopy.noBackings
      : input.backingCount === 1
        ? fill(queueCopy.backingsOne, { checked: input.checkedBackingCount })
        : fill(queueCopy.backings, {
            count: input.backingCount,
            checked: input.checkedBackingCount,
          });

  const reservation =
    holder === null
      ? null
      : {
          heldByAnother: holder.staffId !== input.viewerStaffId,
          holderName: holder.staffDisplayName,
          reservedUntilText: formatComposerReservation(locale, holder.reservedUntil),
        };

  return {
    submission: {
      reference: submission.reference,
      body: submission.body,
      wardName: input.wardName,
      statusLabel: queueCopy.statuses[submission.status],
      status: submission.status,
      submittedText: submitted,
      dueText: due,
      backingText,
    },
    existing:
      decision === null
        ? null
        : {
            version: decision.version,
            typeLabel: decisionTypeLabel(copy, decision.type),
            publishedText: formatComposerInstant(locale, decision.publishedAt),
            reason: decision.reason,
            authority: decision.authority ?? null,
            owner: commitment?.owner ?? null,
            costBandLabel:
              commitment === undefined || commitment === null
                ? null
                : costBandLabel(copy, commitment.costBand),
            targetDate:
              commitment === undefined || commitment === null
                ? null
                : formatComposerCalendarDate(locale, commitment.targetDate),
            pillarLabel:
              commitment === undefined || commitment === null
                ? null
                : pillarLabel(copy, commitment.pillar),
          },
    reservation,
    initialValues: initialFormValues({
      submission,
      decision,
      commitment,
      draft: input.draft,
      idempotencyKey: input.idempotencyKey,
    }),
  };
}

/** The cost bands the select offers, in schema order. */
export const COMPOSER_COST_BANDS: readonly DecisionCostBand[] = [
  'under_5m',
  '5m_to_20m',
  '20m_to_100m',
  '100m_to_500m',
  'over_500m',
  'unknown',
];

/** The pillars the select offers, in schema order. */
export const COMPOSER_PILLARS: readonly DecisionPillar[] = [
  'local_government_autonomy',
  'infrastructure',
  'health',
  'education',
  'economy_and_jobs',
  'agriculture_and_minerals',
  'security',
];

/** The decision types the radio offers, in the order the screen names them. */
export const COMPOSER_TYPES: readonly DecisionType[] = ['commit', 'decline', 'refer'];

/** The submission states that stop the composer before it renders a form. */
export function composerBlockedState(status: DecisionCaseStatus): 'withheld' | 'withdrawn' | 'out_of_area' | null {
  switch (status) {
    case 'withheld':
      return 'withheld';
    case 'withdrawn':
      return 'withdrawn';
    case 'out_of_area':
      return 'out_of_area';
    default:
      return null;
  }
}
