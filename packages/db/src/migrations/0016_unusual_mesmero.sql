ALTER TABLE "organizations" ADD COLUMN "payment_status" varchar(20) DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "payment_failed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "payment_fail_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "downgrade_notified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "rules" ADD COLUMN "disabled_by_downgrade" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "rules" ADD COLUMN "previous_mode" varchar(10);