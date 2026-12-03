/**
 * `C-001` failure construction for assisted intake (`C-058`, `C-059`, `C-095`).
 *
 * Reuses the domain's `submissionFailure` so an intake refusal is the same shape every other
 * submission refusal is; nothing invents a second error vocabulary.
 */
import { submissionFailure, type SubmissionFailure, type SubmissionFieldReason } from '@odp/domain';

/** Builds a `POLICY_VIOLATION` refusal. */
export function policyViolation(
  cause: string,
  message: string,
  fields: Readonly<Record<string, SubmissionFieldReason>> = {},
  meta?: SubmissionFailure['meta'],
): SubmissionFailure {
  return submissionFailure('POLICY_VIOLATION', cause, message, fields, meta);
}

/** Builds a `VALIDATION_FAILED` refusal naming every field that failed. */
export function validationFailed(
  cause: string,
  message: string,
  fields: Readonly<Record<string, SubmissionFieldReason>>,
): SubmissionFailure {
  return submissionFailure('VALIDATION_FAILED', cause, message, fields);
}

/** Builds a `NOT_FOUND` refusal. */
export function notFound(cause: string, message: string): SubmissionFailure {
  return submissionFailure('NOT_FOUND', cause, message);
}

/** Builds a `FORBIDDEN_ROLE` refusal. */
export function forbiddenRole(cause: string, message: string): SubmissionFailure {
  return submissionFailure('FORBIDDEN_ROLE', cause, message);
}

/** Builds a `SERVICE_DEGRADED` refusal. */
export function serviceDegraded(cause: string, message: string): SubmissionFailure {
  return submissionFailure('SERVICE_DEGRADED', cause, message);
}

/** Builds a `CONFLICT_ALREADY_DECIDED` refusal. */
export function conflictAlreadyDecided(cause: string, message: string): SubmissionFailure {
  return submissionFailure('CONFLICT_ALREADY_DECIDED', cause, message);
}

/**
 * `WARD_NOT_AUTHORISED`: the organiser may only record for a ward they hold. `C-058`/`C-095` name
 * the correct organiser's ward in `meta.authorisedWardIds`; the ward ids are not personal data.
 */
export function wardNotAuthorised(authorisedWardIds: readonly string[]): SubmissionFailure {
  const base = policyViolation(
    'WARD_NOT_AUTHORISED',
    'You may only record for a ward you hold. The correct organiser for this ward is named.',
  );
  return { ...base, meta: { authorisedWardIds: [...authorisedWardIds] } } as SubmissionFailure;
}
