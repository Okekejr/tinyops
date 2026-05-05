ALTER TABLE "rules" ADD COLUMN "scheduler_status" varchar(30) DEFAULT 'registered' NOT NULL;--> statement-breakpoint
ALTER TABLE "rules" ADD COLUMN "last_scheduled_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "idx_rules_org_scheduler_status" ON "rules" USING btree ("org_id","scheduler_status") WHERE "rules"."scheduler_status" = 'registration_failed';