CREATE TABLE "waitlist" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" varchar(320) NOT NULL,
	"name" varchar(255),
	"source" varchar(128),
	"unsubscribe_token" varchar(64) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "waitlist_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE INDEX "idx_waitlist_created_at" ON "waitlist" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "idx_waitlist_source" ON "waitlist" USING btree ("source");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_waitlist_unsub_token" ON "waitlist" USING btree ("unsubscribe_token");