CREATE TABLE "notify_interest" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"feature" varchar(64) NOT NULL,
	"email" varchar(320) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notify_interest_user_feature_unique" UNIQUE("user_id","feature")
);
--> statement-breakpoint
ALTER TABLE "notify_interest" ADD CONSTRAINT "notify_interest_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_notify_interest_feature" ON "notify_interest" USING btree ("feature");