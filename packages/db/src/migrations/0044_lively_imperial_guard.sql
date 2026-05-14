ALTER TABLE "policy_webhook_deliveries" ADD COLUMN "response_retry_after" integer;--> statement-breakpoint
ALTER TABLE "policy_webhook_deliveries" ADD COLUMN "response_rate_limit_remaining" integer;