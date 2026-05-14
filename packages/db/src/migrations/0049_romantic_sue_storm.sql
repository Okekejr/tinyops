CREATE TABLE "upgrade_analytics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"user_id" uuid,
	"event_type" varchar(50) NOT NULL,
	"resource" varchar(30),
	"location" varchar(100),
	"plan" varchar(20),
	"metadata" jsonb DEFAULT '{}'::jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "trial_ends_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "upgrade_analytics" ADD CONSTRAINT "upgrade_analytics_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "upgrade_analytics" ADD CONSTRAINT "upgrade_analytics_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_upgrade_analytics_org_created" ON "upgrade_analytics" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_upgrade_analytics_type_created" ON "upgrade_analytics" USING btree ("event_type","created_at");