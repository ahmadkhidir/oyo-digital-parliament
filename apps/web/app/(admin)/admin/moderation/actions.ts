'use server';

/**
 * The moderation log's writes (`C-052`; `screens/17-moderation-log.md`).
 *
 * One form, one decision: the reviewer upholds, reverses or reassigns a case, and every choice needs
 * the reason that is recorded beside it. The action resolves the staff session and role again rather
 * than trusting the page that rendered the form, re-validates each field at its own boundary, and hands
 * the domain the caller's identifier so the audit row names the reviewer.
 *
 * `C-050` remains the entry that records a removal; this screen decides the cases that entry created,
 * and the moderator who recorded the removal stays named on every one. A successful decision returns to
 * the log with the outcome it recorded, because the decided case leaves the open queue.
 */
import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  APPEAL_DECISIONS,
  OUTCOME_REASON_MAX_LENGTH,
  decideAppeal,
  type AppealDecisionStatus,
  type ModerationCaller,
  type ModerationFailure,
} from '@odp/domain';
import { resolveLocale } from '../../../../lib/i18n/locale';
import { newCorrelationId } from '../../../../lib/logging';
import { readStaffAccess } from '../../../../lib/staff-session/session';
import { getModerationRuntime, moderationPortsFor } from './_lib/runtime';

/** The form's serialisable answer. */
export interface ModerationDecisionState {
  readonly status: 'idle' | 'validation' | 'error';
  readonly values: ModerationDecisionValues;
  readonly fields?: Readonly<Record<string, string>>;
  readonly cause?: string;
}

/** Every field the decision form posts, preserved on a refusal. */
export interface ModerationDecisionValues {
  readonly appealId: string;
  readonly status: string;
  readonly outcomeReason: string;
  readonly assignedReviewerId: string;
  readonly idempotencyKey: string;
}

/** The signature `useActionState` receives. */
export type ModerationDecisionAction = (
  state: ModerationDecisionState,
  formData: FormData,
) => Promise<ModerationDecisionState>;

const MODERATION_LOG = '/admin/moderation';

/** The `C-052` staff identifier form, mirrored here so the control can refuse before the write. */
const ASSIGNEE_PATTERN = /^stf_[0-9A-Z]{4,26}$/;

/** Reads one string field from the form. */
function readField(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === 'string' ? value : '';
}

/** Reads every field, preserving exactly what was submitted. */
function readValues(formData: FormData): ModerationDecisionValues {
  return {
    appealId: readField(formData, 'appealId'),
    status: readField(formData, 'status'),
    outcomeReason: readField(formData, 'outcomeReason'),
    assignedReviewerId: readField(formData, 'assignedReviewerId'),
    idempotencyKey: readField(formData, 'idempotencyKey') || randomUUID(),
  };
}

/** Validates the decision before the case is touched, returning the fields that stopped it. */
function readFields(values: ModerationDecisionValues): Readonly<Record<string, string>> | null {
  const fields: Record<string, string> = {};
  const status = (APPEAL_DECISIONS as readonly string[]).includes(values.status)
    ? (values.status as AppealDecisionStatus)
    : null;

  if (values.status === '') fields['status'] = 'REQUIRED';
  else if (status === null) fields['status'] = 'ENUM_MISMATCH';

  if (values.outcomeReason.trim() === '') {
    fields['outcomeReason'] = 'REQUIRED';
  } else if (values.outcomeReason.trim().length > OUTCOME_REASON_MAX_LENGTH) {
    fields['outcomeReason'] = 'TOO_LONG';
  }

  if (status === 'reassigned') {
    const assignee = values.assignedReviewerId.trim();
    if (assignee === '') fields['assignedReviewerId'] = 'REQUIRED';
    else if (!ASSIGNEE_PATTERN.test(assignee)) fields['assignedReviewerId'] = 'PATTERN_MISMATCH';
  }

  return Object.keys(fields).length === 0 ? null : fields;
}

/** The state a validation refusal leaves: every submitted value stays in place. */
function validationState(
  values: ModerationDecisionValues,
  fields: Readonly<Record<string, string>>,
): ModerationDecisionState {
  return { status: 'validation', values, fields };
}

/** The state a write refusal leaves: every submitted value stays in place. */
function errorState(
  values: ModerationDecisionValues,
  cause: string,
  fields?: Readonly<Record<string, string>>,
): ModerationDecisionState {
  return {
    status: 'error',
    values,
    cause,
    ...(fields === undefined ? {} : { fields }),
  };
}

/** Maps a `C-052` refusal onto the cause the screen prints. */
function refusalCause(failure: ModerationFailure): string {
  switch (failure.code) {
    case 'POLICY_VIOLATION':
      return failure.cause === 'REVIEWER_CONFLICT' ? 'REVIEWER_CONFLICT' : 'DEGRADED';
    case 'CONFLICT_ALREADY_DECIDED':
      return 'APPEAL_ALREADY_DECIDED';
    case 'LEGAL_HOLD':
      return 'LEGAL_HOLD';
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
function refusedFields(failure: ModerationFailure): Readonly<Record<string, string>> | null {
  const fields: Record<string, string> = {};
  for (const name of ['status', 'outcomeReason', 'assignedReviewerId'] as const) {
    const reason = failure.fields[name];
    if (reason !== undefined) fields[name] = reason;
  }
  return Object.keys(fields).length === 0 ? null : fields;
}

/**
 * Records the reviewer's decision on one case (`C-052`).
 *
 * @param state - The previous form state; unused beyond the signature.
 * @param formData - The appeal, the decision, the reason and the second reviewer where the case moves.
 */
export async function decideAppealAction(
  state: ModerationDecisionState,
  formData: FormData,
): Promise<ModerationDecisionState> {
  void state;
  const values = readValues(formData);

  const access = await readStaffAccess();
  if (access.kind === 'signed_out') redirect('/staff/sign-in?ended=1');
  if (access.kind === 'challenge') redirect('/staff/2fa');
  if (access.kind !== 'ready' || access.staff.role !== 'external_reviewer') {
    return errorState(values, 'ROLE_NOT_PERMITTED');
  }

  const fields = readFields(values);
  if (fields !== null) return validationState(values, fields);

  const locale = await resolveLocale();
  const runtime = await getModerationRuntime();
  const caller: ModerationCaller = {
    kind: 'staff',
    staffId: access.staff.id,
    role: 'external_reviewer',
    correlationId: newCorrelationId(),
  };

  const result = await decideAppeal(caller, moderationPortsFor(runtime, locale), {
    appealId: values.appealId,
    status: values.status,
    outcomeReason: values.outcomeReason,
    ...(values.assignedReviewerId.trim() === ''
      ? {}
      : { assignedReviewerId: values.assignedReviewerId.trim() }),
    idempotencyKey: values.idempotencyKey,
  });

  if (!result.ok) {
    const refused = refusedFields(result);
    if (refusalCause(result) === 'VALIDATION_FAILED' && refused !== null) {
      return validationState(values, refused);
    }
    return errorState(values, refusalCause(result), refused ?? undefined);
  }

  // A removal that cited no rule is invalid on review and restored automatically, whatever decision the
  // reviewer pressed (`C-052`, `FEAT-011`). The notice names that outcome rather than the button.
  const outcome =
    result.moderationAction.reviewStatus === 'invalid'
      ? 'invalid'
      : result.appeal.status === 'reassigned'
        ? 'reassigned'
        : result.appeal.status;

  revalidatePath(MODERATION_LOG);
  redirect(`${MODERATION_LOG}?decided=${encodeURIComponent(outcome)}`);
}
