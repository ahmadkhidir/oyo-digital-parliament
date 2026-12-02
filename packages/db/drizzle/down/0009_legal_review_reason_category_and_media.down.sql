-- Reverse of 0009_legal_review_reason_category_and_media.sql
-- (packages/db/AGENTS.md: every migration ships a tested down path).
--
-- The rollback removes the decision's reason category, the report's media identifiers and the
-- legal-duty deletion marker. Every legal review row stays: the case, its reason, its outcome and its
-- public note are the record, and none of them is dropped here.

ALTER TABLE "legal_review" DROP CONSTRAINT IF EXISTS "legal_review_media_deleted_after_request";
ALTER TABLE "legal_review" DROP CONSTRAINT IF EXISTS "legal_review_media_deleted_target";
ALTER TABLE "legal_review" DROP CONSTRAINT IF EXISTS "legal_review_reported_media_format";
ALTER TABLE "legal_review" DROP CONSTRAINT IF EXISTS "legal_review_reported_media_submission";
ALTER TABLE "legal_review" DROP CONSTRAINT IF EXISTS "legal_review_reported_media_limit";
ALTER TABLE "legal_review" DROP CONSTRAINT IF EXISTS "legal_review_reason_category_open";
ALTER TABLE "legal_review" DROP COLUMN IF EXISTS "media_deleted_at";
ALTER TABLE "legal_review" DROP COLUMN IF EXISTS "reported_attachment_ids";
ALTER TABLE "legal_review" DROP COLUMN IF EXISTS "reason_category";
DROP TYPE IF EXISTS "legal_reason_category";
