CREATE TABLE "data_exports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"requested_by" uuid NOT NULL,
	"status" varchar(20) DEFAULT 'pending' NOT NULL,
	"includes" jsonb NOT NULL,
	"progress" integer DEFAULT 0 NOT NULL,
	"current_step" varchar(50),
	"file_key" varchar(500),
	"file_size" bigint,
	"file_name" varchar(255),
	"expires_at" timestamp with time zone,
	"error" varchar(500),
	"created_at" timestamp with time zone DEFAULT now(),
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "ownership_transfers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"from_user_id" uuid NOT NULL,
	"to_user_id" uuid NOT NULL,
	"status" varchar(20) DEFAULT 'completed' NOT NULL,
	"undo_token" varchar(64),
	"undo_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now(),
	"undone_at" timestamp with time zone,
	CONSTRAINT "ownership_transfers_undo_token_unique" UNIQUE("undo_token")
);
--> statement-breakpoint
ALTER TABLE "data_exports" ADD CONSTRAINT "data_exports_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_exports" ADD CONSTRAINT "data_exports_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ownership_transfers" ADD CONSTRAINT "ownership_transfers_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ownership_transfers" ADD CONSTRAINT "ownership_transfers_from_user_id_users_id_fk" FOREIGN KEY ("from_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ownership_transfers" ADD CONSTRAINT "ownership_transfers_to_user_id_users_id_fk" FOREIGN KEY ("to_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_data_exports_org_status" ON "data_exports" USING btree ("org_id","status");--> statement-breakpoint
CREATE INDEX "idx_data_exports_org_created" ON "data_exports" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_data_exports_active_per_org" ON "data_exports" USING btree ("org_id") WHERE status IN ('pending', 'processing');--> statement-breakpoint
CREATE INDEX "idx_ownership_transfers_undo_token" ON "ownership_transfers" USING btree ("undo_token");--> statement-breakpoint
CREATE INDEX "idx_ownership_transfers_org" ON "ownership_transfers" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "idx_deletion_requests_entity_status" ON "deletion_requests" USING btree ("entity_type","status");--> statement-breakpoint
CREATE INDEX "idx_executions_org_mode_started" ON "executions" USING btree ("org_id","mode","started_at");--> statement-breakpoint
CREATE INDEX "idx_findings_org_last_alerted" ON "findings" USING btree ("org_id","last_alerted_at");--> statement-breakpoint
CREATE INDEX "idx_policy_webhook_deliveries_received_at" ON "policy_webhook_deliveries" USING btree ("received_at");--> statement-breakpoint
CREATE INDEX "idx_users_deletion_confirm_token" ON "users" USING btree ("deletion_confirm_token") WHERE deletion_confirm_token IS NOT NULL;