/**
 * Receiving one evidence attachment (`C-094`, `FEAT-015`).
 *
 * The route parses the transport; this module decides nothing on its own. It hands the file to the
 * platform's media processor for format proof and dimensions, asks the domain's `admitAttachment`
 * whether the draft may take it, stages the received bytes under the new `att_` identifier, records
 * the queued row, and answers the `C-094` shape. The worker (`C-096`) owns the processing and scan
 * transitions that follow.
 *
 * Idempotency has two halves, exactly as the contract states: the request key identifies one
 * transfer, and the received bytes' checksum identifies the media. The same key with the same bytes
 * replays the recorded answer, a new key with bytes the draft already holds returns that attachment
 * and stores nothing twice, and one key reused for different bytes is refused with
 * `REUSED_WITH_DIFFERENT_PAYLOAD`.
 *
 * A filename never enters this module: the browser's name is not read, stored, logged or keyed.
 *
 * @module media/uploads
 */
import { createHash } from 'node:crypto';
import {
  claimIdempotencyKey,
  completeIdempotencyClaim,
  createAttachmentRepository,
  withTransaction,
  type Database,
} from '@odp/db';
import {
  admitAttachment,
  attachmentFailure,
  toIsoSeconds,
  type AttachmentCaller,
  type AttachmentContentType,
  type AttachmentFailure,
  type AttachmentKind,
  type AttachmentProcessingState,
  type AttachmentScanState,
} from '@odp/domain';
import type { Platform } from '@odp/platform';
import { createAttachmentPorts } from './ports';
import { stagingKeyFor } from './staging';

/** The platform processor's refusal, read through the port's own result type. */
type MediaRefusal = Extract<
  Awaited<ReturnType<Platform['mediaProcessor']['process']>>,
  { readonly ok: false }
>['refusal'];

/** One accepted attachment as `C-094` answers it. */
export interface AcceptedAttachment {
  readonly id: string;
  readonly kind: AttachmentKind;
  readonly contentType: AttachmentContentType;
  readonly position: number;
  readonly processingState: AttachmentProcessingState;
  readonly scanState: AttachmentScanState;
  readonly createdAt: string;
}

/** The upload answer. */
export interface UploadAccepted {
  readonly ok: true;
  readonly attachment: AcceptedAttachment;
  readonly idempotentReplay: boolean;
}

/** The upload answer, or the refusal that stopped it. */
export type UploadResult = UploadAccepted | AttachmentFailure;

/** A received file, as the route read it. */
export interface ReceivedFile {
  readonly bytes: Uint8Array;
  /** The browser's declaration, used only as a diagnostic hint; the bytes decide. */
  readonly declaredContentType: string | null;
}

/** The upload's inputs. */
export interface UploadInput {
  readonly caller: AttachmentCaller;
  readonly draftId: string;
  readonly idempotencyKey: string;
  readonly file: ReceivedFile;
  readonly correlationId?: string;
}

/** Carries a refusal out of a transaction so PostgreSQL rolls the partial write back. */
class Refused<T> {
  readonly failure: T;

  constructor(failure: T) {
    this.failure = failure;
  }
}

/** The SHA-256 of the received bytes, for replay recognition. Never published. */
function checksumOf(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Maps a platform processing refusal onto the `C-094` field reason and code.
 *
 * The platform's reasons are finer than the contract's tokens, so every one lands on a stated code
 * rather than a new vocabulary (`C-094`, `C-096` notes).
 */
export function uploadRefusalFromMedia(refusal: MediaRefusal): AttachmentFailure {
  switch (refusal.reason) {
    case 'FORMAT_UNSUPPORTED':
    case 'VIDEO_CODEC_UNSUPPORTED':
    case 'AUDIO_CODEC_UNSUPPORTED':
      return attachmentFailure(
        'VALIDATION_FAILED',
        'ATTACHMENT_FILE_INVALID',
        'That file is not one of the accepted formats.',
        { file: 'ENUM_MISMATCH' },
      );
    case 'IMAGE_TOO_LARGE_BYTES':
    case 'VIDEO_TOO_LARGE_BYTES':
    case 'VIDEO_TOO_LONG':
      return attachmentFailure(
        'VALIDATION_FAILED',
        'ATTACHMENT_FILE_TOO_LARGE',
        refusal.limit === undefined
          ? 'That file is above the size or length this submission accepts.'
          : `That file is above the ${String(refusal.limit.value)} ${refusal.limit.unit} limit.`,
        { file: 'OUT_OF_BAND' },
      );
    case 'DECODE_FAILED':
      return attachmentFailure(
        'VALIDATION_FAILED',
        'ATTACHMENT_FILE_INVALID',
        'That file could not be read as an image or a video.',
        { file: 'PATTERN_MISMATCH' },
      );
    case 'PROCESSING_TIMEOUT':
    case 'PROCESSING_FAILED':
      return attachmentFailure(
        'SERVICE_DEGRADED',
        'MEDIA_PROCESSING_UNAVAILABLE',
        'The file could not be prepared just now. Nothing was stored; try the upload again.',
      );
  }
}

/** The answer's public projection: no storage key, filename or checksum. */
function present(row: {
  readonly id: string;
  readonly kind: AttachmentKind;
  readonly contentType: AttachmentContentType;
  readonly position: number;
  readonly processingState: AttachmentProcessingState;
  readonly scanState: AttachmentScanState;
  readonly createdAt: string;
}): AcceptedAttachment {
  return {
    id: row.id,
    kind: row.kind,
    contentType: row.contentType,
    position: row.position,
    processingState: row.processingState,
    scanState: row.scanState,
    createdAt: row.createdAt,
  };
}

/**
 * Receives one upload against the caller's draft.
 *
 * @param platform - The composition root's media storage and processor.
 * @param database - The primary database handle the transaction opens on.
 * @param input - The caller, draft, idempotency key and bytes.
 */
export async function receiveAttachment(
  platform: Platform,
  database: Database,
  input: UploadInput,
): Promise<UploadResult> {
  const bytes = Uint8Array.from(input.file.bytes);
  const byteSize = bytes.byteLength;
  if (byteSize < 1) {
    return attachmentFailure(
      'VALIDATION_FAILED',
      'ATTACHMENT_FILE_INVALID',
      'Choose a file to upload.',
      { file: 'REQUIRED' },
    );
  }

  // The bytes decide the format; the browser's declared type is never trusted (`C-094`).
  const processed = await platform.mediaProcessor.process({
    body: bytes,
    ...(input.file.declaredContentType === null
      ? {}
      : { declaredContentType: input.file.declaredContentType }),
  });
  if (!processed.ok) return uploadRefusalFromMedia(processed.refusal);
  const media = processed.media;

  const checksum = checksumOf(bytes);
  const createdAt = toIsoSeconds(platform.clock.now());
  const expiresAt = toIsoSeconds(new Date(platform.clock.now().getTime() + 24 * 60 * 60 * 1000));
  const attachmentId = platform.ids.next('att');
  const fingerprint = JSON.stringify(['attachment.upload', input.draftId, checksum]);
  const scope = 'attachment';

  try {
    return await withTransaction(async (transaction) => {
      const ports = createAttachmentPorts(transaction, platform);
      const claim = await claimIdempotencyKey(transaction, {
        scope,
        key: input.idempotencyKey,
        fingerprint,
        now: createdAt,
        expiresAt,
      });
      if (claim.kind === 'conflict') {
        throw new Refused(
          attachmentFailure(
            'VALIDATION_FAILED',
            'IDEMPOTENCY_KEY_REUSED',
            'That idempotency key was already used for a different upload.',
            { 'Idempotency-Key': 'REUSED_WITH_DIFFERENT_PAYLOAD' },
          ),
        );
      }
      if (claim.kind === 'in_progress') {
        throw new Refused(
          attachmentFailure(
            'SERVICE_DEGRADED',
            'UPLOAD_IN_PROGRESS',
            'That upload is still being received. Try again in a moment.',
          ),
        );
      }
      if (claim.kind === 'replay') {
        const recorded = claim.response as UploadAccepted;
        return { ...recorded, idempotentReplay: true };
      }

      const admission = await admitAttachment(input.caller, ports, {
        draftId: input.draftId,
        contentType: media.contentType,
        byteSize,
        ...(media.kind === 'video' ? { durationSeconds: media.durationSeconds } : {}),
      });
      if (!admission.ok) throw new Refused(admission);

      // The same bytes for the same draft are one attachment, even under a new request key.
      const held = await ports.attachments.listForDraft(input.draftId);
      const existing = held.find((row) => row.attachment.checksum === checksum);
      if (existing !== undefined) {
        const answer: UploadAccepted = {
          ok: true,
          attachment: present({
            ...existing.attachment,
            processingState: existing.processingState,
          }),
          idempotentReplay: true,
        };
        await completeIdempotencyClaim(transaction, {
          scope,
          key: input.idempotencyKey,
          fingerprint,
          response: answer,
        });
        return answer;
      }

      // The original is staged under a key of its own, never under a processed variant key. The
      // worker reads it through `storageReference`, writes `media/<att>/<variant>` without having to
      // delete an object first, and removes the staged original only after success (`C-096`).
      const stagingKey = stagingKeyFor(attachmentId);
      const staged = await platform.storage.put({
        key: stagingKey,
        body: bytes,
        contentType: media.contentType,
      });

      try {
        const created = await createAttachmentRepository(transaction).create({
          id: attachmentId,
          parent: { draftId: input.draftId },
          kind: admission.kind,
          contentType: media.contentType,
          byteSize,
          width: media.width,
          height: media.height,
          ...(media.kind === 'video' ? { durationSeconds: media.durationSeconds } : {}),
          position: admission.position,
          storageReference: staged.key,
          checksum,
          createdAt,
        });

        if (!created.created) {
          await platform.storage.delete(staged.key).catch(() => undefined);
          const answer: UploadAccepted = {
            ok: true,
            attachment: present(created.attachment),
            idempotentReplay: true,
          };
          await completeIdempotencyClaim(transaction, {
            scope,
            key: input.idempotencyKey,
            fingerprint,
            response: answer,
          });
          return answer;
        }

        const answer: UploadAccepted = {
          ok: true,
          attachment: present(created.attachment),
          idempotentReplay: false,
        };
        await completeIdempotencyClaim(transaction, {
          scope,
          key: input.idempotencyKey,
          fingerprint,
          response: answer,
        });
        return answer;
      } catch (error) {
        // The row did not commit, so neither may its staged original.
        await platform.storage.delete(stagingKey).catch(() => undefined);
        throw error;
      }
    }, database);
  } catch (error) {
    if (error instanceof Refused) return error.failure as AttachmentFailure;
    throw error;
  }
}
