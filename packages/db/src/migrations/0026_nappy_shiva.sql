ALTER TABLE "organizations" ADD COLUMN "policy_alert_config" jsonb;--> statement-breakpoint
ALTER TABLE "policy_webhook_deliveries" ADD COLUMN "eval_status" varchar(30);--> statement-breakpoint
ALTER TABLE "policy_webhook_deliveries" ADD COLUMN "eval_attempts" integer;--> statement-breakpoint
ALTER TABLE "policy_webhook_deliveries" ADD COLUMN "eval_max_attempts" integer;--> statement-breakpoint
ALTER TABLE "policy_webhook_deliveries" ADD COLUMN "eval_last_error" text;--> statement-breakpoint
ALTER TABLE "policy_webhook_deliveries" ADD COLUMN "eval_completed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "policy_webhook_deliveries" ADD COLUMN "eval_next_retry_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "policy_webhook_deliveries" ADD COLUMN "eval_retry_history" jsonb;--> statement-breakpoint
ALTER TABLE "policy_webhook_deliveries" ADD COLUMN "commit_status_posted" varchar(20);--> statement-breakpoint
CREATE INDEX "idx_policy_webhook_deliveries_eval_status" ON "policy_webhook_deliveries" USING btree ("org_id","eval_status");