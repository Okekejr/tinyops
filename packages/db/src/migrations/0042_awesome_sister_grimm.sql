CREATE TABLE "failed_operations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"category" varchar(50) NOT NULL,
	"operation" varchar(100) NOT NULL,
	"severity" varchar(20) DEFAULT 'warning' NOT NULL,
	"title" varchar(255) NOT NULL,
	"detail" text,
	"context" jsonb,
	"retryable" varchar(10) DEFAULT 'yes' NOT NULL,
	"status" varchar(20) DEFAULT 'open' NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" varchar(50),
	"retry_count" integer DEFAULT 0 NOT NULL,
	"last_retry_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "failed_operations" ADD CONSTRAINT "failed_operations_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_failed_ops_org_status" ON "failed_operations" USING btree ("org_id","status");--> statement-breakpoint
CREATE INDEX "idx_failed_ops_org_category" ON "failed_operations" USING btree ("org_id","category");--> statement-breakpoint
CREATE INDEX "idx_failed_ops_created" ON "failed_operations" USING btree ("created_at");
