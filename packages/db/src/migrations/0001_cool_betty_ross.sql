CREATE TABLE "findings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"repo" varchar(255) NOT NULL,
	"pr_number" integer NOT NULL,
	"pr_title" varchar(500),
	"author" varchar(100),
	"rule" varchar(64) NOT NULL,
	"severity" varchar(20) NOT NULL,
	"detail" text,
	"value" integer,
	"url" varchar(1000),
	"status" varchar(20) DEFAULT 'active' NOT NULL,
	"snoozed_until" timestamp with time zone,
	"first_detected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_alerted_at" timestamp with time zone,
	"resolved_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "rules" ADD COLUMN "pack_id" varchar(64);--> statement-breakpoint
ALTER TABLE "findings" ADD CONSTRAINT "findings_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_findings_org_repo" ON "findings" USING btree ("org_id","repo");--> statement-breakpoint
CREATE INDEX "idx_findings_org_status" ON "findings" USING btree ("org_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_findings_unique" ON "findings" USING btree ("org_id","repo","pr_number","rule");