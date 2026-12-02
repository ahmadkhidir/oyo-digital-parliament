-- Reverse of 0007_legal_review_review_at.sql
-- (packages/db/AGENTS.md: every migration ships a tested down path).
--
-- The rollback removes the recorded review date. It never deletes a case: the reason, the decision and
-- the public note stay, and the forward migration is the only route a shared environment takes. Once
-- the column is gone the read derives thirty days after requested_at again, which is what the table
-- held before it existed.

ALTER TABLE "legal_review" DROP COLUMN IF EXISTS "review_at";
