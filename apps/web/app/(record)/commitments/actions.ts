'use server';

/**
 * The Commitment Register's writes (`screens/08-commitment-register.md`, `C-045`, `C-039`).
 *
 * Two exported actions: the footer's language switch, shared with the Record Home and the Public
 * Ledger, and the register's one mutation, the status change a response staff member records against
 * a commitment. The status action resolves the staff session and the response role at its own
 * boundary rather than trusting the page that rendered the control, reads the caller's correlation
 * identifier, and hands the domain the caller's identifier with the request's idempotency key.
 *
 * A refusal comes back as form state carrying the `C-001` envelope — its code, cause, field-level
 * reasons and correlation identifier — plus the message the screen renders. The commitment, its
 * status and its reason survive every refusal; nothing here returns the actor or a status history,
 * because screen 08 publishes neither.
 */
import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import {
  changeCommitmentStatus,
  isSubmissionReference,
  readCommitmentStatus,
  readStatusReason,
  type CommitmentFailure,
} from '@odp/domain';
import { actionMeta, actionRefusal, readActionRequest } from '../../../lib/http/rate-limit';
import { resolveLocale } from '../../../lib/i18n/locale';
import { readStaffAccess } from '../../../lib/staff-session/session';
import { changeRecordLocale } from './_lib/locale-action';
import { commitmentPortsFor, getRecordRuntime } from './_lib/runtime';
import {
  readStatusFormValues,
  readStatusIntent,
  type StatusChangeActionState,
  type StatusChangeError,
  type StatusChangeValues,
} from './_lib/status-change';

/**
 * Saves the caller's language and returns to the page the switch was posted from.
 *
 * @param formData - The `locale` field the footer's switch posts.
 */
export async function changeLocaleAction(formData: FormData): Promise<void> {
  await changeRecordLocale(formData);
}

/** The answer every failure carries, in the `C-001` envelope shape the form renders. */
function errorEnvelope(
  correlationId: string,
  code: string,
  cause: string,
  message: string,
  fields: Readonly<Record<string, string>> = {},
): StatusChangeError {
  return { code, cause, message, fields, correlationId };
}

/** The state a domain refusal resolves to, mapped by the screen's declared states. */
function refusalState(
  values: StatusChangeValues,
  failure: CommitmentFailure,
  correlationId: string,
  meta: ReturnType<typeof actionMeta>,
): StatusChangeActionState {
  const error = errorEnvelope(
    correlationId,
    failure.code,
    failure.cause,
    failure.message,
    failure.fields,
  );
  if (failure.code === 'FORBIDDEN_ROLE') {
    return { status: 'refused', values, error, meta };
  }
  if (failure.code === 'VALIDATION_FAILED') {
    return { status: 'validation', values, fields: { ...failure.fields }, error, meta };
  }
  return { status: 'error', values, error, meta };
}

/**
 * Records one commitment status change (`C-045`).
 *
 * @param state - The previous form state; unused beyond the signature.
 * @param formData - The commitment, the destination status, the reason and the idempotency key.
 */
export async function changeCommitmentStatusAction(
  state: StatusChangeActionState,
  formData: FormData,
): Promise<StatusChangeActionState> {
  void state;
  const values = readStatusFormValues(formData);
  const request = await readActionRequest();

  if (!request.correlation.ok) {
    const refusal = actionRefusal(request.correlation, request.rateLimit);
    if (refusal === null) {
      // `actionRefusal` answers `null` only for a readable identifier, which this branch excludes.
      return { status: 'error', values };
    }
    return {
      status: 'error',
      values,
      error: errorEnvelope(
        refusal.error.correlationId,
        refusal.error.code,
        refusal.error.cause,
        refusal.error.message,
        refusal.error.fields,
      ),
      meta: refusal.meta,
    };
  }

  const correlationId = request.correlation.correlationId;
  const meta = actionMeta(correlationId, request.rateLimit);

  // `C-001` requires an `Idempotency-Key` on every state-changing call, so a direct post without one
  // is refused before the session or the store is touched.
  if (values.idempotencyKey.trim() === '') {
    const error = errorEnvelope(
      correlationId,
      'VALIDATION_FAILED',
      'IDEMPOTENCY_KEY_REQUIRED',
      'This form post carried no idempotency key, so nothing was changed.',
      { 'Idempotency-Key': 'REQUIRED' },
    );
    return { status: 'validation', values, fields: error.fields, error, meta };
  }

  const access = await readStaffAccess();
  if (access.kind === 'degraded') {
    // The session store, not the role, is what stopped this post: the screen shows its Error state
    // with a retry rather than telling a response-staff member they lack the role.
    const error = errorEnvelope(
      correlationId,
      'SERVICE_DEGRADED',
      'SESSION_STORE_UNAVAILABLE',
      'The staff session could not be read, so nothing was changed.',
    );
    return { status: 'error', values, error, meta };
  }
  if (access.kind !== 'ready' || access.staff.role !== 'response_staff') {
    const error = errorEnvelope(
      correlationId,
      'FORBIDDEN_ROLE',
      'ROLE_NOT_PERMITTED',
      'Only response staff can change a commitment status.',
    );
    return { status: 'refused', values, error, meta };
  }

  // The first press restates the change before anything is written. The same rules the domain
  // applies decide whether there is a change to confirm; a missing reason is named here too.
  if (readStatusIntent(formData) === 'preview') {
    const status = readCommitmentStatus(values.toStatus);
    const reason = readStatusReason(values.reason);
    if (!status.ok || !reason.ok) {
      const fields: Record<string, string> = {};
      if (!status.ok) fields[status.field] = status.reason;
      if (!reason.ok) fields[reason.field] = reason.reason;
      const error = errorEnvelope(
        correlationId,
        'VALIDATION_FAILED',
        'COMMITMENT_STATUS_CHANGE_INVALID',
        'Check the status and the reason before recording the change.',
        fields,
      );
      return { status: 'validation', values, fields, error, meta };
    }
    return { status: 'confirm', values };
  }

  const runtime = await getRecordRuntime();
  const locale = await resolveLocale();
  const result = await changeCommitmentStatus(
    { staffId: access.staff.id, role: 'response_staff', correlationId },
    commitmentPortsFor(runtime, locale, correlationId),
    {
      commitmentId: values.commitmentId,
      toStatus: values.toStatus,
      reason: values.reason,
      idempotencyKey: values.idempotencyKey,
    },
  );
  if (!result.ok) return refusalState(values, result, correlationId, meta);

  // The register, the ledger's next render and the submission the commitment answers all carry the
  // status this change just moved; the ward report's own cache is invalidated by the use case.
  revalidatePath('/commitments');
  revalidatePath('/declined');
  if (isSubmissionReference(values.reference)) revalidatePath(`/s/${values.reference}`);

  return {
    status: 'success',
    // The key is spent: a second change is a different request, and `C-001` refuses one key reused
    // for a different payload, so the form carries a fresh key from here. The control returns to its
    // empty state, ready for the next move; the row itself now carries the recorded status and reason.
    values: { ...values, toStatus: '', reason: '', idempotencyKey: randomUUID() },
    meta,
    result: {
      status: result.commitment.status,
      statusReason: result.commitment.statusReason ?? '',
    },
  };
}
