CREATE TABLE IF NOT EXISTS "billing_events" (
  "id" serial PRIMARY KEY NOT NULL,
  "org_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "event_type" varchar(64) NOT NULL,
  "description" varchar(512) NOT NULL,
  "stripe_event_id" varchar(128),
  "metadata" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "billing_events_org_created_idx" ON "billing_events" ("org_id", "created_at");
