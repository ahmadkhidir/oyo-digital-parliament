-- Reverse of 0010_skinny_toad.sql: restore NOT NULL on submission_draft.author_id.
-- Reviewed reverse SQL. A member-less draft must first be linked or removed; this down path
-- refuses to silently invent a member, so any null author_id rows block it.
ALTER TABLE "submission_draft" ALTER COLUMN "author_id" SET NOT NULL;
