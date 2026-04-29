ALTER TABLE "policies" ADD COLUMN "circuit_breaker_trip_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "policy_evaluations" ADD COLUMN "status" varchar(20) DEFAULT 'evaluated' NOT NULL;--> statement-breakpoint
ALTER TABLE "policy_evaluations" ADD COLUMN "error_message" text;--> statement-breakpoint
CREATE INDEX "idx_policy_evals_status" ON "policy_evaluations" USING btree ("policy_id","status");