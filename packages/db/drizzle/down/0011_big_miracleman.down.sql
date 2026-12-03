-- Reverse of 0011_big_miracleman.sql: remove `evidence_attachments` from the flag enum.
-- (packages/db/AGENTS.md: every migration ships a tested down path.)
--
-- PostgreSQL cannot drop one enum value in place, so the reviewed reverse removes the flag's
-- configuration row, rebuilds the type without the value, and moves the column onto the rebuilt type.
-- Flag state is configuration, not record: no resident's words, decision, commitment or audit row
-- lives here, and the change an operator made to this switch is still in `audit_event`.

DELETE FROM "feature_flag" WHERE "name" = 'evidence_attachments';

ALTER TYPE "public"."feature_flag_name" RENAME TO "feature_flag_name_old";

CREATE TYPE "public"."feature_flag_name" AS ENUM('ward_candidate_suggestions', 'similar_submission_suggestions', 'moderation_routing', 'assisted_intake', 'budget_line_extraction', 'report_card_workbench', 'session_reservations');

ALTER TABLE "feature_flag"
  ALTER COLUMN "name" TYPE "public"."feature_flag_name"
  USING "name"::text::"public"."feature_flag_name";

DROP TYPE "public"."feature_flag_name_old";
