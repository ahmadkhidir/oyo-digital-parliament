-- Reverse of 0006_feature_flag.sql
-- (packages/db/AGENTS.md: every migration ships a tested down path).
--
-- The rollback drops the flag table and the enum it reads. Flag state is configuration, not record:
-- no resident's words, decision, commitment or audit row lives here, and the audit trail that records
-- every change stays in `audit_event`. A shared environment only ever moves forward through the
-- reviewed migration after this down path has been exercised on a disposable database.

DROP TABLE IF EXISTS "feature_flag" CASCADE;

DROP TYPE IF EXISTS "feature_flag_name" CASCADE;
