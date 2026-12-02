'use client';

/**
 * The moderation log's decision form (`screens/17-moderation-log.md`, `C-052`).
 *
 * The three outcomes are one form: the reviewer writes the reason, names the second reviewer when the
 * case moves, and presses uphold, reverse or reassign. A validation or write refusal comes back with the
 * reason exactly as it was typed, and the field that stopped it is named beside its control.
 *
 * The client boundary carries only this interaction. The appeal, the reviewer's role and every field
 * are re-checked by the server action at its own boundary.
 */
import { useActionState, useEffect, useState, type ChangeEvent } from 'react';
import { Button, FieldError, Notice } from '@odp/ui';
import type { Messages } from '../../../../../messages';
import type {
  ModerationDecisionAction,
  ModerationDecisionState,
  ModerationDecisionValues,
} from '../actions';

/** What the form receives from the page. */
export interface ModerationDecisionFormProps {
  readonly copy: Messages['staff']['moderation'];
  readonly action: ModerationDecisionAction;
  readonly initialState: ModerationDecisionState;
}

/** The field-error sentence for one control, or `null`. */
function fieldError(
  copy: Messages['staff']['moderation'],
  state: ModerationDecisionState,
  field: keyof ModerationDecisionValues,
): string | null {
  const reason = state.fields?.[field];
  if (reason === undefined) return null;
  switch (field) {
    case 'status':
      return copy.errors.status[reason as keyof typeof copy.errors.status] ?? copy.errors.generic;
    case 'outcomeReason':
      return (
        copy.errors.outcomeReason[reason as keyof typeof copy.errors.outcomeReason] ??
        copy.errors.generic
      );
    case 'assignedReviewerId':
      return (
        copy.errors.assignedReviewerId[reason as keyof typeof copy.errors.assignedReviewerId] ??
        copy.errors.generic
      );
    default:
      return copy.errors.generic;
  }
}

/** The sentence for a refusal that is not a field error. */
function causeSentence(copy: Messages['staff']['moderation'], cause: string | undefined): string {
  switch (cause) {
    case 'REVIEWER_CONFLICT':
      return copy.recusal;
    case 'APPEAL_ALREADY_DECIDED':
      return copy.alreadyDecided;
    case 'LEGAL_HOLD':
      return copy.legalHold;
    case 'ROLE_NOT_PERMITTED':
      return copy.roleRefused;
    default:
      return copy.degraded;
  }
}

export function ModerationDecisionForm({
  copy,
  action,
  initialState,
}: ModerationDecisionFormProps) {
  const [state, formAction, pending] = useActionState(action, initialState);
  const [values, setValues] = useState<ModerationDecisionValues>(initialState.values);

  // A refused decision re-renders with every submitted value still in place, including on the non-JS
  // path, because the action's answer is the record of what was posted.
  useEffect(() => {
    setValues(state.values);
  }, [state]);

  const set =
    (field: keyof ModerationDecisionValues) =>
    (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const next = event.target.value;
      setValues((current) => ({ ...current, [field]: next }));
    };

  const reasonError = fieldError(copy, state, 'outcomeReason');
  const assigneeError = fieldError(copy, state, 'assignedReviewerId');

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
        <input type="hidden" name="appealId" value={values.appealId} />
        <input type="hidden" name="idempotencyKey" value={values.idempotencyKey} />

        <div className="flex flex-col gap-xs">
          <label htmlFor="moderation-reason" className="text-small text-text-primary">
            {copy.decisionReasonLabel}
          </label>
          <p id="moderation-reason-hint" className="text-small text-text-secondary">
            {copy.decisionReasonHint}
          </p>
          <textarea
            id="moderation-reason"
            name="outcomeReason"
            value={values.outcomeReason}
            onChange={set('outcomeReason')}
            rows={4}
            maxLength={1000}
            required
            aria-invalid={reasonError === null ? undefined : true}
            aria-describedby={
              reasonError === null
                ? 'moderation-reason-hint'
                : 'moderation-reason-hint moderation-reason-error'
            }
            className="rounded-md border border-border bg-surface px-sm py-xs text-body text-text-primary"
          />
          {reasonError === null ? null : (
            <FieldError id="moderation-reason-error">{reasonError}</FieldError>
          )}
        </div>

        <div className="flex flex-col gap-xs">
          <label htmlFor="moderation-assignee" className="text-small text-text-primary">
            {copy.assigneeLabel}
          </label>
          <p id="moderation-assignee-hint" className="text-small text-text-secondary">
            {copy.assigneeHint}
          </p>
          <input
            id="moderation-assignee"
            name="assignedReviewerId"
            type="text"
            value={values.assignedReviewerId}
            onChange={set('assignedReviewerId')}
            autoComplete="off"
            aria-invalid={assigneeError === null ? undefined : true}
            aria-describedby={
              assigneeError === null
                ? 'moderation-assignee-hint'
                : 'moderation-assignee-hint moderation-assignee-error'
            }
            className="min-h-button rounded-md border border-border bg-surface px-sm text-body text-text-primary"
          />
          {assigneeError === null ? null : (
            <FieldError id="moderation-assignee-error">{assigneeError}</FieldError>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-md">
          <Button
            type="submit"
            name="status"
            value="upheld"
            variant="secondary"
            isLoading={pending}
            disabled={pending}
          >
            {pending ? copy.deciding : copy.uphold}
          </Button>
          <Button
            type="submit"
            name="status"
            value="reversed"
            variant="secondary"
            isLoading={pending}
            disabled={pending}
          >
            {pending ? copy.deciding : copy.reverse}
          </Button>
          <Button
            type="submit"
            name="status"
            value="reassigned"
            variant="outline"
            isLoading={pending}
            disabled={pending}
          >
            {pending ? copy.deciding : copy.reassign}
          </Button>
        </div>
      </form>
    </div>
  );
}
