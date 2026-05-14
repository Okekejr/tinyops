-- Partial index for the hourly approval expiry cron sweep query.
-- Covers: UPDATE approvals SET ... WHERE status='pending' AND expires_at < now()
CREATE INDEX IF NOT EXISTS idx_approvals_pending_expires
  ON approvals (expires_at)
  WHERE status = 'pending';
