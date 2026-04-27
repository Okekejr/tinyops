CREATE TABLE "webhook_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rule_id" uuid NOT NULL,
	"status" varchar(20) NOT NULL,
	"status_code" integer NOT NULL,
	"request_headers" jsonb,
	"request_body" jsonb,
	"request_body_size" integer,
	"source_ip" varchar(45),
	"request_id" varchar(255),
	"reject_reason" varchar(255),
	"execution_id" uuid,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP INDEX "idx_rules_trigger_type";--> statement-breakpoint
ALTER TABLE "rules" ADD COLUMN "hmac_secret" varchar(255);--> statement-breakpoint
ALTER TABLE "rules" ADD COLUMN "previous_webhook_secret" varchar(64);--> statement-breakpoint
ALTER TABLE "rules" ADD COLUMN "previous_secret_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_rule_id_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."rules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_webhook_deliveries_rule_id" ON "webhook_deliveries" USING btree ("rule_id");--> statement-breakpoint
CREATE INDEX "idx_webhook_deliveries_rule_received" ON "webhook_deliveries" USING btree ("rule_id","received_at");--> statement-breakpoint
CREATE INDEX "idx_rules_trigger_type" ON "rules" USING btree ("trigger_type") WHERE "rules"."mode" != 'disabled';