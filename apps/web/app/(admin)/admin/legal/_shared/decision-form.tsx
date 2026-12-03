'use client';

/**
 * The legal review decision form (`screens/18-legal-review.md`, `C-054`).
 *
 * One form, one decision: the reviewer writes the reason every outcome needs, the public note a
 * withhold or takedown publishes, and presses the decision. A validation or write refusal comes back
 * with the reason and the note exactly as they were typed, and the field that stopped it is named
 * beside its control.
 *
 * An open case offers clear, withhold and take down; a case already withheld or taken down offers
 * restore, because restoring is a new decision over the adverse one (`C-054`). The client boundary
 * carries only this interaction; the server action re-checks the session, the role and every field.
 */
import { useActionState, useEffect, useState, type ChangeEvent } from 'react';
import { Button, FieldError, Notice } from '@odp/ui';
import { LEGAL_REASON_CATEGORIES, type LegalReasonCategory } from '@odp/domain';
import type { Messages } from '../../../../../messages';
import type { LegalDecisionAction, LegalDecisionState, LegalDecisionValues } from '../actions';

/** What the form receives from the page. */
export interface LegalDecisionFormProps {
  readonly copy: Messages['staff']['legal'];
  readonly action: LegalDecisionAction;
  readonly initialState: LegalDecisionState;
  /** An open case takes the three decisions; a withheld or taken-down one takes only restore. */
  readonly mode: 'open' | 'restore';
  /** Media deletion under a legal duty is permitted only on a submission case (`C-054`). */
  readonly caseType: 'submission' | 'comment';
}

/** The field-error sentence for one control, or `null`. */
function fieldError(
  copy: Messages['staff']['legal'],
  state: LegalDecisionState,
  field: 'status' | 'reasonCategory' | 'outcomeReason' | 'publicNote',
): string | null {
  const reason = state.fields?.[field];
  if (reason === undefined) return null;
  switch (field) {
    case 'status':
      return copy.errors.status[reason as keyof typeof copy.errors.status] ?? copy.errors.generic;
    case 'reasonCategory':
      return (
        copy.errors.reasonCategory[reason as keyof typeof copy.errors.reasonCategory] ??
        copy.errors.generic
      );
    case 'outcomeReason':
      return (
        copy.errors.outcomeReason[reason as keyof typeof copy.errors.outcomeReason] ??
        copy.errors.generic
      );
    case 'publicNote':
      return (
        copy.errors.publicNote[reason as keyof typeof copy.errors.publicNote] ?? copy.errors.generic
      );
  }
}

/** The sentence for a refusal that is not a field error. */
function causeSentence(copy: Messages['staff']['legal'], cause: string | undefined): string {
  switch (cause) {
    case 'PUBLIC_NOTE_REPEATS_ALLEGATION':
      return copy.noteRepeatsAllegation;
    case 'DIRECTOR_APPROVAL_REQUIRED':
      return copy.directorApprovalRequired;
    case 'MEDIA_DELETION_NOT_PERMITTED':
      return copy.mediaDeletionNotPermitted;
    case 'COMMENT_HAS_NO_MEDIA':
      return copy.commentHasNoMedia;
    case 'MEDIA_DELETION_FAILED':
      return copy.mediaDeletionFailed;
    case 'MEDIA_INVALIDATION_FAILED':
      return copy.mediaInvalidationFailed;
    case 'CASE_ALREADY_DECIDED':
      return copy.alreadyDecided;
    case 'CASE_NOT_FOUND':
      return copy.notFound;
    case 'ROLE_NOT_PERMITTED':
      return copy.roleRefused;
    default:
      return copy.degraded;
  }
}

export function LegalDecisionForm({
  copy,
  action,
  initialState,
  mode,
  caseType,
}: LegalDecisionFormProps) {
  const [state, formAction, pending] = useActionState(action, initialState);
  const [values, setValues] = useState<LegalDecisionValues>(initialState.values);

  // A refused decision re-renders with every submitted value still in place, including on the non-JS
  // path, because the action's answer is the record of what was posted.
  useEffect(() => {
    setValues(state.values);
  }, [state]);

  const set =
    (field: 'outcomeReason' | 'publicNote') =>
    (event: ChangeEvent<HTMLTextAreaElement>) => {
      const next = event.target.value;
      setValues((current) => ({ ...current, [field]: next }));
    };

  const reasonError = fieldError(copy, state, 'outcomeReason');
  const noteError = fieldError(copy, state, 'publicNote');
  const categoryError = fieldError(copy, state, 'reasonCategory');

  return (
    <div className="flex flex-col gap-md">
      {state.status === 'validation' ? (
        <Notice role="alert" tone="error" title={copy.validationHeading}>
          {copy.validationBody}
        </Notice>
      ) : null}

      {state.status === 'error' ? (
        <Notice role="alert" tone="error" title={copy.errorHeading}>
          {causeSentence(copy, state.cause)}
        </Notice>
      ) : null}

      <form action={formAction} className="flex flex-col gap-md" noValidate>
        <input type="hidden" name="legalReviewId" value={values.legalReviewId} />
        <input type="hidden" name="idempotencyKey" value={values.idempotencyKey} />

        {/* `C-054` revision-1: a reason category is required on every decision. */}
        <div className="flex flex-col gap-xs">
          <label htmlFor="legal-reason-category" className="text-small text-text-primary">
            {copy.reasonCategoryLabel}
          </label>
          <p id="legal-reason-category-hint" className="text-small text-text-secondary">
            {copy.reasonCategoryHint}
          </p>
          <select
            id="legal-reason-category"
            name="reasonCategory"
            value={values.reasonCategory}
            onChange={(event) =>
              setValues((current) => ({ ...current, reasonCategory: event.target.value }))
            }
            required
            aria-invalid={categoryError === null ? undefined : true}
            aria-describedby={
              categoryError === null
                ? 'legal-reason-category-hint'
                : 'legal-reason-category-hint legal-reason-category-error'
            }
            className="rounded-md border border-border bg-surface px-sm py-xs text-body text-text-primary"
          >
            <option value="" disabled>
              {copy.reasonCategoryChoose}
            </option>
            {LEGAL_REASON_CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {copy.reasonCategoryOptions[category as LegalReasonCategory]}
              </option>
            ))}
          </select>
          {categoryError === null ? null : (
            <FieldError id="legal-reason-category-error">{categoryError}</FieldError>
          )}
        </div>

        <div className="flex flex-col gap-xs">
          <label htmlFor="legal-reason" className="text-small text-text-primary">
            {copy.decisionReasonLabel}
          </label>
          <p id="legal-reason-hint" className="text-small text-text-secondary">
            {copy.decisionReasonHint}
          </p>
          <textarea
            id="legal-reason"
            name="outcomeReason"
            value={values.outcomeReason}
            onChange={set('outcomeReason')}
            rows={4}
            maxLength={2000}
            required
            aria-invalid={reasonError === null ? undefined : true}
            aria-describedby={
              reasonError === null
                ? 'legal-reason-hint'
                : 'legal-reason-hint legal-reason-error'
            }
            className="rounded-md border border-border bg-surface px-sm py-xs text-body text-text-primary"
          />
          {reasonError === null ? null : <FieldError id="legal-reason-error">{reasonError}</FieldError>}
        </div>

        {mode === 'restore' ? null : (
          <div className="flex flex-col gap-xs">
            <label htmlFor="legal-note" className="text-small text-text-primary">
              {copy.publicNoteLabel}
            </label>
            <p id="legal-note-hint" className="text-small text-text-secondary">
              {copy.publicNoteHint}
            </p>
            <textarea
              id="legal-note"
              name="publicNote"
              value={values.publicNote}
              onChange={set('publicNote')}
              rows={3}
              maxLength={500}
              aria-invalid={noteError === null ? undefined : true}
              aria-describedby={
                noteError === null ? 'legal-note-hint' : 'legal-note-hint legal-note-error'
              }
              className="rounded-md border border-border bg-surface px-sm py-xs text-body text-text-primary"
            />
            {noteError === null ? null : <FieldError id="legal-note-error">{noteError}</FieldError>}
          </div>
        )}

        {/* `C-054`: the law requires the attached media removed; only with a takedown for `illegal_content`. */}
        {mode !== 'restore' && caseType === 'submission' ? (
          <label className="flex items-start gap-sm text-small text-text-primary">
            <input
              type="checkbox"
              name="deleteMediaUnderLegalDuty"
              value="on"
              checked={values.deleteMediaUnderLegalDuty}
              onChange={(event) =>
                setValues((current) => ({
                  ...current,
                  deleteMediaUnderLegalDuty: event.target.checked,
                }))
              }
              className="mt-xs"
            />
            <span className="flex flex-col gap-xs">
              {copy.mediaDeletionRequiredLabel}
              <span className="text-caption text-text-secondary">{copy.mediaDeletionRequiredHint}</span>
            </span>
          </label>
        ) : null}

        <div className="flex flex-wrap items-center gap-md">
          {mode === 'restore' ? (
            <Button
              type="submit"
              name="status"
              value="cleared"
              variant="secondary"
              isLoading={pending}
              disabled={pending}
            >
              {pending ? copy.deciding : copy.restore}
            </Button>
          ) : (
            <>
              <Button
                type="submit"
                name="status"
                value="cleared"
                variant="primary"
                isLoading={pending}
                disabled={pending}
              >
                {pending ? copy.deciding : copy.clear}
              </Button>
              <Button
                type="submit"
                name="status"
                value="withheld"
                variant="secondary"
                isLoading={pending}
                disabled={pending}
              >
                {pending ? copy.deciding : copy.withhold}
              </Button>
              <Button
                type="submit"
                name="status"
                value="takedown"
                variant="secondary"
                isLoading={pending}
                disabled={pending}
              >
                {pending ? copy.deciding : copy.takedown}
              </Button>
            </>
          )}
        </div>
      </form>
    </div>
  );
}
