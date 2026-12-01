/**
 * The Commitment Register's status change, as the form and its action share it
 * (`screens/08-commitment-register.md`, `C-045`, `C-001`).
 *
 * The form posts the commitment, the destination status, the stated reason and one idempotency key;
 * the action answers one of the screen's declared states. A field refusal carries the `C-001`
 * `fields` map so the control that produced it can name the reason, and every answer carries the
 * message that names what happened, so the form never has to invent a sentence.
 */
import type { CommitmentStatus } from '@odp/domain';
import type { ActionMeta } from '../../../../lib/http/rate-limit';

/** The values one status form holds, exactly as the browser posts them. */
export interface StatusChangeValues {
  readonly commitmentId: string;
  /** The submission the commitment came from; public, and used for the success link and revalidation. */
  readonly reference: string;
  readonly toStatus: string;
  readonly reason: string;
  readonly idempotencyKey: string;
}

/** The `C-001` error member of a status change's answer. */
export interface StatusChangeError {
  readonly code: string;
  readonly cause: string;
  readonly message: string;
  readonly fields: Readonly<Record<string, string>>;
  readonly correlationId: string;
}

/** The screen state one action answer resolves to. */
export type StatusChangeStatus =
  'idle' | 'confirm' | 'validation' | 'success' | 'refused' | 'error';

/** The form's serialisable answer, carrying the `C-001` envelope when it refuses. */
export interface StatusChangeActionState {
  readonly status: StatusChangeStatus;
  readonly values: StatusChangeValues;
  /** The field reasons a validation refusal carries. */
  readonly fields?: Readonly<Record<string, string>>;
  /** The `C-001` failure envelope of a refusal. */
  readonly error?: StatusChangeError;
  /** The `C-001` `meta` the answer carries (`C-001` 1.6.2). */
  readonly meta?: ActionMeta;
  /** The commitment after a recorded change; never the actor or the change history. */
  readonly result?: {
    readonly status: CommitmentStatus;
    readonly statusReason: string;
  };
}

/** The signature `useActionState` receives. */
export type StatusChangeAction = (
  state: StatusChangeActionState,
  formData: FormData,
) => Promise<StatusChangeActionState>;

/** Reads one string field from the posted form. */
function readField(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === 'string' ? value : '';
}

/** Whether the post is the confirmed write or the press that opens the confirmation. */
export function readStatusIntent(formData: FormData): 'preview' | 'record' {
  return readField(formData, 'intent') === 'record' ? 'record' : 'preview';
}

/** Reads every value the form posts, preserving exactly what was submitted. */
export function readStatusFormValues(formData: FormData): StatusChangeValues {
  return {
    commitmentId: readField(formData, 'commitmentId'),
    reference: readField(formData, 'reference'),
    toStatus: readField(formData, 'toStatus'),
    reason: readField(formData, 'reason'),
    idempotencyKey: readField(formData, 'idempotencyKey'),
  };
}
