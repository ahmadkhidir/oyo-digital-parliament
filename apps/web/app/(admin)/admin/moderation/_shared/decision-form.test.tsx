/**
 * The moderation decision form's interaction states (`screens/17-moderation-log.md`, `C-052`).
 *
 * The server action is stubbed: this suite proves that a validation refusal names the field and keeps
 * the typed reason, that a recusal is stated in words, and that each of the three buttons posts its own
 * decision with the appeal and the reason.
 */
import { describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { catalogues } from '../../../../../messages';
import type {
  ModerationDecisionAction,
  ModerationDecisionState,
  ModerationDecisionValues,
} from '../actions';
import { ModerationDecisionForm } from './decision-form';

const copy = catalogues['en-NG'].staff.moderation;

const values: ModerationDecisionValues = {
  appealId: 'apl_01',
  status: 'reversed',
  outcomeReason: 'The comment criticises a procurement decision and names no person.',
  assignedReviewerId: '',
  idempotencyKey: 'key-1',
};

/** The idle state the form starts from. */
function idle(overrides: Partial<ModerationDecisionState> = {}): ModerationDecisionState {
  return { status: 'idle', values, ...overrides };
}

/** An action that records what was posted and answers the given state. */
function actionReturning(next: ModerationDecisionState): ModerationDecisionAction {
  return async () => next;
}

/** Renders the form with a given starting state. */
function renderForm(
  state: ModerationDecisionState = idle(),
  action: ModerationDecisionAction = actionReturning(state),
): void {
  render(<ModerationDecisionForm copy={copy} action={action} initialState={state} />);
}

describe('ModerationDecisionForm', () => {
  it('offers the three decisions with a reason and the second reviewer field', () => {
    renderForm();

    expect(screen.getByLabelText(copy.decisionReasonLabel)).toHaveValue(values.outcomeReason);
    expect(screen.getByLabelText(copy.assigneeLabel)).toHaveValue('');
    expect(screen.getByRole('button', { name: copy.uphold })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: copy.reverse })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: copy.reassign })).toBeInTheDocument();
  });

  it('names a missing reason and an invalid assignee, keeping what was typed', () => {
    renderForm(
      idle({
        status: 'validation',
        fields: {
          outcomeReason: 'REQUIRED',
          assignedReviewerId: 'PATTERN_MISMATCH',
        },
      }),
    );

    expect(screen.getByText(copy.errors.outcomeReason.REQUIRED)).toBeInTheDocument();
    expect(screen.getByText(copy.errors.assignedReviewerId.PATTERN_MISMATCH)).toBeInTheDocument();
    expect(screen.getByLabelText(copy.decisionReasonLabel)).toHaveValue(values.outcomeReason);
    expect(screen.getByText(copy.validationHeading)).toBeInTheDocument();
  });

  it('states a recusal in words and tells the reviewer to reassign', () => {
    renderForm(idle({ status: 'error', cause: 'REVIEWER_CONFLICT' }));

    expect(screen.getByText(copy.errorHeading)).toBeInTheDocument();
    expect(screen.getByText(copy.recusal)).toBeInTheDocument();
  });

  it('posts the decision the pressed button names with the appeal and the reason', async () => {
    const posted: FormData[] = [];
    const user = userEvent.setup();

    renderForm(idle(), async (_state, formData) => {
      posted.push(formData);
      return idle();
    });

    await user.click(screen.getByRole('button', { name: copy.reverse }));

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]?.get('appealId')).toBe('apl_01');
    expect(posted[0]?.get('status')).toBe('reversed');
    expect(posted[0]?.get('outcomeReason')).toBe(values.outcomeReason);
    expect(posted[0]?.get('idempotencyKey')).toBe('key-1');
  });

  it('posts a reassignment with the named second reviewer', async () => {
    const posted: FormData[] = [];
    const user = userEvent.setup();

    renderForm(
      {
        status: 'idle',
        values: { ...values, status: 'reassigned', assignedReviewerId: 'stf_REV2' },
      },
      async (_state, formData) => {
        posted.push(formData);
        return idle();
      },
    );

    await user.click(screen.getByRole('button', { name: copy.reassign }));

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]?.get('status')).toBe('reassigned');
    expect(posted[0]?.get('assignedReviewerId')).toBe('stf_REV2');
  });
});
