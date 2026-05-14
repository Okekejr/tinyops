CREATE UNIQUE INDEX "idx_policy_overrides_pending_unique" ON "policy_overrides" USING btree ("evaluation_id","org_id") WHERE "policy_overrides"."status" = 'pending';
