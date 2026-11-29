CREATE TYPE "public"."feature_flag_name" AS ENUM('ward_candidate_suggestions', 'similar_submission_suggestions', 'moderation_routing', 'assisted_intake', 'budget_line_extraction', 'report_card_workbench', 'session_reservations');--> statement-breakpoint
CREATE TABLE "feature_flag" (
	"id" text PRIMARY KEY NOT NULL,
	"name" "feature_flag_name" NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"capability" "model_capability",
	"model_version" varchar(120),
	"model_evaluation_id" text,
	"last_changed_by_id" text,
	"last_changed_at" timestamp(0) with time zone,
	CONSTRAINT "feature_flag_id_format" CHECK ("feature_flag"."id" ~ '^[a-z]{3}_[0-9A-Z]{4,26}$'),
	CONSTRAINT "feature_flag_model_authorisation" CHECK ((
        "feature_flag"."capability" is null
        and "feature_flag"."model_version" is null
        and "feature_flag"."model_evaluation_id" is null
      ) or (
        "feature_flag"."capability" is not null
        and (
          ("feature_flag"."enabled" = false and "feature_flag"."model_version" is null and "feature_flag"."model_evaluation_id" is null)
          or ("feature_flag"."enabled" = true and "feature_flag"."model_version" is not null and "feature_flag"."model_evaluation_id" is not null)
        )
      )),
	CONSTRAINT "feature_flag_last_change_pair" CHECK (("feature_flag"."last_changed_by_id" is null) = ("feature_flag"."last_changed_at" is null))
);
--> statement-breakpoint
ALTER TABLE "feature_flag" ADD CONSTRAINT "feature_flag_model_evaluation_id_model_evaluation_id_fk" FOREIGN KEY ("model_evaluation_id") REFERENCES "public"."model_evaluation"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feature_flag" ADD CONSTRAINT "feature_flag_last_changed_by_id_staff_user_id_fk" FOREIGN KEY ("last_changed_by_id") REFERENCES "public"."staff_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "feature_flag_name_idx" ON "feature_flag" USING btree ("name");--> statement-breakpoint
COMMENT ON TABLE "feature_flag" IS 'The live state of one release flag (schema.md FeatureFlag, C-069). The row, not a cache, is the authority on a flag''s state; every change is an AuditEvent with the verb flag.changed.';--> statement-breakpoint
COMMENT ON COLUMN "feature_flag"."id" IS 'Not personal data. The C-001 record identifier of the flag row.';--> statement-breakpoint
COMMENT ON COLUMN "feature_flag"."name" IS 'Not personal data. The flag''s stable name from release.md; one row per flag, and a name is never reused.';--> statement-breakpoint
COMMENT ON COLUMN "feature_flag"."enabled" IS 'Not personal data. Whether the flag is on. A row is created disabled, so no flag is live until a staff change turns it on.';--> statement-breakpoint
COMMENT ON COLUMN "feature_flag"."capability" IS 'Not personal data. The model capability the flag gates; absent on a flag that gates no model.';--> statement-breakpoint
COMMENT ON COLUMN "feature_flag"."model_version" IS 'Not personal data. The pinned model version an enabled model flag serves; present only while that flag is on.';--> statement-breakpoint
COMMENT ON COLUMN "feature_flag"."model_evaluation_id" IS 'Not personal data. The ModelEvaluation that cleared the judged bar for the pinned version and authorised the current enabling; present only while a model flag is on.';--> statement-breakpoint
COMMENT ON COLUMN "feature_flag"."last_changed_by_id" IS 'Not personal data. The StaffUser who last changed the flag; absent while the flag is still in its launch state.';--> statement-breakpoint
COMMENT ON COLUMN "feature_flag"."last_changed_at" IS 'Not personal data. When the flag last changed state (UTC); absent while the flag is still in its launch state.';
