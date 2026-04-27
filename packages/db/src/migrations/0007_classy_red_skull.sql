CREATE TABLE "policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"name" varchar(255) NOT NULL,
	"slug" varchar(255) NOT NULL,
	"description" text,
	"type" varchar(20) NOT NULL,
	"enforcement_level" varchar(20) DEFAULT 'advisory' NOT NULL,
	"conditions" jsonb NOT NULL,
	"repos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"message" text,
	"template_id" varchar(64),
	"is_active" boolean DEFAULT true,
	"advisory_started_at" timestamp with time zone,
	"evaluation_count" integer DEFAULT 0,
	"pass_count" integer DEFAULT 0,
	"fail_count" integer DEFAULT 0,
	"last_evaluated_at" timestamp with time zone,
	"circuit_breaker_tripped_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "uq_policies_org_slug" UNIQUE("org_id","slug")
);
--> statement-breakpoint
CREATE TABLE "policy_evaluations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"policy_id" uuid NOT NULL,
	"repo" varchar(255) NOT NULL,
	"pr_number" integer NOT NULL,
	"sha" varchar(40) NOT NULL,
	"passed" boolean NOT NULL,
	"enforcement_level" varchar(20) NOT NULL,
	"condition_results" jsonb NOT NULL,
	"status_posted" varchar(20),
	"violation_message" text,
	"override_by" uuid,
	"override_reason" text,
	"duration_ms" integer,
	"evaluated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "policies" ADD CONSTRAINT "policies_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_evaluations" ADD CONSTRAINT "policy_evaluations_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_evaluations" ADD CONSTRAINT "policy_evaluations_policy_id_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."policies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_policies_org_id" ON "policies" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "idx_policies_org_active" ON "policies" USING btree ("org_id","is_active") WHERE "policies"."is_active" = true;--> statement-breakpoint
CREATE INDEX "idx_policy_evals_org" ON "policy_evaluations" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "idx_policy_evals_policy" ON "policy_evaluations" USING btree ("policy_id");--> statement-breakpoint
CREATE INDEX "idx_policy_evals_repo_pr" ON "policy_evaluations" USING btree ("repo","pr_number");--> statement-breakpoint
CREATE INDEX "idx_policy_evals_sha" ON "policy_evaluations" USING btree ("sha");--> statement-breakpoint
CREATE INDEX "idx_policy_evals_policy_time" ON "policy_evaluations" USING btree ("policy_id","evaluated_at");