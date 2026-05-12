ALTER TABLE "approvals" ADD COLUMN "notification_status" jsonb;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "rules_restoration_failed_at" timestamp with time zone;