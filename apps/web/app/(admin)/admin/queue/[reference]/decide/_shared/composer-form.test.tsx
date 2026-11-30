/**
 * The Decision Composer's interaction states (`screens/16-decision-composer.md`, `C-041`, `C-043`,
 * `C-044`).
 *
 * The server action is stubbed: this suite proves that each outcome the screen names renders, that the
 * type selector swaps the fields each outcome needs, and that a refusal leaves every entered value in
 * place.
 */
import { describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { catalogues } from '../../../../../../../messages';
import type { DecisionActionState } from '../actions';
import type { ComposerView, DecisionFormValues } from '../../../_lib/composer-view';
import { ComposerForm } from './composer-form';

const messages = catalogues['en-NG'];
const copy = messages.staff.composer;

const values: DecisionFormValues = {
  type: 'commit',
  reason: 'The borehole is on the 2027 water programme.',
  owner: 'Director, Water Resources, Ibadan North',
  costBand: '5m_to_20m',
  targetDate: '2027-06-30',
  pillar: 'infrastructure',
  authority: '',
  idempotencyKey: 'key-1',
};

const view: ComposerView = {
  submission: {
    reference: 'ODP-004821',
    body: 'The borehole on Oke Are has been dry since March.',
    wardName: 'Ward IV, Agbowo',
    statusLabel: 'Awaiting decision',
    status: 'awaiting_decision',
    submittedText: '18 Nov 2026',
    dueText: '9 Dec 2026',
    backingText: '55 backings, 22 checked',
  },
  existing: null,
  reservation: null,
  initialValues: values,
};

/** The action stub the form receives; it records submissions and answers the given state. */
function actionReturning(
  next: DecisionActionState,
): (state: DecisionActionState, formData: FormData) => Promise<DecisionActionState> {
  return async () => next;
}

/** The idle state the form starts from. */
function idle(overrides: Partial<DecisionActionState> = {}): DecisionActionState {
  return { status: 'idle', values, ...overrides };
}

/** Renders the form with a given starting state. */
function renderForm(state: DecisionActionState = idle()): void {
  render(
    <ComposerForm
      copy={copy}
      locale="en-NG"
      reference="ODP-004821"
      view={view}
      action={actionReturning(state)}
      initialState={state}
      supersedesDecisionId={null}
      cancelHref="/admin/queue/ODP-004821/decide"
    />,
  );
}

describe('ComposerForm', () => {
  it('swaps the fields for commit, decline and refer', () => {
    renderForm();

    expect(screen.getByLabelText(copy.owner.label)).toBeInTheDocument();
    expect(screen.getByLabelText(copy.costBand.label)).toBeInTheDocument();
    expect(screen.queryByLabelText(copy.authority.label)).not.toBeInTheDocument();

    screen.getByRole('radio', { name: /Decline/ }).click();
    expect(screen.queryByLabelText(copy.owner.label)).not.toBeInTheDocument();
    expect(screen.getByLabelText(copy.reason.label)).toBeInTheDocument();

    screen.getByRole('radio', { name: /Refer/ }).click();
    expect(screen.getByLabelText(copy.authority.label)).toBeInTheDocument();
    expect(screen.queryByLabelText(copy.owner.label)).not.toBeInTheDocument();
  });

  it('names each missing field and keeps the entered values', () => {
    const state = idle({
      status: 'validation',
      fields: { owner: 'REQUIRED', targetDate: 'PATTERN_MISMATCH' },
    });
    renderForm(state);

    expect(screen.getByText(copy.errors.owner.REQUIRED)).toBeInTheDocument();
    expect(screen.getByText(copy.errors.targetDate.PATTERN_MISMATCH)).toBeInTheDocument();
    expect(screen.getByLabelText(copy.owner.label)).toHaveValue(values.owner);
    expect(screen.getByLabelText(copy.reason.label)).toHaveValue(values.reason);
  });

  it('states a write failure without emptying the form', () => {
    renderForm(idle({ status: 'error', cause: 'TARGET_DATE_IN_PAST' }));

    expect(screen.getByText(copy.errorHeading)).toBeInTheDocument();
    expect(screen.getByText(copy.targetDatePast)).toBeInTheDocument();
    expect(screen.getByLabelText(copy.owner.label)).toHaveValue(values.owner);
  });

  it('restates the promise before a commit becomes public', () => {
    renderForm(idle({ status: 'confirm' }));

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(copy.previewHeading)).toBeInTheDocument();
    expect(screen.getByText(values.owner)).toBeInTheDocument();
    expect(screen.getByText('30 Jun 2027')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: copy.confirmPublish })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: copy.cancel })).toBeInTheDocument();
  });

  it('carries the live decision into the confirmation and posts it with the revision', async () => {
    const posted: FormData[] = [];
    const user = userEvent.setup();

    render(
      <ComposerForm
        copy={copy}
        locale="en-NG"
        reference="ODP-004821"
        view={view}
        action={async (_state: DecisionActionState, formData: FormData) => {
          posted.push(formData);
          return idle({ status: 'confirm' });
        }}
        initialState={idle({ status: 'confirm' })}
        supersedesDecisionId="dec_01"
        cancelHref="/admin/queue/ODP-004821/decide"
      />,
    );

    const dialog = screen.getByRole('dialog');
    const hidden = dialog.querySelector<HTMLInputElement>('input[name="supersedesDecisionId"]');
    expect(hidden).not.toBeNull();
    expect(hidden).toHaveValue('dec_01');

    await user.click(within(dialog).getByRole('button', { name: copy.confirmPublish }));

    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]?.get('supersedesDecisionId')).toBe('dec_01');
    expect(posted[0]?.get('intent')).toBe('publish');
  });

  it('names the reservation a saved draft holds', () => {
    renderForm(
      idle({
        status: 'saved',
        saved: { draftId: 'ddr_01', reservedUntil: '2026-11-26T10:00:00Z' },
      }),
    );

    expect(screen.getByText(/The draft is saved/)).toBeInTheDocument();
    expect(screen.getByText(/Reserved until/)).toBeInTheDocument();
  });
});
