CREATE TABLE IF NOT EXISTS data_exports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  requested_by UUID NOT NULL REFERENCES users(id),
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  includes JSONB NOT NULL,
  progress INTEGER NOT NULL DEFAULT 0,
  current_step VARCHAR(50),
  file_key VARCHAR(500),
  file_size BIGINT,
  file_name VARCHAR(255),
  expires_at TIMESTAMPTZ,
  error VARCHAR(500),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_data_exports_org_status
  ON data_exports (org_id, status);
CREATE INDEX IF NOT EXISTS idx_data_exports_org_created
  ON data_exports (org_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_data_exports_active_per_org
  ON data_exports (org_id)
  WHERE status IN ('pending', 'processing');

CREATE TABLE IF NOT EXISTS ownership_transfers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  from_user_id UUID NOT NULL REFERENCES users(id),
  to_user_id UUID NOT NULL REFERENCES users(id),
  status VARCHAR(20) NOT NULL DEFAULT 'completed',
  undo_token VARCHAR(64) UNIQUE,
  undo_expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  undone_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_ownership_transfers_undo_token
  ON ownership_transfers (undo_token);
CREATE INDEX IF NOT EXISTS idx_ownership_transfers_org
  ON ownership_transfers (org_id);
