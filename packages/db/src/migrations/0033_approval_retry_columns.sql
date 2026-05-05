ALTER TABLE "approvals" ALTER COLUMN "status" SET DATA TYPE varchar(50);

ALTER TABLE "approvals" ADD COLUMN "retry_count" integer NOT NULL DEFAULT 0;
ALTER TABLE "approvals" ADD COLUMN "last_retry_at" timestamp with time zone;
ALTER TABLE "approvals" ADD COLUMN "last_error" text;

CREATE INDEX idx_approvals_retrying ON approvals(last_retry_at) WHERE status = 'retrying';
