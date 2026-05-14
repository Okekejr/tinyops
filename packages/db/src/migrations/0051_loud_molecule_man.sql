CREATE TABLE "scan_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"provider" varchar(20) NOT NULL,
	"metric" varchar(64) NOT NULL,
	"value" jsonb NOT NULL,
	"scanned_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "suggestions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"source" varchar(20) NOT NULL,
	"trigger" varchar(20) NOT NULL,
	"category" varchar(30) NOT NULL,
	"title" varchar(255) NOT NULL,
	"description" text,
	"reason" text NOT NULL,
	"confidence" integer NOT NULL,
	"confidence_reason" varchar(500),
	"data_points" jsonb,
	"evidence" jsonb,
	"suggested_rule" jsonb,
	"status" varchar(20) DEFAULT 'active' NOT NULL,
	"dismissed_at" timestamp with time zone,
	"dismissed_by" uuid,
	"dismiss_reason" varchar(50),
	"snoozed_until" timestamp with time zone,
	"accepted_rule_id" uuid,
	"accepted_by" uuid,
	"accepted_at" timestamp with time zone,
	"deduplication_key" varchar(255) NOT NULL,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "scan_snapshots" ADD CONSTRAINT "scan_snapshots_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suggestions" ADD CONSTRAINT "suggestions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suggestions" ADD CONSTRAINT "suggestions_dismissed_by_users_id_fk" FOREIGN KEY ("dismissed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suggestions" ADD CONSTRAINT "suggestions_accepted_rule_id_rules_id_fk" FOREIGN KEY ("accepted_rule_id") REFERENCES "public"."rules"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suggestions" ADD CONSTRAINT "suggestions_accepted_by_users_id_fk" FOREIGN KEY ("accepted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_snapshots_org_provider_metric" ON "scan_snapshots" USING btree ("org_id","provider","metric");--> statement-breakpoint
CREATE INDEX "idx_suggestions_org_status" ON "suggestions" USING btree ("org_id","status");--> statement-breakpoint
CREATE INDEX "idx_suggestions_org_source" ON "suggestions" USING btree ("org_id","source");--> statement-breakpoint
CREATE INDEX "idx_suggestions_expires" ON "suggestions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "idx_suggestions_snoozed_until" ON "suggestions" USING btree ("snoozed_until");--> statement-breakpoint
CREATE INDEX "idx_suggestions_accepted_rule" ON "suggestions" USING btree ("accepted_rule_id");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_suggestions_dedup" ON "suggestions" USING btree ("org_id","deduplication_key");