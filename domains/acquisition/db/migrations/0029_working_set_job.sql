CREATE TABLE "acquisition"."working_set_job" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"working_set_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"source_index" integer DEFAULT 0 NOT NULL,
	"job_id" text,
	"id_missing" boolean DEFAULT false NOT NULL,
	"answer" jsonb,
	"collected_run_id" uuid,
	"actor_type" "core"."actor_type" NOT NULL,
	"actor_id" text,
	"run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "acquisition"."working_set_spend" (
	"working_set_id" uuid PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "acquisition"."working_set_job" ADD CONSTRAINT "working_set_job_working_set_id_working_set_id_fk" FOREIGN KEY ("working_set_id") REFERENCES "acquisition"."working_set"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acquisition"."working_set_job" ADD CONSTRAINT "working_set_job_member_id_working_set_member_id_fk" FOREIGN KEY ("member_id") REFERENCES "acquisition"."working_set_member"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acquisition"."working_set_job" ADD CONSTRAINT "working_set_job_collected_run_id_run_id_fk" FOREIGN KEY ("collected_run_id") REFERENCES "core"."run"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acquisition"."working_set_job" ADD CONSTRAINT "working_set_job_run_id_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "core"."run"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acquisition"."working_set_spend" ADD CONSTRAINT "working_set_spend_working_set_id_working_set_id_fk" FOREIGN KEY ("working_set_id") REFERENCES "acquisition"."working_set"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acquisition"."working_set_spend" ADD CONSTRAINT "working_set_spend_run_id_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "core"."run"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "working_set_job_member_source_uidx" ON "acquisition"."working_set_job" USING btree ("member_id","source_index");--> statement-breakpoint
CREATE INDEX "working_set_job_set_idx" ON "acquisition"."working_set_job" USING btree ("working_set_id");