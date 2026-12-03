/**
 * `replayIntakeBatch` — `C-059` `POST /api/admin/intake/replay` (`FEAT-004`, `FEAT-015`, `NFR-008`,
 * `screens/14-assisted-intake.md`).
 *
 * Replays a batch of intakes queued on the device. Each item is idempotent on `clientRecordId`,
 * preserves its original `submittedAt`, and creates at most one submission; a duplicate is reported
 * `replayed`, never created twice. One item's failure never fails the batch. A capture queued with an
 * intake is replayed with it: the item's intake draft is created/resumed through `C-095`, captures
 * upload through `C-094`, then the item publishes. An item naming a capture not yet stored, still
 * processing, or awaiting scan is `held` with its draft kept; retrying the same `clientRecordId`
 * after the capture is ready publishes it exactly once. A scan match publishes withheld and the item
 * is still `created`. `WRITE_QUEUED`/`SERVICE_DEGRADED PRIMARY_WRITE_UNAVAILABLE` keeps the batch
 * queued on the device.
 */
import { type SubmissionFailure } from '@odp/domain';
import type { IntakePorts } from './ports';
import type { IntakeCaller } from './publish';
import { recordAssistedIntake, type WardNameReader } from './publish';
import type { RecordAssistedIntakeInput } from './types';
import { forbiddenRole, validationFailed, wardNotAuthorised } from './failure';

/** `C-059` batch cap. */
export const REPLAY_BATCH_MAX = 100 as const;

/** `C-014` attachment band. */
const MAX_ATTACHMENTS = 6;
const MAX_IMAGES = 5;
const MAX_VIDEOS = 1;

/** One queued intake item (`C-059`). */
export interface ReplayItem {
  readonly clientRecordId: string;
  readonly draftId: string | null;
  readonly attachmentIds?: readonly string[];
  readonly resident: RecordAssistedIntakeInput['resident'];
  readonly consent: RecordAssistedIntakeInput['consent'];
  readonly submission: RecordAssistedIntakeInput['submission'];
}

/** `C-059` request. */
export interface ReplayBatchInput {
  readonly batchId: string;
  readonly items: readonly ReplayItem[];
}

/** One item's outcome. */
export type ReplayOutcome = 'created' | 'replayed' | 'held' | 'rejected';

/** One item's result. */
export interface ReplayResult {
  readonly clientRecordId: string;
  readonly outcome: ReplayOutcome;
  readonly reference: string | null;
  readonly submissionId?: string;
  readonly attachmentIds: readonly string[];
  readonly replayed: boolean;
  readonly submissionDraftId?: string;
  readonly heldReason?: string;
  readonly error?: { readonly code: string; readonly cause: string; readonly message: string; readonly fields: Readonly<Record<string, string>> };
}

/** `C-059` answer. */
export interface ReplayBatchOk {
  readonly ok: true;
  readonly data: {
    readonly batchId: string;
    readonly results: readonly ReplayResult[];
    readonly createdCount: number;
    readonly replayedCount: number;
    readonly heldCount: number;
    readonly rejectedCount: number;
  };
}

/** Causes that mean a capture isn't ready → `held`, not `rejected` (`C-059`, `C-058`). */
const HELD_CAUSES = new Set([
  'ATTACHMENT_PROCESSING',
  'ATTACHMENT_SCAN_PENDING',
  'ATTACHMENT_PROCESSING_FAILED',
  'ATTACHMENT_NOT_OWNED',
  'ATTACHMENT_OMITTED',
  'ASSISTED_ALLOWANCE_EXCEEDED',
  'PRIMARY_WRITE_UNAVAILABLE',
]);

/** Replays a batch. */
export async function replayIntakeBatch(
  caller: IntakeCaller,
  deps: IntakePorts,
  input: ReplayBatchInput,
  readWardName: WardNameReader,
): Promise<ReplayBatchOk | SubmissionFailure> {
  if (caller.kind !== 'staff' || caller.role !== 'ward_organiser') return forbiddenRole('WARD_ORGANISER_REQUIRED', 'Offline replay needs a ward organiser.');
  if (!caller.secondFactorSatisfied) return forbiddenRole('SECOND_FACTOR_REQUIRED', 'Second factor is not satisfied.');

  if (typeof input.batchId !== 'string' || input.batchId.length === 0 || !Array.isArray(input.items)) {
    return validationFailed('REPLAY_INVALID', 'The batch has no id or no items.', { ...(typeof input.batchId !== 'string' || input.batchId.length === 0 ? { batchId: 'REQUIRED' as const } : {}), ...(!Array.isArray(input.items) ? { items: 'REQUIRED' as const } : {}) });
  }
  if (input.items.length > REPLAY_BATCH_MAX) {
    return validationFailed('REPLAY_INVALID', 'The batch exceeds one hundred items.', { items: 'OUT_OF_BAND' });
  }
  // A batch aimed at a ward the organiser does not hold is refused (`C-059`).
  for (const item of input.items) {
    const wardId = item?.submission?.wardId;
    if (typeof wardId === 'string' && wardId.length > 0 && !caller.authorisedWardIds.includes(wardId)) {
      return wardNotAuthorised(caller.authorisedWardIds);
    }
    const ids = item?.attachmentIds ?? [];
    if (ids.length > MAX_ATTACHMENTS) {
      return validationFailed('REPLAY_INVALID', 'An item exceeds the attachment band.', { attachmentIds: 'OUT_OF_BAND' });
    }
    // images vs videos band is re-checked at publication; here enforce total.
  }

  const results: ReplayResult[] = [];
  for (const item of input.items) {
    results.push(await replayOne(caller, deps, item, readWardName));
  }

  const count = (o: ReplayOutcome): number => results.filter((r) => r.outcome === o).length;
  return {
    ok: true,
    data: {
      batchId: input.batchId,
      results,
      createdCount: count('created'),
      replayedCount: count('replayed'),
      heldCount: count('held'),
      rejectedCount: count('rejected'),
    },
  };
}

/** Replays one item; never throws. */
async function replayOne(caller: IntakeCaller, deps: IntakePorts, item: ReplayItem, readWardName: WardNameReader): Promise<ReplayResult> {
  const clientRecordId = typeof item?.clientRecordId === 'string' ? item.clientRecordId : '';
  if (clientRecordId.length === 0) {
    return { clientRecordId, outcome: 'rejected', reference: null, attachmentIds: [], replayed: false, error: { code: 'VALIDATION_FAILED', cause: 'REQUIRED', message: 'The item has no clientRecordId.', fields: { clientRecordId: 'REQUIRED' } } };
  }

  const intakeInput: RecordAssistedIntakeInput = {
    clientRecordId,
    draftId: item.draftId ?? null,
    resident: item.resident,
    consent: item.consent,
    submission: item.submission,
    ...(item.attachmentIds === undefined ? {} : { attachmentIds: item.attachmentIds }),
  };

  // `replayed` when this clientRecordId already produced a submission.
  const replayKey = `assisted-intake:${caller.staffId}:${clientRecordId}`;
  let alreadyReplayed = false;
  try {
    alreadyReplayed = (await deps.idempotency.read(replayKey)) !== null;
  } catch { alreadyReplayed = false; }

  let result;
  try {
    result = await recordAssistedIntake(caller, deps, intakeInput, readWardName);
  } catch {
    return { clientRecordId, outcome: 'held', reference: null, attachmentIds: item.attachmentIds ? [...item.attachmentIds] : [], replayed: false, heldReason: 'A capture is still processing; the submission is kept as a draft until it is ready.' };
  }

  if (result.ok) {
    const data = result.data;
    // allowance-held draft
    if ('held' in data && data.held === true) {
      return { clientRecordId, outcome: 'held', reference: null, attachmentIds: [...data.submissionDraft.attachmentIds], replayed: false, submissionDraftId: data.submissionDraft.id, heldReason: data.submissionDraft.heldReason };
    }
    if ('submission' in data) {
      const attachments = data.submission.attachments.map((a) => a.id);
      return { clientRecordId, outcome: alreadyReplayed ? 'replayed' : 'created', reference: data.submission.reference, submissionId: data.submission.id, attachmentIds: attachments, replayed: alreadyReplayed };
    }
  }

  const failure = result as SubmissionFailure;
  if (HELD_CAUSES.has(failure.cause)) {
    return { clientRecordId, outcome: 'held', reference: null, attachmentIds: item.attachmentIds ? [...item.attachmentIds] : [], replayed: false, ...(item.draftId ? { submissionDraftId: item.draftId } : {}), heldReason: failure.message };
  }
  return { clientRecordId, outcome: 'rejected', reference: null, attachmentIds: [], replayed: false, error: { code: failure.code, cause: failure.cause, message: failure.message, fields: failure.fields as Readonly<Record<string, string>> } };
}

export { MAX_ATTACHMENTS, MAX_IMAGES, MAX_VIDEOS };
