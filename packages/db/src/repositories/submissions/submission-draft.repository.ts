/**
 * The private submission draft (`schema.md` SubmissionDraft, `C-012`, `C-013`).
 *
 * A draft is the author's own and nobody else's. The repository returns the row without widening it,
 * and the only removal it offers is the discard `C-013` declares: a discarded draft is not recoverable,
 * and a draft is never part of the public record, so this is the one deletion the submission surface
 * performs (`packages/db/AGENTS.md` "no migration drops or rewrites the public record").
 */
import { eq } from 'drizzle-orm';
import type { SubmissionDraft, SubmissionDraftPort } from '@odp/domain';
import { executorOf, type Executor } from '../../client.ts';
import { submissionDraft } from '../../schema/submission-draft.ts';

/** One repository implements the draft port; nothing else writes this table for the member. */
export type SubmissionDraftRepository = SubmissionDraftPort;

/** Maps a stored row to the domain type. */
function toDraft(row: typeof submissionDraft.$inferSelect): SubmissionDraft {
  return {
    id: row.id,
    // `schema.md`: authorId absent while no member exists (member-less assisted-intake draft).
    ...(row.authorId === null ? {} : { authorId: row.authorId }),
    ...(row.recorderId === null ? {} : { recorderId: row.recorderId }),
    ...(row.wardId === null ? {} : { wardId: row.wardId }),
    wardStatus: row.wardStatus,
    ...(row.type === null ? {} : { type: row.type }),
    ...(row.body === null ? {} : { body: row.body }),
    ...(row.pillar === null ? {} : { pillar: row.pillar }),
    ...(row.locationText === null ? {} : { locationText: row.locationText }),
    ...(row.locationScope === null ? {} : { locationScope: row.locationScope }),
    ...(row.costBand === null ? {} : { costBand: row.costBand }),
    ...(row.responsibleAuthority === null
      ? {}
      : { responsibleAuthority: row.responsibleAuthority }),
    ...(row.containsNamedEntity === null ? {} : { containsNamedEntity: row.containsNamedEntity }),
    status: row.status,
    ...(row.heldReason === null ? {} : { heldReason: row.heldReason }),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    expiresAt: row.expiresAt,
  };
}

/**
 * Builds the draft repository bound to an executor.
 *
 * @param executor - The shared client, or the transaction the calling write already holds, so a draft
 *   save and its audit record commit together.
 */
export function createSubmissionDraftRepository(executor: Executor): SubmissionDraftRepository {
  const db = executorOf(executor);

  return {
    async findById(draftId) {
      const rows = await db
        .select()
        .from(submissionDraft)
        .where(eq(submissionDraft.id, draftId))
        .limit(1);
      const row = rows[0];
      return row === undefined ? null : toDraft(row);
    },

    async create(draft) {
      await db.insert(submissionDraft).values(columnsFor(draft));
    },

    async update(draft) {
      await db
        .update(submissionDraft)
        .set(columnsFor(draft))
        .where(eq(submissionDraft.id, draft.id));
    },

    async discard(draftId) {
      const removed = await db
        .delete(submissionDraft)
        .where(eq(submissionDraft.id, draftId))
        .returning({ id: submissionDraft.id });
      return removed.length === 1;
    },
  };
}

/** The columns a draft write sets, absent values written as `null`. */
function columnsFor(draft: SubmissionDraft) {
  return {
    id: draft.id,
    authorId: draft.authorId ?? null,
    recorderId: draft.recorderId ?? null,
    wardId: draft.wardId ?? null,
    wardStatus: draft.wardStatus,
    type: draft.type ?? null,
    body: draft.body ?? null,
    pillar: draft.pillar ?? null,
    locationText: draft.locationText ?? null,
    locationScope: draft.locationScope ?? null,
    costBand: draft.costBand ?? null,
    responsibleAuthority: draft.responsibleAuthority ?? null,
    containsNamedEntity: draft.containsNamedEntity ?? null,
    status: draft.status,
    heldReason: draft.heldReason ?? null,
    createdAt: draft.createdAt,
    updatedAt: draft.updatedAt,
    expiresAt: draft.expiresAt,
  };
}
