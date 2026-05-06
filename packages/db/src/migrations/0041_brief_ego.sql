ALTER TABLE "freeze_windows" ADD COLUMN "ended_early_by" uuid;--> statement-breakpoint
ALTER TABLE "freeze_windows" ADD COLUMN "ended_early_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "freeze_windows" ADD COLUMN "ended_early_reason" text;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD COLUMN "updated_by" uuid;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD COLUMN "updated_via" varchar(30) DEFAULT 'authenticated' NOT NULL;--> statement-breakpoint
ALTER TABLE "freeze_windows" ADD CONSTRAINT "freeze_windows_ended_early_by_users_id_fk" FOREIGN KEY ("ended_early_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;