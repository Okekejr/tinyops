CREATE TABLE "failed_audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"payload" jsonb NOT NULL,
	"error_message" varchar(1000) NOT NULL,
	"error_stack" text,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX "idx_failed_audit_events_org_created" ON "failed_audit_events" USING btree ("org_id","created_at");