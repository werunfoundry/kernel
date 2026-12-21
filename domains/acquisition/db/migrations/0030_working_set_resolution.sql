CREATE TABLE "acquisition"."working_set_resolution" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"working_set_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"handle" text,
	"refused" text,
	"actor_type" "core"."actor_type" NOT NULL,
	"actor_id" text,
	"run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "working_set_resolution_handle_xor_refused" CHECK (("acquisition"."working_set_resolution"."handle" is not null and "acquisition"."working_set_resolution"."refused" is null) or ("acquisition"."working_set_resolution"."handle" is null and "acquisition"."working_set_resolution"."refused" is not null))
);
--> statement-breakpoint
ALTER TABLE "acquisition"."working_set_resolution" ADD CONSTRAINT "working_set_resolution_working_set_id_working_set_id_fk" FOREIGN KEY ("working_set_id") REFERENCES "acquisition"."working_set"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acquisition"."working_set_resolution" ADD CONSTRAINT "working_set_resolution_member_id_working_set_member_id_fk" FOREIGN KEY ("member_id") REFERENCES "acquisition"."working_set_member"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acquisition"."working_set_resolution" ADD CONSTRAINT "working_set_resolution_run_id_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "core"."run"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "working_set_resolution_member_uidx" ON "acquisition"."working_set_resolution" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "working_set_resolution_set_idx" ON "acquisition"."working_set_resolution" USING btree ("working_set_id");