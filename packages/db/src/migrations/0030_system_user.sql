-- Add system user for automated audit events (cron jobs, background tasks)
INSERT INTO users (id, email, name, created_at, updated_at)
VALUES (
  '00000000-0000-0000-0000-000000000001',
  'system@tinyops.internal',
  'TinyOps Automation',
  NOW(),
  NOW()
)
ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email;
