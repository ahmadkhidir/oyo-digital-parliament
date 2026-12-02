/**
 * The attachment repository (`FEAT-015`, `C-013`, `C-014`, `C-054`, `C-094`, `C-096`).
 *
 * Proves the behaviour the issue names: an idempotent create by parent and checksum, the parent's
 * at-most-five-images-and-one-video rule enforced by the database, ownership on read, ordered listing,
 * processing and scan transitions that replay as no-ops, description writes, a draft discard that
 * hands back the stored keys, and a legal-duty deletion that keeps the row. The media-queue cases prove
 * the worker can read the backlog oldest first, that the reads use `attachment_processing_idx` rather
 * than a sequential scan, and that a requeue clears a failed attempt's variants without resurrecting a
 * terminal row. The raw SQL cases prove the database refuses a second video, a sixth image and a
 * changed parent rather than trusting the repository.
 */
import { describe, expect, it } from 'vitest';
import { createAttachmentRepository, type NewAttachment } from './attachment.repository.ts';
import { createSubmissionDraftRepository } from '../submissions/submission-draft.repository.ts';
import {
  createMember,
  createStaffUser,
  createSubmission,
  createTestDatabase,
  createWard,
  T0,
} from '../../testing/index.ts';
import type { TestDatabase } from '../../testing/index.ts';

let checksumCounter = 0;

/** A deterministic 64-character checksum, distinct per call unless overridden. */
function checksum(): string {
  checksumCounter += 1;
  return checksumCounter.toString(16).padStart(64, '0');
}

/** A draft with an explicit identifier, for a fixture that needs one parent per attachment. */
async function draftNamed(database: TestDatabase, memberId: string, id: string): Promise<void> {
  const drafts = createSubmissionDraftRepository(database.db);
  await drafts.create({
    id,
    authorId: memberId,
    wardStatus: 'unresolved',
    status: 'draft',
    createdAt: T0,
    updatedAt: T0,
    expiresAt: '2026-02-04T09:00:00Z',
  });
}

/** A draft the member owns, for the attachment to hang from. */
async function draftFor(
  database: TestDatabase,
  memberId: string,
  wardId: string | null,
): Promise<string> {
  const drafts = createSubmissionDraftRepository(database.db);
  const id = `sdr_${checksumCounter.toString(36).toUpperCase().padStart(4, '0')}${'A'}`;
  await drafts.create({
    id,
    authorId: memberId,
    ...(wardId === null ? {} : { wardId }),
    wardStatus: wardId === null ? 'unresolved' : 'resolved',
    status: 'draft',
    createdAt: T0,
    updatedAt: T0,
    expiresAt: '2026-02-04T09:00:00Z',
  });
  return id;
}

/** One image in a draft's next position. */
function image(
  draftId: string,
  position: number,
  overrides: Partial<NewAttachment> = {},
): NewAttachment {
  return {
    id: overrides.id ?? `att_I${String(position).padStart(3, '0')}${checksumCounter}Z`,
    parent: { draftId },
    kind: 'image',
    contentType: 'image/jpeg',
    byteSize: 1843200,
    width: 2048,
    height: 1536,
    position,
    storageReference: `media/${draftId}/${position}/original.jpg`,
    thumbnailStorageReference: `media/${draftId}/${position}/thumb.jpg`,
    checksum: checksum(),
    altText: 'A dry standpipe beside the market stalls.',
    createdAt: T0,
    ...overrides,
  };
}

/** The one video in a draft's sixth position. */
function video(draftId: string, overrides: Partial<NewAttachment> = {}): NewAttachment {
  return {
    id: overrides.id ?? `att_V${String(checksumCounter).padStart(3, '0')}Z`,
    parent: { draftId },
    kind: 'video',
    contentType: 'video/mp4',
    byteSize: 25000000,
    width: 1280,
    height: 720,
    durationSeconds: 30,
    position: 6,
    storageReference: `media/${draftId}/6/media.mp4`,
    thumbnailStorageReference: `media/${draftId}/6/thumb.jpg`,
    posterStorageReference: `media/${draftId}/6/poster.jpg`,
    checksum: checksum(),
    caption: 'The queue at the dry standpipe.',
    createdAt: T0,
    ...overrides,
  };
}

/** One statement the repository issued, as PostgreSQL received it. */
interface CapturedStatement {
  readonly sql: string;
  readonly params: readonly unknown[];
}

/**
 * Runs `work` while recording the statement it sends, so the plan PostgreSQL chose for the
 * repository's own query can be read rather than a copy of it (`C-096`).
 */
async function captureStatement(
  database: TestDatabase,
  work: () => Promise<unknown>,
): Promise<CapturedStatement> {
  const pool = database.pool;
  const original = pool.query;
  const delegated = original.bind(pool) as (...args: unknown[]) => unknown;
  const captured: CapturedStatement[] = [];

  pool.query = ((query: unknown, values?: unknown) => {
    // The driver is handed either the SQL text or a query config carrying `text`; both name the
    // statement PostgreSQL will plan.
    const text =
      typeof query === 'string'
        ? query
        : typeof query === 'object' && query !== null && 'text' in query
          ? (query as { readonly text: unknown }).text
          : undefined;
    if (typeof text === 'string') {
      captured.push({ sql: text, params: (values as unknown[] | undefined) ?? [] });
    }
    return delegated(query, values);
  }) as unknown as typeof pool.query;

  try {
    await work();
  } finally {
    pool.query = original;
  }

  const statement = captured.at(-1);
  if (statement === undefined) {
    throw new Error('the repository issued no statement to explain.');
  }
  return statement;
}

/** One node of an `EXPLAIN (FORMAT JSON)` plan. */
interface PlanNode {
  readonly 'Node Type': string;
  readonly 'Index Name'?: string;
  readonly Plans?: readonly PlanNode[];
}

/** Every node of a plan, parents before children. */
function planNodes(node: PlanNode): PlanNode[] {
  return [node, ...(node.Plans ?? []).flatMap(planNodes)];
}

/** Reads the plan PostgreSQL chooses for one captured statement. */
async function explainPlan(
  database: TestDatabase,
  statement: CapturedStatement,
): Promise<PlanNode[]> {
  const explained = await database.pool.query<{
    'QUERY PLAN': readonly { Plan: PlanNode }[];
  }>(`explain (format json) ${statement.sql}`, [...statement.params]);
  return explained.rows.flatMap((row) =>
    row['QUERY PLAN'].flatMap((entry) => planNodes(entry.Plan)),
  );
}

/**
 * Fills the table with a realistic backlog: the oldest rows wait in the queue, the next are claimed,
 * and the rest are terminal. Terminal rows never enter `attachment_processing_idx`, so the plan for a
 * queue read has a genuine choice between the partial index and a scan of the whole table.
 */
async function populateQueue(database: TestDatabase, memberId: string): Promise<void> {
  const queued = 40;
  const inFlight = 10;
  const total = 3000;

  await database.pool.query(
    `insert into submission_draft
       (id, author_id, ward_status, status, created_at, updated_at, expires_at)
     select 'sdr_' || lpad(n::text, 4, '0'), $1, 'unresolved', 'draft',
            $2::timestamptz, $2::timestamptz, $3::timestamptz
     from generate_series(1, ${total}) as n`,
    [memberId, T0, '2026-02-04T09:00:00Z'],
  );

  await database.pool.query(
    `insert into attachment
       (id, draft_id, kind, storage_reference, content_type, byte_size, width, height, checksum,
        position, created_at, processing_state, scan_state, processed_at)
     select
       'att_' || lpad(n::text, 4, '0'),
       'sdr_' || lpad(n::text, 4, '0'),
       'image',
       'media/queue/' || n || '/original.jpg',
       'image/jpeg',
       1000, 100, 100, md5(n::text), 1,
       $1::timestamptz + (n || ' seconds')::interval,
       (case when n <= ${queued} then 'queued'
             when n <= ${queued + inFlight} then 'processing'
             else 'processed' end)::attachment_processing_state,
       'pending',
       case when n > ${queued + inFlight}
            then $1::timestamptz + (n || ' seconds')::interval + interval '1 second'
            else null end
     from generate_series(1, ${total}) as n`,
    [T0],
  );

  await database.pool.query('analyze attachment');
}

describe('attachment repository', () => {
  it('creates an accepted upload once and replays the same bytes as the same attachment', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db);
      const memberId = await createMember(database.db, { wardId });
      const draftId = await draftFor(database, memberId, wardId);
      const repository = createAttachmentRepository(database.db);

      const first = image(draftId, 1);
      const created = await repository.create(first);
      expect(created.created).toBe(true);
      expect(created.attachment).toMatchObject({
        id: first.id,
        draftId,
        kind: 'image',
        position: 1,
        processingState: 'queued',
        scanState: 'pending',
        altText: 'A dry standpipe beside the market stalls.',
      });
      expect(created.attachment.submissionId).toBeUndefined();
      expect(created.attachment.processedAt).toBeUndefined();

      // `C-094`: the same bytes for the same draft return the recorded attachment and store nothing
      // twice, even when the caller presents a fresh identifier and storage key.
      const replay = await repository.create(
        image(draftId, 1, { id: 'att_REPLAY1Z', checksum: first.checksum }),
      );
      expect(replay.created).toBe(false);
      expect(replay.attachment.id).toBe(first.id);
      expect(await repository.countByParent({ draftId })).toEqual({ images: 1, videos: 0 });
    } finally {
      await database.dispose();
    }
  });

  it('holds at most five images and one video per parent in the database', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db);
      const memberId = await createMember(database.db, { wardId });
      const draftId = await draftFor(database, memberId, wardId);
      const repository = createAttachmentRepository(database.db);

      for (let position = 1; position <= 5; position += 1) {
        await repository.create(image(draftId, position));
      }
      await repository.create(video(draftId));
      expect(await repository.countByParent({ draftId })).toEqual({ images: 5, videos: 1 });

      // A second video has nowhere to sit: position 6 is taken and no other position accepts a video.
      await expect(
        repository.create(video(draftId, { checksum: checksum() })),
      ).rejects.toMatchObject({
        cause: { code: '23505' },
      });

      // A sixth image has no free place among positions 1-5.
      await expect(
        database.pool.query(
          `insert into attachment
             (id, draft_id, kind, storage_reference, content_type, byte_size, width, height,
              checksum, position, created_at)
           values ('att_SIXTHIMAGE', $1, 'image', 'media/sixth.jpg', 'image/jpeg', 1000, 100, 100, $2, 5, $3)`,
          [draftId, checksum(), T0],
        ),
      ).rejects.toMatchObject({ code: '23505' });

      // A video outside position 6, or an image at position 6, is refused by the position rule itself.
      await expect(
        database.pool.query(
          `insert into attachment
             (id, draft_id, kind, storage_reference, content_type, byte_size, width, height,
              checksum, position, created_at)
           values ('att_IMAGEATSIX', $1, 'image', 'media/sixth.jpg', 'image/jpeg', 1000, 100, 100, $2, 6, $3)`,
          [draftId, checksum(), T0],
        ),
      ).rejects.toMatchObject({ code: '23514' });
    } finally {
      await database.dispose();
    }
  });

  it('refuses an attachment with two parents or with none', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db);
      const memberId = await createMember(database.db, { wardId });
      const submissionId = await createSubmission(database.db, { authorId: memberId, wardId });
      const draftId = await draftFor(database, memberId, wardId);

      const insert = (id: string, draft: string | null, submission: string | null) =>
        database.pool.query(
          `insert into attachment
             (id, draft_id, submission_id, kind, storage_reference, content_type, byte_size, width,
              height, checksum, position, created_at)
           values ($1, $2, $3, 'image', $4, 'image/jpeg', 1000, 100, 100, $5, 1, $6)`,
          [id, draft, submission, `media/${id}.jpg`, checksum(), T0],
        );

      await expect(insert('att_TWOPARENTS', draftId, submissionId)).rejects.toMatchObject({
        code: '23514',
      });
      await expect(insert('att_NOPARENTS', null, null)).rejects.toMatchObject({ code: '23514' });
    } finally {
      await database.dispose();
    }
  });

  it('keeps the parent fixed except for publication adopting a draft into its submission', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db);
      const memberId = await createMember(database.db, { wardId });
      const submissionId = await createSubmission(database.db, { authorId: memberId, wardId });
      const otherId = await createSubmission(database.db, { authorId: memberId, wardId });
      const draftId = await draftFor(database, memberId, wardId);
      const repository = createAttachmentRepository(database.db);

      const created = await repository.create(image(draftId, 1));

      // The one permitted transition is publication adopting the draft's row into a submission.
      await expect(
        database.pool.query(
          'update attachment set submission_id = $1, draft_id = null where id = $2',
          [otherId, created.attachment.id],
        ),
      ).resolves.toMatchObject({ rowCount: 1 });

      // Once adopted, the parent is fixed: a second move, even to another submission, is refused.
      await expect(
        database.pool.query('update attachment set submission_id = $1 where id = $2', [
          submissionId,
          created.attachment.id,
        ]),
      ).rejects.toMatchObject({ code: '23514' });

      // Rolling a published attachment back to a draft is refused as well.
      await expect(
        database.pool.query(
          'update attachment set submission_id = null, draft_id = $1 where id = $2',
          [draftId, created.attachment.id],
        ),
      ).rejects.toMatchObject({ code: '23514' });
    } finally {
      await database.dispose();
    }
  });

  it('adopts a published draft’s attachments into the submission', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db);
      const memberId = await createMember(database.db, { wardId });
      const submissionId = await createSubmission(database.db, { authorId: memberId, wardId });
      const draftId = await draftFor(database, memberId, wardId);
      const repository = createAttachmentRepository(database.db);

      const first = await repository.create(image(draftId, 1));
      await repository.create(video(draftId));

      const adopted = await repository.adoptForSubmission(draftId, submissionId);
      expect(adopted.map((record) => record.position)).toEqual([1, 6]);
      expect(adopted.every((record) => record.submissionId === submissionId)).toBe(true);
      expect(adopted.every((record) => record.draftId === undefined)).toBe(true);

      const adoptedFirst = await repository.findById(first.attachment.id);
      expect(adoptedFirst?.submissionId).toBe(submissionId);
      expect(await repository.listByParent({ draftId })).toEqual([]);
      expect(await repository.countByParent({ submissionId })).toEqual({ images: 1, videos: 1 });
    } finally {
      await database.dispose();
    }
  });

  it('reads by identifier only for the author or the organiser who holds the ward', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db);
      const otherWardId = await createWard(database.db);
      const memberId = await createMember(database.db, { wardId });
      const otherMemberId = await createMember(database.db, { wardId: otherWardId });
      const organiserId = await createStaffUser(database.db, {
        role: 'ward_organiser',
      });
      const outsiderId = await createStaffUser(database.db, { role: 'ward_organiser' });
      await database.pool.query('update staff_user set authorised_ward_ids = $1 where id = $2', [
        [wardId],
        organiserId,
      ]);
      await database.pool.query('update staff_user set authorised_ward_ids = $1 where id = $2', [
        [otherWardId],
        outsiderId,
      ]);
      const draftId = await draftFor(database, memberId, wardId);
      const repository = createAttachmentRepository(database.db);
      const created = await repository.create(image(draftId, 1));

      await expect(
        repository.findByIdForOwner(created.attachment.id, { memberId }),
      ).resolves.toMatchObject({ id: created.attachment.id });
      await expect(
        repository.findByIdForOwner(created.attachment.id, { memberId: otherMemberId }),
      ).resolves.toBeNull();
      await expect(
        repository.findByIdForOwner(created.attachment.id, { staffId: organiserId }),
      ).resolves.toMatchObject({ id: created.attachment.id });
      await expect(
        repository.findByIdForOwner(created.attachment.id, { staffId: outsiderId }),
      ).resolves.toBeNull();
    } finally {
      await database.dispose();
    }
  });

  it('lists a parent’s attachments in position order', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db);
      const memberId = await createMember(database.db, { wardId });
      const draftId = await draftFor(database, memberId, wardId);
      const repository = createAttachmentRepository(database.db);

      await repository.create(image(draftId, 3));
      await repository.create(video(draftId));
      await repository.create(image(draftId, 1));
      await repository.create(image(draftId, 2));

      const listed = await repository.listByParent({ draftId });
      expect(listed.map((record) => record.position)).toEqual([1, 2, 3, 6]);
      expect(listed.map((record) => record.kind)).toEqual(['image', 'image', 'image', 'video']);
    } finally {
      await database.dispose();
    }
  });

  it('advances processing and scan state, and replays a transition as a no-op', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db);
      const memberId = await createMember(database.db, { wardId });
      const draftId = await draftFor(database, memberId, wardId);
      const repository = createAttachmentRepository(database.db);
      const created = await repository.create(image(draftId, 1));

      const processing = await repository.advanceProcessing(
        created.attachment.id,
        'processing',
        {},
      );
      expect(processing).toMatchObject({
        applied: true,
        attachment: { processingState: 'processing' },
      });

      const processed = await repository.advanceProcessing(created.attachment.id, 'processed', {
        processedAt: '2026-01-05T09:00:20Z',
        width: 2048,
        height: 1536,
        thumbnailStorageReference: `media/${draftId}/1/thumb.jpg`,
      });
      expect(processed).toMatchObject({
        applied: true,
        attachment: { processingState: 'processed', processedAt: '2026-01-05T09:00:20Z' },
      });

      const replayed = await repository.advanceProcessing(created.attachment.id, 'processed', {
        processedAt: '2026-01-05T09:05:00Z',
      });
      expect(replayed).toMatchObject({
        applied: false,
        attachment: { processedAt: '2026-01-05T09:00:20Z' },
      });

      const scan = await repository.recordScan(created.attachment.id, 'clean');
      expect(scan).toMatchObject({ applied: true, attachment: { scanState: 'clean' } });
      const scanReplay = await repository.recordScan(created.attachment.id, 'clean');
      expect(scanReplay).toMatchObject({ applied: false, attachment: { scanState: 'clean' } });
      expect(await repository.recordScan('att_missing', 'clean')).toBeNull();
    } finally {
      await database.dispose();
    }
  });

  it('records a failed processing step with its code and never rewrites a terminal row', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db);
      const memberId = await createMember(database.db, { wardId });
      const draftId = await draftFor(database, memberId, wardId);
      const repository = createAttachmentRepository(database.db);
      const created = await repository.create(image(draftId, 1));

      await expect(
        repository.advanceProcessing(created.attachment.id, 'failed', {
          processedAt: '2026-01-05T09:00:20Z',
        }),
      ).rejects.toThrow(/failure code/i);

      const failed = await repository.advanceProcessing(created.attachment.id, 'failed', {
        processedAt: '2026-01-05T09:00:20Z',
        failureCode: 'CORRUPT_MEDIA',
      });
      expect(failed).toMatchObject({
        applied: true,
        attachment: { processingState: 'failed', failureCode: 'CORRUPT_MEDIA' },
      });

      // A later processed message for the same row changes nothing.
      const afterTerminal = await repository.advanceProcessing(created.attachment.id, 'processed', {
        processedAt: '2026-01-05T09:01:00Z',
      });
      expect(afterTerminal).toMatchObject({
        applied: false,
        attachment: { processingState: 'failed', failureCode: 'CORRUPT_MEDIA' },
      });
    } finally {
      await database.dispose();
    }
  });

  it('writes only the description the kind carries', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db);
      const memberId = await createMember(database.db, { wardId });
      const draftId = await draftFor(database, memberId, wardId);
      const repository = createAttachmentRepository(database.db);
      const imageCreated = await repository.create(image(draftId, 1));
      const videoCreated = await repository.create(video(draftId));

      const described = await repository.describe(imageCreated.attachment.id, {
        altText: 'A standpipe with a bucket queue.',
      });
      expect(described?.altText).toBe('A standpipe with a bucket queue.');

      const cleared = await repository.describe(imageCreated.attachment.id, { altText: null });
      expect(cleared?.altText).toBeUndefined();

      const captioned = await repository.describe(videoCreated.attachment.id, {
        caption: 'The same queue, filmed from the road.',
      });
      expect(captioned?.caption).toBe('The same queue, filmed from the road.');

      // The database refuses the description that belongs to the other kind (`C-094`).
      await expect(
        repository.describe(imageCreated.attachment.id, { caption: 'Wrong kind.' }),
      ).rejects.toMatchObject({ cause: { code: '23514' } });
    } finally {
      await database.dispose();
    }
  });

  it('deletes a draft’s media and hands back every stored key', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db);
      const memberId = await createMember(database.db, { wardId });
      const draftId = await draftFor(database, memberId, wardId);
      const repository = createAttachmentRepository(database.db);
      const created = await repository.create(video(draftId));

      const removed = await repository.deleteDraftMedia(created.attachment.id, draftId);
      expect(removed).toEqual({
        storageReference: `media/${draftId}/6/media.mp4`,
        thumbnailStorageReference: `media/${draftId}/6/thumb.jpg`,
        posterStorageReference: `media/${draftId}/6/poster.jpg`,
      });
      // A repeat finds nothing to delete, and the row is gone.
      expect(await repository.deleteDraftMedia(created.attachment.id, draftId)).toBeNull();
      expect(await repository.findById(created.attachment.id)).toBeNull();
    } finally {
      await database.dispose();
    }
  });

  it('records a legal-duty deletion and keeps the row readable', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db);
      const memberId = await createMember(database.db, { wardId });
      const submissionId = await createSubmission(database.db, { authorId: memberId, wardId });
      const repository = createAttachmentRepository(database.db);
      const created = await repository.create({
        ...image('unused', 1),
        parent: { submissionId },
        storageReference: `media/${submissionId}/1.jpg`,
        thumbnailStorageReference: `media/${submissionId}/1-thumb.jpg`,
      });

      const deleted = await repository.recordLegalDutyDeletion(
        created.attachment.id,
        '2026-01-06T09:00:00Z',
      );
      expect(deleted).toMatchObject({
        id: created.attachment.id,
        submissionId,
        deletedAt: '2026-01-06T09:00:00Z',
      });

      // A replay of the same decision returns the marked row instead of failing.
      const replay = await repository.recordLegalDutyDeletion(
        created.attachment.id,
        '2026-01-07T09:00:00Z',
      );
      expect(replay?.deletedAt).toBe('2026-01-06T09:00:00Z');

      // The row remains so the record still states what was removed.
      expect(await repository.findById(created.attachment.id)).toMatchObject({
        deletedAt: '2026-01-06T09:00:00Z',
      });
    } finally {
      await database.dispose();
    }
  });

  it('keeps one storage key and one checksum per parent', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db);
      const memberId = await createMember(database.db, { wardId });
      const draftId = await draftFor(database, memberId, wardId);
      const repository = createAttachmentRepository(database.db);

      const first = image(draftId, 1);
      await repository.create(first);

      // The same object cannot be adopted by a second row through a different checksum.
      await expect(
        database.pool.query(
          `insert into attachment
             (id, draft_id, kind, storage_reference, content_type, byte_size, width, height,
              checksum, position, created_at)
           values ('att_SECONDUSE', $1, 'image', $2, 'image/jpeg', 1000, 100, 100, $3, 2, $4)`,
          [draftId, first.storageReference, checksum(), T0],
        ),
      ).rejects.toMatchObject({ code: '23505' });

      // A row outside the accepted kinds or formats is refused before it reaches processing.
      await expect(
        database.pool.query(
          `insert into attachment
             (id, draft_id, kind, storage_reference, content_type, byte_size, width, height,
              checksum, position, created_at)
           values ('att_BADFORMAT', $1, 'image', 'media/bad.gif', 'video/mp4', 1000, 100, 100, $2, 2, $3)`,
          [draftId, checksum(), T0],
        ),
      ).rejects.toMatchObject({ code: '23514' });
    } finally {
      await database.dispose();
    }
  });

  it('reads the queue oldest first, up to the limit, and keeps in-flight items apart', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db);
      const memberId = await createMember(database.db, { wardId });
      const submissionId = await createSubmission(database.db, { authorId: memberId, wardId });
      const repository = createAttachmentRepository(database.db);

      await draftNamed(database, memberId, 'sdr_QUEUEOLD01');
      await draftNamed(database, memberId, 'sdr_QUEUENEW01');
      await draftNamed(database, memberId, 'sdr_QUEUEMID01');
      await draftNamed(database, memberId, 'sdr_QUEUEDONE1');
      await draftNamed(database, memberId, 'sdr_QUEUECLAIM1');

      const newer = await repository.create(
        image('sdr_QUEUENEW01', 1, { createdAt: '2026-01-05T09:00:02Z' }),
      );
      const oldest = await repository.create(
        image('sdr_QUEUEOLD01', 1, { createdAt: '2026-01-05T09:00:01Z' }),
      );
      const middle = await repository.create(
        image('sdr_QUEUEMID01', 1, { createdAt: '2026-01-05T09:00:03Z' }),
      );
      const done = await repository.create(
        image('sdr_QUEUEDONE1', 1, { createdAt: '2026-01-05T09:00:00Z' }),
      );
      const claimed = await repository.create(
        image('sdr_QUEUECLAIM1', 1, { createdAt: '2026-01-05T09:00:04Z' }),
      );
      const published = await repository.create({
        ...image('unused', 1),
        parent: { submissionId },
        storageReference: `media/${submissionId}/1/original.jpg`,
        createdAt: '2026-01-05T09:00:05Z',
      });

      await repository.advanceProcessing(done.attachment.id, 'processed', {
        processedAt: '2026-01-05T09:00:10Z',
      });
      await repository.advanceProcessing(claimed.attachment.id, 'processing', {});

      const queued = await repository.listAwaitingProcessing({ limit: 10 });
      expect(queued.map((item) => item.attachmentId)).toEqual([
        oldest.attachment.id,
        newer.attachment.id,
        middle.attachment.id,
        published.attachment.id,
      ]);
      expect(queued.every((item) => item.processingState === 'queued')).toBe(true);

      // Both parents the job can be handed are represented, and a queue row carries no description.
      expect(queued[0]).toEqual({
        attachmentId: oldest.attachment.id,
        parent: { draftId: 'sdr_QUEUEOLD01' },
        kind: 'image',
        contentType: 'image/jpeg',
        storageReference: 'media/sdr_QUEUEOLD01/1/original.jpg',
        processingState: 'queued',
        createdAt: '2026-01-05T09:00:01Z',
      });
      expect(queued.at(3)?.parent).toEqual({ submissionId });

      // The page stops at the requested size without reordering.
      expect(
        (await repository.listAwaitingProcessing({ limit: 2 })).map((item) => item.attachmentId),
      ).toEqual([oldest.attachment.id, newer.attachment.id]);

      // In-flight reads are separate: a terminal row belongs to neither read.
      const inFlight = await repository.listInFlightProcessing({ limit: 10 });
      expect(inFlight.map((item) => item.attachmentId)).toEqual([claimed.attachment.id]);
      expect(inFlight[0]?.processingState).toBe('processing');
      expect(inFlight.some((item) => item.attachmentId === done.attachment.id)).toBe(false);

      // A page size that could hide a bug is refused rather than answered with nothing.
      await expect(repository.listAwaitingProcessing({ limit: 0 })).rejects.toThrow(/page size/i);
    } finally {
      await database.dispose();
    }
  });

  it('requeues a transiently failed item and clears the variants it wrote', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db);
      const memberId = await createMember(database.db, { wardId });
      const draftId = await draftFor(database, memberId, wardId);
      const repository = createAttachmentRepository(database.db);
      const created = await repository.create(video(draftId));

      // The attempt claimed the item and wrote partial variants before it failed.
      await repository.advanceProcessing(created.attachment.id, 'processing', {
        thumbnailStorageReference: `media/${draftId}/6/partial-thumb.jpg`,
        posterStorageReference: `media/${draftId}/6/partial-poster.jpg`,
      });
      expect(await repository.listInFlightProcessing({ limit: 10 })).toHaveLength(1);

      const requeued = await repository.requeueProcessing(
        created.attachment.id,
        '2026-01-05T09:00:30Z',
      );
      expect(requeued).toEqual({
        attachmentId: created.attachment.id,
        processingState: 'queued',
        applied: true,
      });

      const after = await repository.findById(created.attachment.id);
      expect(after).toMatchObject({
        processingState: 'queued',
        scanState: 'pending',
        storageReference: `media/${draftId}/6/media.mp4`,
      });
      expect(after?.thumbnailStorageReference).toBeUndefined();
      expect(after?.posterStorageReference).toBeUndefined();
      expect(after?.processedAt).toBeUndefined();
      expect(await repository.listAwaitingProcessing({ limit: 10 })).toHaveLength(1);
      expect(await repository.listInFlightProcessing({ limit: 10 })).toEqual([]);

      // The same requeue replayed after the transition changes nothing.
      const replay = await repository.requeueProcessing(
        created.attachment.id,
        '2026-01-05T09:01:00Z',
      );
      expect(replay).toEqual({
        attachmentId: created.attachment.id,
        processingState: 'queued',
        applied: false,
      });
    } finally {
      await database.dispose();
    }
  });

  it('never resurrects a terminal row', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db);
      const memberId = await createMember(database.db, { wardId });
      const draftId = await draftFor(database, memberId, wardId);
      const repository = createAttachmentRepository(database.db);

      const processed = await repository.create(image(draftId, 1));
      await repository.advanceProcessing(processed.attachment.id, 'processed', {
        processedAt: '2026-01-05T09:00:20Z',
        thumbnailStorageReference: `media/${draftId}/1/thumb.jpg`,
      });
      const afterTerminal = await repository.requeueProcessing(
        processed.attachment.id,
        '2026-01-05T09:00:40Z',
      );
      expect(afterTerminal).toEqual({
        attachmentId: processed.attachment.id,
        processingState: 'processed',
        applied: false,
      });
      expect(await repository.findById(processed.attachment.id)).toMatchObject({
        processingState: 'processed',
        processedAt: '2026-01-05T09:00:20Z',
        thumbnailStorageReference: `media/${draftId}/1/thumb.jpg`,
      });

      const failed = await repository.create(image(draftId, 2));
      await repository.advanceProcessing(failed.attachment.id, 'failed', {
        processedAt: '2026-01-05T09:00:20Z',
        failureCode: 'TRANSCODE_FAILED',
      });
      const afterFailure = await repository.requeueProcessing(
        failed.attachment.id,
        '2026-01-05T09:00:40Z',
      );
      expect(afterFailure).toEqual({
        attachmentId: failed.attachment.id,
        processingState: 'failed',
        applied: false,
      });
      expect(await repository.findById(failed.attachment.id)).toMatchObject({
        processingState: 'failed',
        failureCode: 'TRANSCODE_FAILED',
      });

      expect(await repository.requeueProcessing('att_UNKNOWN01', T0)).toBeNull();
    } finally {
      await database.dispose();
    }
  });

  it('reads the queue through the processing index rather than a scan', async () => {
    const database = await createTestDatabase();
    try {
      const wardId = await createWard(database.db);
      const memberId = await createMember(database.db, { wardId });
      const repository = createAttachmentRepository(database.db);
      await populateQueue(database, memberId);

      const queued = await repository.listAwaitingProcessing({ limit: 5 });
      expect(queued.map((item) => item.attachmentId)).toEqual([
        'att_0001',
        'att_0002',
        'att_0003',
        'att_0004',
        'att_0005',
      ]);

      const queuedStatement = await captureStatement(database, () =>
        repository.listAwaitingProcessing({ limit: 5 }),
      );
      const queuedPlan = await explainPlan(database, queuedStatement);
      expect(queuedPlan.some((node) => node['Node Type'] === 'Seq Scan')).toBe(false);
      expect(queuedPlan.some((node) => node['Index Name'] === 'attachment_processing_idx')).toBe(
        true,
      );

      const inFlightStatement = await captureStatement(database, () =>
        repository.listInFlightProcessing({ limit: 10 }),
      );
      const inFlightPlan = await explainPlan(database, inFlightStatement);
      expect(inFlightPlan.some((node) => node['Node Type'] === 'Seq Scan')).toBe(false);
      expect(inFlightPlan.some((node) => node['Index Name'] === 'attachment_processing_idx')).toBe(
        true,
      );
    } finally {
      await database.dispose();
    }
  });
});
