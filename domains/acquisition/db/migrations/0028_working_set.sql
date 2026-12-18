CREATE TYPE "acquisition"."working_set_member_status" AS ENUM('included', 'set_aside');--> statement-breakpoint
ALTER TYPE "acquisition"."sourcing_outcome" ADD VALUE 'found';--> statement-breakpoint
CREATE TABLE "acquisition"."working_set" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"description" text,
	"find_run_id" uuid NOT NULL,
	"predicates" jsonb,
	"actor_type" "core"."actor_type" NOT NULL,
	"actor_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "acquisition"."working_set_member" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"working_set_id" uuid NOT NULL,
	"sourcing_result_id" uuid NOT NULL,
	"status" "acquisition"."working_set_member_status" DEFAULT 'included' NOT NULL,
	"reason" text,
	"completed_run_id" uuid,
	"person_id" uuid,
	"sealed_in_list_id" uuid,
	"actor_type" "core"."actor_type" NOT NULL,
	"actor_id" text,
	"run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "working_set_member_set_aside_has_reason" CHECK ("acquisition"."working_set_member"."status" <> 'set_aside' or ("acquisition"."working_set_member"."reason" is not null and "acquisition"."working_set_member"."reason" ~ '[[:alpha:]]')),
	CONSTRAINT "working_set_member_sealed_is_included" CHECK ("acquisition"."working_set_member"."sealed_in_list_id" is null or "acquisition"."working_set_member"."status" = 'included'),
	CONSTRAINT "working_set_member_person_was_completed" CHECK ("acquisition"."working_set_member"."person_id" is null or "acquisition"."working_set_member"."completed_run_id" is not null)
);
--> statement-breakpoint
ALTER TABLE "acquisition"."sourcing_result" ADD COLUMN "display" jsonb;--> statement-breakpoint
ALTER TABLE "acquisition"."working_set" ADD CONSTRAINT "working_set_find_run_id_run_id_fk" FOREIGN KEY ("find_run_id") REFERENCES "core"."run"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acquisition"."working_set_member" ADD CONSTRAINT "working_set_member_working_set_id_working_set_id_fk" FOREIGN KEY ("working_set_id") REFERENCES "acquisition"."working_set"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acquisition"."working_set_member" ADD CONSTRAINT "working_set_member_sourcing_result_id_sourcing_result_id_fk" FOREIGN KEY ("sourcing_result_id") REFERENCES "acquisition"."sourcing_result"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acquisition"."working_set_member" ADD CONSTRAINT "working_set_member_completed_run_id_run_id_fk" FOREIGN KEY ("completed_run_id") REFERENCES "core"."run"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acquisition"."working_set_member" ADD CONSTRAINT "working_set_member_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "relations"."person"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acquisition"."working_set_member" ADD CONSTRAINT "working_set_member_sealed_in_list_id_list_id_fk" FOREIGN KEY ("sealed_in_list_id") REFERENCES "relations"."list"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acquisition"."working_set_member" ADD CONSTRAINT "working_set_member_run_id_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "core"."run"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "working_set_key_uidx" ON "acquisition"."working_set" USING btree ("key");--> statement-breakpoint
CREATE UNIQUE INDEX "working_set_member_set_result_uidx" ON "acquisition"."working_set_member" USING btree ("working_set_id","sourcing_result_id");--> statement-breakpoint
CREATE INDEX "working_set_member_person_idx" ON "acquisition"."working_set_member" USING btree ("person_id");