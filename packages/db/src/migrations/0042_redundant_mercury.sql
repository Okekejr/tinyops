CREATE TABLE "billing_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"event_type" varchar(64) NOT NULL,
	"description" varchar(512) NOT NULL,
	"stripe_event_id" varchar(128),
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "policies" ADD COLUMN "error_behavior" varchar(20) DEFAULT 'auto_pass' NOT NULL;--> statement-breakpoint
ALTER TABLE "billing_events" ADD CONSTRAINT "billing_events_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "billing_events_org_created_idx" ON "billing_events" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_executions_org_rule_started" ON "executions" USING btree ("org_id","rule_id","started_at");--> statement-breakpoint
CREATE INDEX "idx_findings_org_repo_status" ON "findings" USING btree ("org_id","repo","status");--> statement-breakpoint
CREATE INDEX "idx_rules_org_pack" ON "rules" USING btree ("org_id","pack_id") WHERE pack_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_rules_pack_id" ON "rules" USING btree ("pack_id") WHERE pack_id IS NOT NULL;