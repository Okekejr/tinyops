DROP INDEX "idx_pack_settings_org_pack";--> statement-breakpoint
CREATE UNIQUE INDEX "idx_pack_settings_org_pack" ON "pack_settings" USING btree ("org_id","pack_id");