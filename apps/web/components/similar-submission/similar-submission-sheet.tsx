/**
 * The Similar Submission sheet (`screens/06-submission-form.md`, `C-016`, `C-017`).
 *
 * The sheet opens when publishing a submission that resembles one already on the record in the same
 * ward. It shows the existing submission's words, its backing count and its status, and offers two
 * choices: back that record, or publish the resident's own submission anyway. Nothing is merged,
 * blocked or edited on the strength of a suggestion (`FEAT-003` Model Behavior), and neither control
 * is preselected.
 *
 * The sheet is a plain form surface: it renders as a labelled section with the two forms inside, so
 * it works with scripting disabled and needs no focus trap. The page hands it the candidate rows and
 * the server actions; it decides nothing.
 */
import type { ReactNode } from 'react';
import { Button, focusRingClasses } from '@odp/ui';
import { interpolate } from '../../lib/i18n/format';
import type { Messages } from '../../messages';
import type { SubmissionFields } from '../../app/(record)/submit/_lib/fields';
import type { SuggestedCandidate } from '../../app/(record)/submit/_lib/state-store';

/** The hidden fields a form re-posts, so the sheet never reads a server cache to publish. */
function HiddenFields({ fields }: { readonly fields: SubmissionFields }): ReactNode {
  return (
    <>
      <input type="hidden" name="type" value={fields.type} readOnly />
      <input type="hidden" name="body" value={fields.body} readOnly />
      <input type="hidden" name="pillar" value={fields.pillar} readOnly />
      <input type="hidden" name="locationText" value={fields.locationText} readOnly />
      <input type="hidden" name="locationScope" value={fields.locationScope} readOnly />
      {fields.locationScope === 'out_of_state' ? (
        <input type="hidden" name="confirmOutOfArea" value="on" readOnly />
      ) : null}
      <input type="hidden" name="costBand" value={fields.costBand} readOnly />
      <input
        type="hidden"
        name="responsibleAuthority"
        value={fields.responsibleAuthority}
        readOnly
      />
      {fields.containsNamedEntity ? (
        <input type="hidden" name="containsNamedEntity" value="on" readOnly />
      ) : null}
      {fields.draftId === null ? null : (
        <input type="hidden" name="draftId" value={fields.draftId} readOnly />
      )}
    </>
  );
}

export interface SimilarSubmissionSheetProps {
  readonly copy: Messages['submit'];
  readonly fields: SubmissionFields;
  readonly candidates: readonly SuggestedCandidate[];
  readonly echoKey: string;
  /** One idempotency key per candidate's backing form, minted by the page. */
  readonly backKeys: readonly string[];
  readonly continueIdempotencyKey: string;
  readonly backAction: (formData: FormData) => void | Promise<void>;
  readonly continueAction: (formData: FormData) => void | Promise<void>;
}

/** The sheet. */
export function SimilarSubmissionSheet({
  copy,
  fields,
  candidates,
  echoKey,
  backKeys,
  continueIdempotencyKey,
  backAction,
  continueAction,
}: SimilarSubmissionSheetProps): ReactNode {
  const headingId = 'similar-submission-heading';

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-lg rounded-md border border-primary-300 bg-primary-100 p-lg text-primary-900"
    >
      <div className="flex flex-col gap-xs">
        <h2 id={headingId} className="text-h2">
          {copy.similar.heading}
        </h2>
        <p className="max-w-prose text-body">{copy.similar.body}</p>
      </div>

      <ol className="flex flex-col gap-md">
        {candidates.map((candidate, index) => {
          const referenceId = `similar-${candidate.rank}-reference`;
          return (
            <li key={candidate.submissionId}>
              <article
                aria-labelledby={referenceId}
                className="flex flex-col gap-sm rounded-md border border-primary-300 bg-surface p-md"
              >
                <div className="flex flex-wrap items-center justify-between gap-sm">
                  <h3 id={referenceId} className="text-body-strong">
                    {interpolate(copy.similar.reference, { reference: candidate.reference })}
                  </h3>
                  <span className="text-small">
                    {candidate.status === null
                      ? copy.similar.statusUnknown
                      : copy.similar.statuses[candidate.status]}
                  </span>
                </div>
                <p className="text-body">{candidate.body}</p>
                <p className="text-small">
                  {interpolate(copy.similar.backings, { count: candidate.backingCount })}
                </p>
                <form action={backAction}>
                  <input
                    type="hidden"
                    name="idempotencyKey"
                    value={backKeys[index] ?? continueIdempotencyKey}
                    readOnly
                  />
                  <input type="hidden" name="echoKey" value={echoKey} readOnly />
                  <input type="hidden" name="reference" value={candidate.reference} readOnly />
                  <input type="hidden" name="rank" value={candidate.rank} readOnly />
                  <Button type="submit" variant="primary" aria-describedby={referenceId}>
                    {copy.similar.back}
                  </Button>
                </form>
              </article>
            </li>
          );
        })}
      </ol>

      <form action={continueAction} className="flex flex-wrap items-center gap-md">
        <HiddenFields fields={fields} />
        <input type="hidden" name="intent" value="publish" readOnly />
        <input type="hidden" name="similarChoice" value="continued" readOnly />
        <input type="hidden" name="echoKey" value={echoKey} readOnly />
        <input
          type="hidden"
          name="idempotencyKey"
          value={continueIdempotencyKey}
          readOnly
        />
        <Button type="submit" variant="secondary">
          {copy.similar.continue}
        </Button>
        <a
          href={`/submit?k=${echoKey}`}
          className={`inline-flex min-h-button items-center text-small underline underline-offset-2 ${focusRingClasses}`}
        >
          {copy.similar.discardSuggestion}
        </a>
      </form>
    </section>
  );
}
