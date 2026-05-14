CREATE TABLE "integration_health_transitions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"provider" varchar(50) NOT NULL,
	"from_healthy" boolean NOT NULL,
	"to_healthy" boolean NOT NULL,
	"trigger" varchar(20) DEFAULT 'automatic' NOT NULL,
	"notification_sent" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notification_delivery_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"trigger_type" varchar(50) NOT NULL,
	"category" varchar(50) NOT NULL,
	"title" varchar(255) NOT NULL,
	"resource_type" varchar(50),
	"resource_id" varchar(255),
	"status" varchar(20) DEFAULT 'sent' NOT NULL,
	"error_message" text,
	"recipient_count" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "integration_health_transitions" ADD CONSTRAINT "integration_health_transitions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_delivery_log" ADD CONSTRAINT "notification_delivery_log_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_health_transitions_org_provider" ON "integration_health_transitions" USING btree ("org_id","provider","created_at");--> statement-breakpoint
CREATE INDEX "idx_delivery_log_org_created" ON "notification_delivery_log" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_delivery_log_org_trigger" ON "notification_delivery_log" USING btree ("org_id","trigger_type","created_at");--> statement-breakpoint
CREATE INDEX "idx_delivery_log_org_resource" ON "notification_delivery_log" USING btree ("org_id","resource_type","resource_id");