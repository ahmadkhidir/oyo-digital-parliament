'use server';

/**
 * The legal review screen's write (`C-054`; `screens/18-legal-review.md`).
 *
 * One form, one decision: the reviewer clears, withholds, takes down or restores one held submission or
 * comment. Every outcome needs the reviewer's reason, and a withhold or takedown also needs the public
 * note the ledger publishes; a note that repeats the allegation is refused by the domain, not by this
 * action. The action resolves the staff session and role again rather than trusting the page that
 * rendered the form, re-validates each field against `C-054`, and hands the domain the caller's
 * identifier so the audit row names the reviewer.
 *
 * A successful decision returns to the queue filtered to the state it recorded, with the decided case
 * selected, because the case has left the open queue.
 */
import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  LEGAL_DECISION_STATUSES,
  LEGAL_OUTCOME_REASON_MAX_LENGTH,
  LEGAL_PUBLIC_NOTE_MAX_LENGTH,
  decideLegalReview,
  isLegalReviewId,
  type LegalCaller,
  type LegalDecisionStatus,
  type LegalFailure,
} from '@odp/domain';
import { resolveLocale } from '../../../../lib/i18n/locale';
import { newCorrelationId } from '../../../../lib/logging';
import { readStaffAccess } from '../../../../lib/staff-session/session';
import { getLegalRuntime, legalPortsFor } from './_lib/runtime';

/** The form's serialisable answer. */
export interface LegalDecisionState {
  readonly status: 'idle' | 'validation' | 'error';
  readonly values: LegalDecisionValues;
  readonly fields?: Readonly<Record<string, string>>;
  readonly cause?: string;
}

/** Every field the decision form posts, preserved on a refusal. */
export interface LegalDecisionValues {
  readonly legalReviewId: string;
  readonly status: string;
  readonly outcomeReason: string;
  readonly publicNote: string;
  readonly idempotencyKey: string;
}

/** The signature `useActionState` receives. */
export type LegalDecisionAction = (
  state: LegalDecisionState,
  formData: FormData,
) => Promise<LegalDecisionState>;

const LEGAL_REVIEW = '/admin/legal';

/** Reads one string field from the form. */
function readField(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === 'string' ? value : '';
}

/** Reads every field, preserving exactly what was submitted. */
function readValues(formData: FormData): LegalDecisionValues {
  return {
    legalReviewId: readField(formData, 'legalReviewId'),
    status: readField(formData, 'status'),
    outcomeReason: readField(formData, 'outcomeReason'),
    publicNote: readField(formData, 'publicNote'),
    idempotencyKey: readField(formData, 'idempotencyKey') || randomUUID(),
  };
}

/** Validates the decision before the case is touched (`C-054` names every field at once). */
function readFields(values: LegalDecisionValues): Readonly<Record<string, string>> | null {
  const fields: Record<string, string> = {};
  const status = (LEGAL_DECISION_STATUSES as readonly string[]).includes(values.status)
    ? (values.status as LegalDecisionStatus)
    : null;

  if (values.legalReviewId.trim() === '') fields['legalReviewId'] = 'REQUIRED';
  else if (!isLegalReviewId(values.legalReviewId)) fields['legalReviewId'] = 'PATTERN_MISMATCH';

  if (values.status === '') fields['status'] = 'REQUIRED';
  else if (status === null) fields['status'] = 'ENUM_MISMATCH';

  if (values.outcomeReason.trim() === '') {
    fields['outcomeReason'] = 'REQUIRED';
  } else if (values.outcomeReason.length > LEGAL_OUTCOME_REASON_MAX_LENGTH) {
    fields['outcomeReason'] = 'TOO_LONG';
  }

  if (values.publicNote.length > LEGAL_PUBLIC_NOTE_MAX_LENGTH) {
    fields['publicNote'] = 'TOO_LONG';
  } else if (status !== null && status !== 'cleared' && values.publicNote.trim() === '') {
    fields['publicNote'] = 'REQUIRED';
  }

  return Object.keys(fields).length === 0 ? null : fields;
}

/** The state a validation refusal leaves: every submitted value stays in place. */
function validationState(
  values: LegalDecisionValues,
  fields: Readonly<Record<string, string>>,
): LegalDecisionState {
  return { status: 'validation', values, fields };
}

/** The state a write refusal leaves: every submitted value stays in place. */
function errorState(
  values: LegalDecisionValues,
  cause: string,
  fields?: Readonly<Record<string, string>>,
): LegalDecisionState {
  return {
    status: 'error',
    values,
    cause,
    ...(fields === undefined ? {} : { fields }),
  };
}

/** Maps a `C-054` refusal onto the cause the screen prints. */
function refusalCause(failure: LegalFailure): string {
  switch (failure.code) {
    case 'POLICY_VIOLATION':
      return failure.cause === 'PUBLIC_NOTE_REPEATS_ALLEGATION'
        ? 'PUBLIC_NOTE_REPEATS_ALLEGATION'
        : failure.cause === 'DIRECTOR_APPROVAL_REQUIRED'
          ? 'DIRECTOR_APPROVAL_REQUIRED'
          : 'DEGRADED';
    case 'CONFLICT_ALREADY_DECIDED':
      return 'CASE_ALREADY_DECIDED';
    case 'NOT_FOUND':
      return 'CASE_NOT_FOUND';
    case 'FORBIDDEN_ROLE':
    case 'UNAUTHENTICATED':
      return 'ROLE_NOT_PERMITTED';
    case 'VALIDATION_FAILED':
      return Object.keys(failure.fields).length > 0 ? 'VALIDATION_FAILED' : 'DEGRADED';
    default:
      return 'DEGRADED';
  }
}

/** The validation fields among a domain refusal, limited to the controls this form owns. */
function refusedFields(failure: LegalFailure): Readonly<Record<string, string>> | null {
  const fields: Record<string, string> = {};
  for (const name of ['legalReviewId', 'status', 'outcomeReason', 'publicNote'] as const) {
    const reason = failure.fields[name];
    if (reason !== undefined) fields[name] = reason;
  }
  return Object.keys(fields).length === 0 ? null : fields;
}

/**
 * Records the reviewer's decision on one held item (`C-054`).
 *
 * @param state - The previous form state; unused beyond the signature.
 * @param formData - The case, the outcome, the reason and, where required, the public note.
 */
export async function decideLegalReviewAction(
  state: LegalDecisionState,
  formData: FormData,
): Promise<LegalDecisionState> {
  void state;
  const values = readValues(formData);

  const access = await readStaffAccess();
  if (access.kind === 'signed_out') redirect('/staff/sign-in?ended=1');
  if (access.kind === 'challenge') redirect('/staff/2fa');
  if (access.kind !== 'ready' || access.staff.role !== 'legal_reviewer') {
    return errorState(values, 'ROLE_NOT_PERMITTED');
  }

  const fields = readFields(values);
  if (fields !== null) return validationState(values, fields);

  const locale = await resolveLocale();
  const runtime = await getLegalRuntime();
  const caller: LegalCaller = {
    kind: 'staff',
    staffId: access.staff.id,
    role: 'legal_reviewer',
    correlationId: newCorrelationId(),
  };

  const result = await decideLegalReview(caller, legalPortsFor(runtime, locale), {
    legalReviewId: values.legalReviewId,
    status: values.status,
    outcomeReason: values.outcomeReason,
    ...(values.publicNote.trim() === '' ? {} : { publicNote: values.publicNote }),
    idempotencyKey: values.idempotencyKey,
  });

  if (!result.ok) {
    const refused = refusedFields(result);
    if (refusalCause(result) === 'VALIDATION_FAILED' && refused !== null) {
      return validationState(values, refused);
    }
    return errorState(values, refusalCause(result), refused ?? undefined);
  }

  // A restore is a `cleared` decision written over a withheld or taken-down one; the address says so,
  // because the latest status alone cannot tell a first clear from a reversal (`C-054`).
  const outcome = result.restoredFrom === undefined ? result.legalReview.status : 'restored';
  const status = result.legalReview.status;

  revalidatePath(LEGAL_REVIEW);
  const params = new URLSearchParams({
    status,
    case: result.legalReview.id,
    decided: outcome,
  });
  redirect(`${LEGAL_REVIEW}?${params.toString()}`);
}
