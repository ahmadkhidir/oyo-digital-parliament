'use server';

/**
 * The decision composer's writes (`C-041`, `C-043`, `C-044`; `C-042` for the release of a
 * reservation), wired to `screens/16-decision-composer.md`.
 *
 * One form, one set of fields. The publish and revise actions each resolve the staff session again
 * rather than trusting the page that rendered the form, read the caller's request headers, and hand
 * the domain the caller's identifier. The Save draft control posts to the same action with its own
 * intent and calls `C-041`, because a draft that fails validation must come back with every field in
 * place. A refusal comes back as a form state rather than a redirect; a publication returns to the
 * queue with its reference named.
 *
 * The composer's "Publish" is two steps for a commit: the first press returns a confirmation state
 * that restates the promise, and only the confirmed press publishes. Decline and refer publish on the
 * first press, because `screens/16-decision-composer.md` opens the dialog only for a commitment.
 */
import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  isSubmissionReference,
  publishDecision,
  readDecisionFields,
  releaseDecisionReservation,
  reviseDecision,
  saveDecisionDraft,
  type DecisionCaller,
  type DecisionFailure,
} from '@odp/domain';
import { readActionRequest } from '../../../../../../lib/http/rate-limit';
import { resolveLocale } from '../../../../../../lib/i18n/locale';
import { readStaffAccess } from '../../../../../../lib/staff-session/session';
import type { DecisionFormValues } from '../../_lib/composer-view';
import { decisionPortsFor, getDecisionRuntime } from '../../_lib/runtime';

/** The form's serialisable answer. */
export interface DecisionActionState {
  readonly status: 'idle' | 'validation' | 'error' | 'confirm' | 'saved';
  readonly values: DecisionFormValues;
  readonly fields?: Readonly<Record<string, string>>;
  readonly cause?: string;
  /** The colleague who holds a live reservation, when that is why the write was refused. */
  readonly holder?: { readonly name: string; readonly reservedUntil: string };
  /** The reservation a saved draft holds, so the composer can name it without a reload. */
  readonly saved?: { readonly draftId: string; readonly reservedUntil: string };
}

/** The signature `useActionState` receives. */
export type DecisionAction = (
  state: DecisionActionState,
  formData: FormData,
) => Promise<DecisionActionState>;

const QUEUE = '/admin/queue';

/** Reads one string field from the form. */
function readField(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === 'string' ? value : '';
}

/** Reads every composer field, preserving exactly what was submitted. */
function readFormValues(formData: FormData): DecisionFormValues {
  return {
    type: readField(formData, 'type'),
    reason: readField(formData, 'reason'),
    owner: readField(formData, 'owner'),
    costBand: readField(formData, 'costBand'),
    targetDate: readField(formData, 'targetDate'),
    pillar: readField(formData, 'pillar'),
    authority: readField(formData, 'authority'),
    idempotencyKey: readField(formData, 'idempotencyKey') || randomUUID(),
  };
}

/** The domain request's content fields, with an empty control read as no value. */
function decisionInput(values: DecisionFormValues) {
  return {
    type: values.type,
    reason: values.reason,
    owner: values.owner,
    costBand: values.costBand,
    targetDate: values.targetDate,
    pillar: values.pillar,
    authority: values.authority,
  };
}

/** The caller the domain names, or `null` when the session cannot record a decision. */
async function decisionCaller(correlationId: string): Promise<DecisionCaller | null> {
  const access = await readStaffAccess();
  if (access.kind !== 'ready' || access.staff.role !== 'response_staff') return null;
  return { staffId: access.staff.id, role: 'response_staff', correlationId };
}

/** The universal refusal state: every submitted value survives. */
function errorState(
  values: DecisionFormValues,
  cause: string,
  fields?: Readonly<Record<string, string>>,
  holder?: { readonly name: string; readonly reservedUntil: string },
): DecisionActionState {
  return {
    status: 'error',
    values,
    cause,
    ...(fields === undefined ? {} : { fields }),
    ...(holder === undefined ? {} : { holder }),
  };
}

/** Turns a domain refusal into the form state the screen renders. */
function refusalState(
  values: DecisionFormValues,
  failure: DecisionFailure,
): DecisionActionState {
  if (failure.code === 'VALIDATION_FAILED' && Object.keys(failure.fields).length > 0) {
    return {
      status: 'validation',
      values,
      fields: { ...failure.fields },
    };
  }
  const holder =
    failure.code === 'CONFLICT_RESERVED' &&
    failure.meta?.holderDisplayName !== undefined &&
    failure.meta.reservedUntil !== undefined
      ? { name: failure.meta.holderDisplayName, reservedUntil: failure.meta.reservedUntil }
      : undefined;
  return errorState(values, failure.cause, undefined, holder);
}

/** The correlation refusal, before any work is done. */
function correlationState(values: DecisionFormValues): DecisionActionState {
  return errorState(values, 'CORRELATION_ID_INVALID');
}

/** The role refusal, before any work is done. */
function roleState(values: DecisionFormValues): DecisionActionState {
  return errorState(values, 'ROLE_NOT_PERMITTED');
}

/** Saves a private draft and returns the reservation it holds (`C-041`). */
async function saveDraftState(
  caller: DecisionCaller,
  reference: string,
  values: DecisionFormValues,
): Promise<DecisionActionState> {
  const runtime = await getDecisionRuntime();
  const locale = await resolveLocale();
  const result = await saveDecisionDraft(
    caller,
    decisionPortsFor(runtime, locale),
    {
      reference,
      ...decisionInput(values),
      idempotencyKey: values.idempotencyKey,
    },
  );
  if (!result.ok) return refusalState(values, result);
  return {
    status: 'saved',
    // The draft's key is spent. The next press is a different request, and `C-001` refuses one key
    // reused for a different payload; the composer carries a fresh key from here.
    values: { ...values, idempotencyKey: randomUUID() },
    saved: {
      draftId: result.decisionDraft.id,
      reservedUntil: result.decisionDraft.reservedUntil,
    },
  };
}

/**
 * Publishes a first decision (`C-043`), after the commit confirmation when one is required.
 *
 * The same form's Save draft control posts here with `intent=save-draft`: the composer is one set of
 * fields, so a draft that fails validation must return the same preserved state a publication does
 * (`C-041`, `screens/16-decision-composer.md` Validation Error). The draft path never publishes.
 *
 * @param state - The previous form state; unused beyond the signature.
 * @param formData - The composer's fields and the button's `intent`.
 */
export async function publishDecisionAction(
  state: DecisionActionState,
  formData: FormData,
): Promise<DecisionActionState> {
  void state;
  const values = readFormValues(formData);
  const request = await readActionRequest();
  if (!request.correlation.ok) return correlationState(values);

  const caller = await decisionCaller(request.correlation.correlationId);
  if (caller === null) return roleState(values);
  const reference = readField(formData, 'reference');
  if (!isSubmissionReference(reference)) return errorState(values, 'SUBMISSION_NOT_FOUND');

  if (readField(formData, 'intent') === 'save-draft') {
    return saveDraftState(caller, reference, values);
  }

  const checked = readDecisionFields(decisionInput(values));
  if (checked.fields === null) {
    return { status: 'validation', values, fields: { ...checked.refused } };
  }

  // The commit confirmation restates the promise before it becomes public. A decline or a refer has
  // no promise to restate and publishes on this press.
  if (values.type === 'commit' && readField(formData, 'intent') !== 'publish') {
    return { status: 'confirm', values };
  }

  const runtime = await getDecisionRuntime();
  const locale = await resolveLocale();
  const result = await publishDecision(
    caller,
    decisionPortsFor(runtime, locale),
    {
      reference,
      ...decisionInput(values),
      idempotencyKey: values.idempotencyKey,
    },
  );
  if (!result.ok) return refusalState(values, result);

  revalidatePath(QUEUE);
  revalidatePath(`/s/${reference}`);
  redirect(`${QUEUE}?published=${encodeURIComponent(reference)}`);
}

/**
 * Publishes a revision of the live decision (`C-044`), after the commit confirmation.
 *
 * @param state - The previous form state; unused beyond the signature.
 * @param formData - The composer's fields, the live decision and the button's `intent`.
 */
export async function reviseDecisionAction(
  state: DecisionActionState,
  formData: FormData,
): Promise<DecisionActionState> {
  void state;
  const values = readFormValues(formData);
  const request = await readActionRequest();
  if (!request.correlation.ok) return correlationState(values);

  const caller = await decisionCaller(request.correlation.correlationId);
  if (caller === null) return roleState(values);
  const reference = readField(formData, 'reference');
  if (!isSubmissionReference(reference)) return errorState(values, 'SUBMISSION_NOT_FOUND');

  if (readField(formData, 'intent') === 'save-draft') {
    // `C-041` refuses a draft while a live decision exists; the form does not offer the control, and
    // the domain's own conflict is what a direct post receives.
    return saveDraftState(caller, reference, values);
  }

  const supersedesDecisionId = readField(formData, 'supersedesDecisionId');
  if (supersedesDecisionId.trim() === '') {
    return {
      status: 'validation',
      values,
      fields: { supersedesDecisionId: 'REQUIRED' },
    };
  }

  const checked = readDecisionFields(decisionInput(values));
  if (checked.fields === null) {
    return { status: 'validation', values, fields: { ...checked.refused } };
  }
  if (values.type === 'commit' && readField(formData, 'intent') !== 'publish') {
    return { status: 'confirm', values };
  }

  const runtime = await getDecisionRuntime();
  const locale = await resolveLocale();
  const result = await reviseDecision(
    caller,
    decisionPortsFor(runtime, locale),
    {
      supersedesDecisionId,
      ...decisionInput(values),
      idempotencyKey: values.idempotencyKey,
    },
  );
  if (!result.ok) return refusalState(values, result);

  revalidatePath(QUEUE);
  revalidatePath(`/s/${reference}`);
  redirect(`${QUEUE}?published=${encodeURIComponent(reference)}`);
}

/**
 * Releases the caller's own reservation (`C-042`).
 *
 * `C-042` names a route handler as this operation's transport; the screen binds the same use case
 * here because the route handler lives outside this issue's `Own` paths. The notification the action
 * leaves names only the outcome, never the draft's content.
 *
 * @param formData - The draft identifier.
 */
export async function releaseReservationAction(formData: FormData): Promise<void> {
  const draftId = readField(formData, 'decisionDraftId');
  const reference = readField(formData, 'reference');
  const backTo = isSubmissionReference(reference)
    ? `${QUEUE}/${reference}/decide`
    : QUEUE;

  const request = await readActionRequest();
  if (!request.correlation.ok) redirect(`${backTo}?reservation=error`);

  const access = await readStaffAccess();
  if (
    access.kind !== 'ready' ||
    (access.staff.role !== 'response_staff' && access.staff.role !== 'operator')
  ) {
    redirect(`${backTo}?reservation=forbidden`);
  }

  const runtime = await getDecisionRuntime();
  const locale = await resolveLocale();
  const caller: DecisionCaller = {
    staffId: access.staff.id,
    role: access.staff.role,
    correlationId: request.correlation.correlationId,
  };
  const result = await releaseDecisionReservation(
    caller,
    decisionPortsFor(runtime, locale),
    { decisionDraftId: draftId, idempotencyKey: randomUUID() },
  );
  if (!result.ok) {
    redirect(
      result.cause === 'DECISION_DRAFT_EXPIRED' || result.cause === 'DECISION_DRAFT_NOT_FOUND'
        ? `${backTo}?reservation=expired`
        : `${backTo}?reservation=error`,
    );
  }

  revalidatePath(QUEUE);
  redirect(`${backTo}?released=1`);
}
