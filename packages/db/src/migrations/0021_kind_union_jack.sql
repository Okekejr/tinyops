DROP INDEX "idx_notifications_user_org_cat";--> statement-breakpoint
UPDATE "notifications" SET "created_at" = NOW() WHERE "created_at" IS NULL;--> statement-breakpoint
ALTER TABLE "notifications" ALTER COLUMN "created_at" SET NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_notifications_user_org_cat_created" ON "notifications" USING btree ("user_id","org_id","category","created_at");--> statement-breakpoint
CREATE INDEX "idx_notifications_org_cat_resource_created" ON "notifications" USING btree ("org_id","category","resource_id","created_at");
