ALTER TABLE "organizations" ADD COLUMN "pr_health_degraded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "pr_health_degraded_reason" text;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "pr_health_degraded_target_repo" varchar(255);--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "pr_health_recovery_attempts" integer DEFAULT 0 NOT NULL;