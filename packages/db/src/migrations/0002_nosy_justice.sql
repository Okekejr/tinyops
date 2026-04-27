ALTER TABLE "executions" ADD COLUMN "mode" varchar(10) DEFAULT 'live' NOT NULL;--> statement-breakpoint
ALTER TABLE "executions" ADD COLUMN "condition_data" jsonb;--> statement-breakpoint
ALTER TABLE "rules" ADD COLUMN "mode" varchar(10) DEFAULT 'live' NOT NULL;--> statement-breakpoint
ALTER TABLE "rules" ADD COLUMN "shadow_success_count" integer DEFAULT 0;--> statement-breakpoint
UPDATE "rules" SET "mode" = CASE WHEN "enabled" THEN 'live' ELSE 'disabled' END;--> statement-breakpoint
CREATE INDEX "idx_rules_org_mode" ON "rules" USING btree ("org_id","mode") WHERE "rules"."mode" != 'disabled';