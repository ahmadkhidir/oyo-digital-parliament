-- Reverse of 0008_evidence_attachment.sql
-- (packages/db/AGENTS.md: every migration ships a tested down path).
--
-- The rollback removes the attachment table with its indexes, its parent-immutability trigger and the
-- five enums. A draft's media is the only media the record holds at this point; a submission's media
-- only exists after this migration, so nothing published is lost by rolling it back.

DROP TRIGGER IF EXISTS "attachment_parent_immutable" ON "attachment";
DROP FUNCTION IF EXISTS "attachment_parent_immutable"();
DROP TABLE IF EXISTS "attachment";
DROP TYPE IF EXISTS "attachment_scan_state";
DROP TYPE IF EXISTS "attachment_processing_state";
DROP TYPE IF EXISTS "attachment_kind";
DROP TYPE IF EXISTS "attachment_failure_code";
DROP TYPE IF EXISTS "attachment_content_type";
