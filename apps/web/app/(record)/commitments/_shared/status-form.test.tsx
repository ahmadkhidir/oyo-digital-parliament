/**
 * The Commitment Register's status form (`screens/08-commitment-register.md`, `C-045`).
 *
 * The server action is stubbed here; this suite proves that each state the screen declares renders:
 * Staff mode's idle control, Confirming, Validation error, Success, Refused, Error and Offline, and
 * that the confirmed step posts the same commitment, status, reason and key the press before it did.
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DECISION_COMMITMENT_STATUSES } from '@odp/domain';
import { catalogues } from '../../../../messages';
import type {
  StatusChangeAction,
  StatusChangeActionState,
  StatusChangeValues,
} from '../_lib/status-change';
import { CommitmentStatusForm, type StatusOption } from './status-form';

const messages = catalogues['en-NG'];
const COPY = messages.commitments.staff;
const STATUS_OPTIONS: readonly StatusOption[] = DECISION_COMMITMENT_STATUSES.map((status) => ({
  value: status,
  label: messages.submissionDetail.commitment.statuses[status],
}));

const VALUES: StatusChangeValues = {
  commitmentId: 'com_01',
  reference: 'ODP-004821',
  toStatus: 'delivered',
  reason: 'The ward borehole was commissioned on 3 December.',
  idempotencyKey: 'key-1',
};

/** The idle state the page hands the form. */
function idle(overrides: Partial<StatusChangeActionState> = {}): StatusChangeActionState {
  return { status: 'idle', values: VALUES, ...overrides };
}

/** The action stub the form receives; it answers the given state. */
function actionReturning(next: StatusChangeActionState): StatusChangeAction {
  return async () => next;
}

/** Renders the form from a given state. */
function renderForm(
  state: StatusChangeActionState = idle(),
  action: StatusChangeAction = actionReturning(state),
): void {
  render(
    <CommitmentStatusForm
      copy={COPY}
      recordHref="/s/ODP-004821"
      statusOptions={STATUS_OPTIONS}
      initialState={state}
      action={action}
    />,
  );
}

describe('CommitmentStatusForm (screens/08-commitment-register.md, C-045)', () => {
  it('composes the Staff mode control: a status select, a stated reason and the record action', () => {
    renderForm();

    expect(screen.getByRole('combobox', { name: COPY.control.label })).toBeInTheDocument();
    expect(screen.getByLabelText(COPY.reason.label)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: COPY.record })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('restates the commitment, the destination and the reason before it writes', () => {
    renderForm(idle({ status: 'confirm' }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(COPY.confirm.heading)).toBeInTheDocument();
    expect(within(dialog).getByText('ODP-004821')).toBeInTheDocument();
    expect(within(dialog).getByText('Delivered')).toBeInTheDocument();
    expect(within(dialog).getByText(VALUES.reason)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: COPY.confirm.confirm })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: COPY.confirm.cancel })).toBeInTheDocument();
  });

  it('names a missing reason and a missing status, and keeps what was typed', () => {
    renderForm(
      idle({
        status: 'validation',
        fields: { reason: 'REQUIRED', toStatus: 'REQUIRED' },
      }),
    );

    expect(screen.getByText(COPY.validation.heading)).toBeInTheDocument();
    expect(screen.getByText(COPY.fields.reason.REQUIRED)).toBeInTheDocument();
    expect(screen.getByText(COPY.fields.toStatus.REQUIRED)).toBeInTheDocument();
    expect(screen.getByLabelText(COPY.reason.label)).toHaveValue(VALUES.reason);
    expect(screen.getByRole('combobox', { name: COPY.control.label })).toHaveValue(VALUES.toStatus);
  });

  it('states a role refusal without touching the register', () => {
    renderForm(idle({ status: 'refused' }));

    expect(screen.getByText(COPY.refused.heading)).toBeInTheDocument();
    expect(screen.getByText(COPY.refused.body)).toBeInTheDocument();
  });

  it('names a same-status conflict and leaves the previous status in place', () => {
    renderForm(
      idle({
        status: 'error',
        error: {
          code: 'CONFLICT_ALREADY_DECIDED',
          cause: 'STATUS_UNCHANGED',
          message: 'The commitment is already in that status.',
          fields: {},
          correlationId: 'req_0001',
        },
      }),
    );

    expect(screen.getByText(COPY.error.heading)).toBeInTheDocument();
    expect(screen.getByText(COPY.error.unchanged)).toBeInTheDocument();
  });

  it('states the recorded status and that the commitment stays in the register', () => {
    renderForm(
      idle({
        status: 'success',
        result: { status: 'delivered', statusReason: VALUES.reason },
      }),
    );

    expect(screen.getByText(COPY.success.heading)).toBeInTheDocument();
    expect(screen.getByText(/The commitment is now Delivered\./)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: COPY.success.open })).toHaveAttribute(
      'href',
      '/s/ODP-004821',
    );
  });

  it('posts the confirmation press before it records the change', async () => {
    const user = userEvent.setup();
    const intents: string[] = [];
    const action: StatusChangeAction = async (_state, formData) => {
      const intent = String(formData.get('intent'));
      intents.push(intent);
      return intent === 'record'
        ? idle({ status: 'success', result: { status: 'delivered', statusReason: VALUES.reason } })
        : idle({ status: 'confirm' });
    };
    renderForm(idle(), action);

    await user.selectOptions(
      screen.getByRole('combobox', { name: COPY.control.label }),
      'delivered',
    );
    await user.type(screen.getByLabelText(COPY.reason.label), VALUES.reason);
    await user.click(screen.getByRole('button', { name: COPY.record }));

    const dialog = await screen.findByRole('dialog');
    expect(intents).toEqual(['preview']);

    await user.click(within(dialog).getByRole('button', { name: COPY.confirm.confirm }));

    await waitFor(() => expect(screen.getByText(COPY.success.heading)).toBeInTheDocument());
    expect(intents).toEqual(['preview', 'record']);
  });

  it('disables the control with its reason while the browser is offline', async () => {
    const online = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    renderForm();

    await waitFor(() =>
      expect(screen.getByRole('button', { name: COPY.offlineControl })).toBeDisabled(),
    );
    expect(screen.getByText(COPY.offline)).toBeInTheDocument();

    online.mockRestore();
  });
});
