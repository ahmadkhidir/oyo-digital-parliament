/**
 * The media processing and safety-scan queue (`C-096`, `FEAT-015`, `NFR-016`, `NFR-017`, `NFR-030`,
 * `NFR-046`, `NFR-047`, `EVT-049`, `EVT-050`, `C-090`, `C-089`).
 *
 * `media-process` turns one upload accepted by `C-094` into a publishable attachment, or a terminal
 * failure. It is the only pre-publication gate on media: nothing publishes unscanned, a match holds
 * the whole parent, a scan that cannot complete is never clean, and no media content, filename or
 * personal data is logged. The actor is the `sys_` system actor (`C-090`) and the audit entry cites
 * the `att_` attachment.
 *
 * `media-process-sweep` is the scheduled reconciliation entry `C-096` declares; its schedule lives
 * in `src/scheduler.ts`, the only place a run time is defined.
 *
 * @module jobs/media-processing
 */
import { INSTANT_PATTERN, isAttachmentId, type AttachmentProcessingFailureCode } from '@odp/domain';

/** The `job` value `C-096` names for the per-attachment queue item. */
export const MEDIA_PROCESS_JOB = 'media-process';

/** The `job` value `C-096` names for the scheduled reconciliation sweep. */
export const MEDIA_PROCESS_SWEEP_JOB = 'media-process-sweep';

/** The contract this job implements. */
export const MEDIA_PROCESS_CONTRACT = 'C-096';

/** The scope lock one reconciliation sweep runs under (`C-096` Scheduler entries). */
export const MEDIA_PROCESS_SWEEP_LOCK_SCOPE = 'job:media-process-sweep';

/** The schedule `C-096` declares, written in Lagos as the area manual requires. */
export const MEDIA_PROCESS_SWEEP_SCHEDULE = {
  cron: '*/5 * * * *',
  timeZone: 'Africa/Lagos',
} as const;

/** The reconciliation window: an item claimed for longer is a failed attempt (`C-096`). */
export const MEDIA_PROCESS_CLAIM_WINDOW_MS = 30 * 60 * 1000;

/** Bounded retry: at most three attempts, counted from 1 (`C-096`). */
export const MEDIA_PROCESS_MAX_ATTEMPTS = 3;

/** Retry delay after the first failure, in milliseconds (`C-096`). */
export const MEDIA_PROCESS_RETRY_DELAY_FIRST_MS = 30_000;

/** Retry delay after the second failure, in milliseconds (`C-096`). */
export const MEDIA_PROCESS_RETRY_DELAY_SECOND_MS = 2 * 60_000;

/** The run key form: `media-process:<attachmentId>:<attempt>`, attempt 1-3 (`C-096`). */
export const MEDIA_PROCESS_RUN_KEY_PATTERN = /^media-process:att_[0-9A-Z]{4,26}:[1-3]$/;

/** The stable idempotency key, live for the life of the attachment (`C-096`). */
export const MEDIA_PROCESS_IDEMPOTENCY_KEY_PATTERN = /^media-process:att_[0-9A-Z]{4,26}$/;

/** The `C-094` parent kinds a queue item can carry. */
export const MEDIA_PARENT_KINDS = ['draft', 'submission'] as const;

/** One parent of an attachment, as `C-096` carries it. */
export interface MediaProcessParent {
  readonly kind: (typeof MEDIA_PARENT_KINDS)[number];
  readonly id: string;
}

/** The `C-096` request for one `media-process` queue item. */
export interface MediaProcessRequest {
  readonly job: typeof MEDIA_PROCESS_JOB;
  readonly runKey: string;
  readonly idempotencyKey: string;
  readonly attachmentId: string;
  readonly parent: MediaProcessParent;
  readonly attempt: number;
  /** The instant the item was dequeued, as `C-001` formats it. */
  readonly dequeuedAt: string;
}

/** The field reasons `C-096` uses (the frozen `C-001` set). */
export type MediaProcessFieldReason =
  | 'REQUIRED'
  | 'PATTERN_MISMATCH'
  | 'OUT_OF_BAND'
  | 'ENUM_MISMATCH'
  | 'UNKNOWN_FIELD'
  | 'REUSED_WITH_DIFFERENT_PAYLOAD';

/** The `C-096` terminal failure tokens; nothing else is invented. */
export type MediaProcessFailureCode = AttachmentProcessingFailureCode;

/** The `C-096` failure codes. */
export type MediaProcessFailureCodeName =
  | 'VALIDATION_FAILED'
  | 'CONFLICT_ALREADY_DECIDED'
  | 'SERVICE_DEGRADED'
  | 'NOT_FOUND';

/** The refusal `C-096` answers with, in the `C-001` shape. */
export interface MediaProcessFailure {
  readonly ok: false;
  readonly code: MediaProcessFailureCodeName;
  /** Stable upper-snake token naming the specific reason. */
  readonly cause: string;
  readonly message: string;
  readonly fields: Readonly<Record<string, MediaProcessFieldReason>>;
  /** `RUN_KEY_ALREADY_COMPLETED` answers with the result recorded for the run key unchanged. */
  readonly result?: MediaProcessResponse;
  /** `RUN_KEY_CLAIMED` answers with the item's current state. */
  readonly currentState?: MediaProcessState;
}

/** The observable state of one attachment (`C-094`, `C-096`). */
export interface MediaProcessState {
  readonly processingState: 'queued' | 'processing' | 'processed' | 'failed';
  readonly scanState: 'pending' | 'clean' | 'held';
  readonly failureCode: MediaProcessFailureCode | null;
}

/** `C-096` Response 200. */
export interface MediaProcessResponse {
  readonly job: typeof MEDIA_PROCESS_JOB;
  readonly runKey: string;
  readonly idempotencyKey: string;
  readonly attachmentId: string;
  readonly outcome: 'completed' | 'retry_scheduled' | 'failed';
  /** True when answered from the recorded result without a second transcode, scan, change or event. */
  readonly replayed: boolean;
  readonly processingState: 'queued' | 'processing' | 'processed' | 'failed';
  readonly scanState: 'pending' | 'clean' | 'held';
  readonly failureCode: MediaProcessFailureCode | null;
  /** `malware` or `known_illegal_imagery`, or `null`. */
  readonly matchClass: string | null;
  /** The parent hold a scan match creates (`C-096`); never publishes. */
  readonly submissionHeld: boolean;
  readonly attemptsUsed: number;
  /** `C-001` instant of the next attempt, or `null`. */
  readonly nextAttemptAt: string | null;
  readonly variants: readonly string[];
  readonly eventsEmitted: readonly string[];
  readonly auditActions: readonly string[];
  readonly durationMs: number;
}

/** The validation outcome. */
export type MediaProcessReading =
  | { readonly ok: true; readonly request: MediaProcessRequest }
  | { readonly ok: false; readonly failure: MediaProcessFailure };

/** The keys `C-096` declares; anything else is refused. */
const DECLARED_KEYS = [
  'job',
  'runKey',
  'idempotencyKey',
  'attachmentId',
  'parent',
  'attempt',
  'dequeuedAt',
] as const;

/** `C-001` parent identifier form. */
const PARENT_ID_PATTERN = /^[a-z]{3}_[0-9A-Z]{4,26}$/;

/** Builds a `VALIDATION_FAILED` refusal. */
function invalid(
  cause: string,
  message: string,
  fields: Readonly<Record<string, MediaProcessFieldReason>>,
): MediaProcessFailure {
  return { ok: false, code: 'VALIDATION_FAILED', cause, message, fields };
}

/** The attachment identifier embedded in a `media-process` key, or `null`. */
function attachmentIdOfKey(key: string, pattern: RegExp): string | null {
  if (!pattern.test(key)) return null;
  const rest = key.slice('media-process:'.length);
  // Strip a trailing `:<attempt>` for a run key; an idempotency key has no attempt suffix.
  const attachmentPart = pattern === MEDIA_PROCESS_RUN_KEY_PATTERN ? rest.slice(0, rest.lastIndexOf(':')) : rest;
  return isAttachmentId(attachmentPart) ? attachmentPart : null;
}

/** Builds the stable idempotency key for an attachment. */
export function mediaProcessIdempotencyKeyFor(attachmentId: string): string {
  return `media-process:${attachmentId}`;
}

/** Builds a run key `media-process:<attachmentId>:<attempt>`. */
export function mediaProcessRunKeyFor(attachmentId: string, attempt: number): string {
  return `media-process:${attachmentId}:${String(attempt)}`;
}

/**
 * Validates one `C-096` request.
 *
 * Every field `C-096` does not declare is refused; a key that names a different attachment than
 * `attachmentId`, or a run key whose attempt does not match `attempt`, is refused rather than
 * replayed.
 *
 * @param raw - The request as the transport delivered it.
 */
export function readMediaProcessRequest(raw: unknown): MediaProcessReading {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, failure: invalid('REQUEST_MALFORMED', 'The queue item is not an object.', {}) };
  }
  const input = raw as Readonly<Record<string, unknown>>;
  const fields: Record<string, MediaProcessFieldReason> = {};

  for (const key of Object.keys(input)) {
    if (!(DECLARED_KEYS as readonly string[]).includes(key)) fields[key] = 'UNKNOWN_FIELD';
  }

  const job = input['job'];
  if (job === undefined || job === null || job === '') fields['job'] = 'REQUIRED';
  else if (job !== MEDIA_PROCESS_JOB) fields['job'] = 'ENUM_MISMATCH';

  const runKey = input['runKey'];
  if (runKey === undefined || runKey === null || runKey === '') fields['runKey'] = 'REQUIRED';
  else if (typeof runKey !== 'string' || !MEDIA_PROCESS_RUN_KEY_PATTERN.test(runKey)) {
    fields['runKey'] = 'PATTERN_MISMATCH';
  }

  const idempotencyKey = input['idempotencyKey'];
  if (idempotencyKey === undefined || idempotencyKey === null || idempotencyKey === '') {
    fields['idempotencyKey'] = 'REQUIRED';
  } else if (typeof idempotencyKey !== 'string' || !MEDIA_PROCESS_IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
    fields['idempotencyKey'] = 'PATTERN_MISMATCH';
  }

  const attachmentId = input['attachmentId'];
  if (attachmentId === undefined || attachmentId === null || attachmentId === '') {
    fields['attachmentId'] = 'REQUIRED';
  } else if (!isAttachmentId(attachmentId)) {
    fields['attachmentId'] = 'PATTERN_MISMATCH';
  }

  // A key that names a different attachment is a different request, not a replay (`C-096`).
  if (
    typeof attachmentId === 'string' &&
    isAttachmentId(attachmentId) &&
    typeof idempotencyKey === 'string' &&
    MEDIA_PROCESS_IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey) &&
    attachmentIdOfKey(idempotencyKey, MEDIA_PROCESS_IDEMPOTENCY_KEY_PATTERN) !== attachmentId
  ) {
    fields['idempotencyKey'] = 'REUSED_WITH_DIFFERENT_PAYLOAD';
  }

  const attempt = input['attempt'];
  if (attempt === undefined || attempt === null || attempt === '') fields['attempt'] = 'REQUIRED';
  else if (typeof attempt !== 'number' || !Number.isInteger(attempt) || attempt < 1 || attempt > MEDIA_PROCESS_MAX_ATTEMPTS) {
    fields['attempt'] = 'OUT_OF_BAND';
  }

  const dequeuedAt = input['dequeuedAt'];
  if (dequeuedAt === undefined || dequeuedAt === null || dequeuedAt === '') fields['dequeuedAt'] = 'REQUIRED';
  else if (typeof dequeuedAt !== 'string' || !INSTANT_PATTERN.test(dequeuedAt)) {
    fields['dequeuedAt'] = 'PATTERN_MISMATCH';
  }

  const parent = input['parent'];
  if (parent === undefined || parent === null) {
    fields['parent'] = 'REQUIRED';
  } else if (typeof parent !== 'object' || Array.isArray(parent)) {
    fields['parent'] = 'REQUIRED';
  } else {
    const p = parent as Readonly<Record<string, unknown>>;
    const kind = p['kind'];
    if (kind === undefined || kind === null || kind === '') fields['parent.kind'] = 'REQUIRED';
    else if (kind !== 'draft' && kind !== 'submission') fields['parent.kind'] = 'ENUM_MISMATCH';
    const id = p['id'];
    if (id === undefined || id === null || id === '') fields['parent.id'] = 'REQUIRED';
    else if (typeof id !== 'string' || !PARENT_ID_PATTERN.test(id)) fields['parent.id'] = 'PATTERN_MISMATCH';
    for (const key of Object.keys(p)) {
      if (key !== 'kind' && key !== 'id') fields[`parent.${key}`] = 'UNKNOWN_FIELD';
    }
  }

  // A run key names the same attachment it carries (`C-096`).
  if (
    typeof attachmentId === 'string' &&
    isAttachmentId(attachmentId) &&
    typeof runKey === 'string' &&
    MEDIA_PROCESS_RUN_KEY_PATTERN.test(runKey)
  ) {
    const named = attachmentIdOfKey(runKey, MEDIA_PROCESS_RUN_KEY_PATTERN);
    if (named !== attachmentId) fields['runKey'] = 'PATTERN_MISMATCH';
    // The attempt in the key is the attempt the item carries.
    if (typeof attempt === 'number' && Number.isInteger(attempt)) {
      const keyAttempt = Number(runKey.slice(runKey.lastIndexOf(':') + 1));
      if (keyAttempt !== attempt) fields['runKey'] = 'PATTERN_MISMATCH';
    }
    // The idempotency key names that attachment too.
    if (typeof idempotencyKey === 'string' && MEDIA_PROCESS_IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
      if (idempotencyKey !== mediaProcessIdempotencyKeyFor(attachmentId)) {
        fields['idempotencyKey'] = 'REUSED_WITH_DIFFERENT_PAYLOAD';
      }
    }
  }

  if (Object.keys(fields).length > 0) {
    return {
      ok: false,
      failure: invalid('MEDIA_PROCESS_REQUEST_INVALID', 'The queue item does not match C-096.', fields),
    };
  }

  const validParent = parent as { readonly kind: 'draft' | 'submission'; readonly id: string };
  return {
    ok: true,
    request: {
      job: MEDIA_PROCESS_JOB,
      runKey: runKey as string,
      idempotencyKey: idempotencyKey as string,
      attachmentId: attachmentId as string,
      parent: { kind: validParent.kind, id: validParent.id },
      attempt: attempt as number,
      dequeuedAt: dequeuedAt as string,
    },
  };
}

/** The scheduler registration for the `media-process-sweep` entry (`C-096`). */
export const MEDIA_PROCESS_SWEEP_REGISTRATION = {
  job: MEDIA_PROCESS_SWEEP_JOB,
  contract: MEDIA_PROCESS_CONTRACT,
  lockScope: MEDIA_PROCESS_SWEEP_LOCK_SCOPE,
  schedule: MEDIA_PROCESS_SWEEP_SCHEDULE,
  /** `C-096`: the sweep is untracked by the run ledger; there is no run key. */
  runTracked: false,
} as const;

/** The media-process queue-job registration (C-096); a per-message job, not a scheduler tick. */
export const MEDIA_PROCESS_REGISTRATION = {
  job: MEDIA_PROCESS_JOB,
  contract: MEDIA_PROCESS_CONTRACT,
} as const;
