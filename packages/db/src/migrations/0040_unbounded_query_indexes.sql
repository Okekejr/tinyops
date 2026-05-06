-- Issue #301: Add indexes for unbounded query optimization
-- Covers analytics aggregation, pack-level rule lookups, and PR health digest queries

-- Composite index for analytics aggregation queries
-- Covers: failures-by-rule, last-execution-per-rule, daily-trend, today-count
-- All use WHERE orgId = ? AND ruleId IN (...) AND startedAt >= ?
CREATE INDEX IF NOT EXISTS idx_executions_org_rule_started
ON executions (org_id, rule_id, started_at DESC);

-- Index for pack-level rule lookups (getDashboardSummary, getHeartbeat)
CREATE INDEX IF NOT EXISTS idx_rules_org_pack
ON rules (org_id, pack_id) WHERE pack_id IS NOT NULL;

-- Index for PR health digest: rules by pack_id globally
CREATE INDEX IF NOT EXISTS idx_rules_pack_id
ON rules (pack_id) WHERE pack_id IS NOT NULL;

-- Index for findings queries in digest service
CREATE INDEX IF NOT EXISTS idx_findings_org_repo_status
ON findings (org_id, repo, status);
