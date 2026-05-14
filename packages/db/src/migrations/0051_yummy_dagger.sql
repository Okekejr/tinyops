CREATE TABLE IF NOT EXISTS "lifecycle_emails" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"sequence_day" integer NOT NULL,
	"status" varchar(20) DEFAULT 'pending' NOT NULL,
	"variant" varchar(50),
	"skip_reason" varchar(100),
	"sent_at" timestamp with time zone,
	"opened_at" timestamp with time zone,
	"clicked_at" timestamp with time zone,
	"scheduled_for" timestamp with time zone NOT NULL,
	"job_id" varchar(100),
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "lifecycle_emails" ADD CONSTRAINT "lifecycle_emails_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "lifecycle_emails" ADD CONSTRAINT "lifecycle_emails_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "idx_lifecycle_emails_org_user_day" ON "lifecycle_emails" USING btree ("org_id","user_id","sequence_day");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_lifecycle_emails_status" ON "lifecycle_emails" USING btree ("status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_lifecycle_emails_job_id" ON "lifecycle_emails" USING btree ("job_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_lifecycle_emails_pending_no_job" ON "lifecycle_emails" USING btree ("org_id","status");
