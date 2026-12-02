CREATE TYPE "public"."attachment_content_type" AS ENUM('image/jpeg', 'image/png', 'image/webp', 'video/mp4');--> statement-breakpoint
CREATE TYPE "public"."attachment_failure_code" AS ENUM('TRANSCODE_FAILED', 'SCAN_UNAVAILABLE', 'STORAGE_UNAVAILABLE', 'CORRUPT_MEDIA');--> statement-breakpoint
CREATE TYPE "public"."attachment_kind" AS ENUM('image', 'video');--> statement-breakpoint
CREATE TYPE "public"."attachment_processing_state" AS ENUM('queued', 'processing', 'processed', 'failed');--> statement-breakpoint
CREATE TYPE "public"."attachment_scan_state" AS ENUM('pending', 'clean', 'held');--> statement-breakpoint
CREATE TABLE "attachment" (
	"id" text PRIMARY KEY NOT NULL,
	"submission_id" text,
	"draft_id" text,
	"kind" "attachment_kind" NOT NULL,
	"storage_reference" text NOT NULL,
	"thumbnail_storage_reference" text,
	"poster_storage_reference" text,
	"content_type" "attachment_content_type" NOT NULL,
	"byte_size" integer NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"duration_seconds" integer,
	"checksum" text NOT NULL,
	"processing_state" "attachment_processing_state" DEFAULT 'queued' NOT NULL,
	"scan_state" "attachment_scan_state" DEFAULT 'pending' NOT NULL,
	"failure_code" "attachment_failure_code",
	"alt_text" varchar(300),
	"caption" varchar(300),
	"position" integer NOT NULL,
	"created_at" timestamp(0) with time zone NOT NULL,
	"processed_at" timestamp(0) with time zone,
	"deleted_at" timestamp(0) with time zone,
	CONSTRAINT "attachment_id_format" CHECK ("attachment"."id" ~ '^[a-z]{3}_[0-9A-Z]{4,26}$'),
	CONSTRAINT "attachment_single_parent" CHECK (num_nonnulls("attachment"."submission_id", "attachment"."draft_id") = 1),
	CONSTRAINT "attachment_content_type_kind" CHECK ((
        "attachment"."kind" = 'image'
        and "attachment"."content_type" in ('image/jpeg', 'image/png', 'image/webp')
      ) or (
        "attachment"."kind" = 'video' and "attachment"."content_type" = 'video/mp4'
      )),
	CONSTRAINT "attachment_position_kind" CHECK ((
        "attachment"."kind" = 'image' and "attachment"."position" between 1 and 5
      ) or (
        "attachment"."kind" = 'video' and "attachment"."position" = 6
      )),
	CONSTRAINT "attachment_duration_kind" CHECK ((
        "attachment"."kind" = 'image' and "attachment"."duration_seconds" is null
      ) or (
        "attachment"."kind" = 'video' and "attachment"."duration_seconds" between 1 and 30
      )),
	CONSTRAINT "attachment_description_kind" CHECK ((
        "attachment"."kind" = 'image' and "attachment"."caption" is null
      ) or (
        "attachment"."kind" = 'video' and "attachment"."alt_text" is null
      )),
	CONSTRAINT "attachment_byte_size_positive" CHECK ("attachment"."byte_size" > 0),
	CONSTRAINT "attachment_width_positive" CHECK ("attachment"."width" > 0),
	CONSTRAINT "attachment_height_positive" CHECK ("attachment"."height" > 0),
	CONSTRAINT "attachment_variant_keys_distinct" CHECK ((
        "attachment"."thumbnail_storage_reference" is null
        or (
          "attachment"."thumbnail_storage_reference" <> "attachment"."storage_reference"
          and "attachment"."thumbnail_storage_reference" is distinct from "attachment"."poster_storage_reference"
        )
      ) and (
        "attachment"."poster_storage_reference" is null
        or "attachment"."poster_storage_reference" <> "attachment"."storage_reference"
      )),
	CONSTRAINT "attachment_poster_video_only" CHECK ("attachment"."kind" = 'video' or "attachment"."poster_storage_reference" is null),
	CONSTRAINT "attachment_failure_code_present" CHECK (("attachment"."processing_state" = 'failed') = ("attachment"."failure_code" is not null)),
	CONSTRAINT "attachment_processed_at_terminal" CHECK (("attachment"."processing_state" in ('processed', 'failed')) = ("attachment"."processed_at" is not null)),
	CONSTRAINT "attachment_deleted_after_creation" CHECK ("attachment"."deleted_at" is null or "attachment"."deleted_at" >= "attachment"."created_at")
);
--> statement-breakpoint
ALTER TABLE "attachment" ADD CONSTRAINT "attachment_submission_id_submission_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."submission"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attachment" ADD CONSTRAINT "attachment_draft_id_submission_draft_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."submission_draft"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "attachment_submission_position_key" ON "attachment" USING btree ("submission_id","position") WHERE "attachment"."submission_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "attachment_draft_position_key" ON "attachment" USING btree ("draft_id","position") WHERE "attachment"."draft_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "attachment_draft_checksum_key" ON "attachment" USING btree ("draft_id","checksum") WHERE "attachment"."draft_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "attachment_submission_checksum_key" ON "attachment" USING btree ("submission_id","checksum") WHERE "attachment"."submission_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "attachment_storage_reference_key" ON "attachment" USING btree ("storage_reference");--> statement-breakpoint
CREATE INDEX "attachment_submission_idx" ON "attachment" USING btree ("submission_id");--> statement-breakpoint
CREATE INDEX "attachment_draft_idx" ON "attachment" USING btree ("draft_id");--> statement-breakpoint
CREATE INDEX "attachment_processing_idx" ON "attachment" USING btree ("processing_state","created_at") WHERE "attachment"."processing_state" in ('queued', 'processing');
--> statement-breakpoint
-- A parent never moves (`C-094`, `C-014`): the one transition the record permits is publication
-- adopting a draft's attachments into the submission that draft becomes. Every other change of parent
-- is refused by the database, so no later write can reassign an attachment between submissions.
CREATE FUNCTION "attachment_parent_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."submission_id" IS DISTINCT FROM OLD."submission_id"
     OR NEW."draft_id" IS DISTINCT FROM OLD."draft_id" THEN
    IF NOT (
      OLD."submission_id" IS NULL
      AND OLD."draft_id" IS NOT NULL
      AND NEW."submission_id" IS NOT NULL
      AND NEW."draft_id" IS NULL
    ) THEN
      RAISE EXCEPTION 'an attachment keeps its parent; only publication may adopt it into a submission'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "attachment_parent_immutable" BEFORE UPDATE ON "attachment" FOR EACH ROW EXECUTE FUNCTION "attachment_parent_immutable"();
--> statement-breakpoint
COMMENT ON TABLE "attachment" IS 'One image or one short video carried by a submission, or held with its draft before publication (schema.md Attachment, FEAT-015, C-094). Its visibility is the parent submission''s visibility; it carries no moderation status of its own.';
--> statement-breakpoint
COMMENT ON COLUMN "attachment"."id" IS 'Not personal data. The C-001 record identifier of the attachment; opaque, and never a storage address.';
--> statement-breakpoint
COMMENT ON COLUMN "attachment"."submission_id" IS 'Not personal data. The submission that carries the attachment once it is published (schema.md Attachment).';
--> statement-breakpoint
COMMENT ON COLUMN "attachment"."draft_id" IS 'Not personal data. The draft that holds the attachment before publication (schema.md Attachment).';
--> statement-breakpoint
COMMENT ON COLUMN "attachment"."storage_reference" IS 'Not personal data, and never published. The opaque object key of the stored media; it never appears in a URL, a header, a cache key, a log line, an analytics event or a model payload (C-094).';
--> statement-breakpoint
COMMENT ON COLUMN "attachment"."thumbnail_storage_reference" IS 'Not personal data, and never published. The object key of the reduced image or the reduced poster frame (C-094).';
--> statement-breakpoint
COMMENT ON COLUMN "attachment"."poster_storage_reference" IS 'Not personal data, and never published. The object key of a video''s poster frame (C-094).';
--> statement-breakpoint
COMMENT ON COLUMN "attachment"."byte_size" IS 'Not personal data. Size of the stored media in bytes.';
--> statement-breakpoint
COMMENT ON COLUMN "attachment"."width" IS 'Not personal data. Width of the stored media in pixels.';
--> statement-breakpoint
COMMENT ON COLUMN "attachment"."height" IS 'Not personal data. Height of the stored media in pixels.';
--> statement-breakpoint
COMMENT ON COLUMN "attachment"."duration_seconds" IS 'Not personal data. Length of a video in whole seconds; absent for an image.';
--> statement-breakpoint
COMMENT ON COLUMN "attachment"."checksum" IS 'Not personal data. Checksum of the stored media, so a retried upload or a replayed queued upload is recognised as the same attachment rather than stored twice (C-094).';
--> statement-breakpoint
COMMENT ON COLUMN "attachment"."processing_state" IS 'Not personal data. The processing lifecycle C-094 defines: queued, processing, processed or failed. An attachment is publishable only when processed.';
--> statement-breakpoint
COMMENT ON COLUMN "attachment"."scan_state" IS 'Not personal data. Result of the machine safety scan that gates publication: pending, clean or held (schema.md Attachment, C-094).';
--> statement-breakpoint
COMMENT ON COLUMN "attachment"."failure_code" IS 'Not personal data. Why processing failed; present only on a failed row (C-094).';
--> statement-breakpoint
COMMENT ON COLUMN "attachment"."alt_text" IS 'The author''s description of an image. Private while the row belongs to a draft and published with the submission afterwards; required before publication (FEAT-015).';
--> statement-breakpoint
COMMENT ON COLUMN "attachment"."caption" IS 'The author''s description of a video. Private while the row belongs to a draft and published with the submission afterwards; required before publication (FEAT-015).';
--> statement-breakpoint
COMMENT ON COLUMN "attachment"."position" IS 'Not personal data. Order within the parent: 1-5 for images and 6 for the video, assigned by the server (C-094).';
--> statement-breakpoint
COMMENT ON COLUMN "attachment"."processed_at" IS 'Not personal data. When processing reached its terminal state, processed or failed.';
--> statement-breakpoint
COMMENT ON COLUMN "attachment"."deleted_at" IS 'Not personal data. When the stored media and every derived variant were deleted because the law required it (C-054). The row, the submission and the ledger marker remain; the media route answers NOT_FOUND afterwards.';
