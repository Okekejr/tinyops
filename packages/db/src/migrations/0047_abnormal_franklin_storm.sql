ALTER TABLE "organizations" ADD COLUMN IF NOT EXISTS "pr_health_last_recovery_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "rules" ADD COLUMN IF NOT EXISTS "scheduler_last_verified_at" timestamp with time zone;
