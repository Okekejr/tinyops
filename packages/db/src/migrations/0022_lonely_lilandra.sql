ALTER TABLE "unsubscribe_tokens" ADD COLUMN "expires_at" timestamp with time zone;--> statement-breakpoint
INSERT INTO notification_preferences (id, user_id, org_id, category, email_enabled, email_frequency)
SELECT gen_random_uuid(), om.user_id, om.org_id, 'team_updates', true, 'immediate'
FROM org_members om
WHERE NOT EXISTS (
  SELECT 1 FROM notification_preferences np
  WHERE np.user_id = om.user_id AND np.org_id = om.org_id AND np.category = 'team_updates'
);
