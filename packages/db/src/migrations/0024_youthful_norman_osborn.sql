CREATE TABLE "policy_webhook_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"status" varchar(20) NOT NULL,
	"status_code" integer NOT NULL,
	"event" varchar(50),
	"action" varchar(50),
	"repo" varchar(255),
	"pr_number" integer,
	"request_headers" jsonb,
	"request_body_size" integer,
	"source_ip" varchar(45),
	"delivery_id" varchar(255),
	"reject_reason" varchar(255),
	"signature_valid" varchar(20),
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "policy_webhook_secret" text;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "previous_policy_webhook_secret" text;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "previous_policy_secret_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "policy_secret_configured_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "policy_signature_enforced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "policy_webhook_deliveries" ADD CONSTRAINT "policy_webhook_deliveries_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_policy_webhook_deliveries_org_id" ON "policy_webhook_deliveries" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "idx_policy_webhook_deliveries_org_received" ON "policy_webhook_deliveries" USING btree ("org_id","received_at");