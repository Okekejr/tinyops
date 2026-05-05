export interface ApprovalSummary {
  id: string;
  orgId: string;
  ruleId: string;
  requestedBy: string;
  actionType: string;
  status: 'pending' | 'approved' | 'denied' | 'expired' | 'cancelled' | 'approved_execution_failed' | 'retrying';
  notes?: string | null;
  ruleSnapshot?: { name: string; mode?: string; yamlSource?: string } | null;
  expiresAt: string;
  createdAt: string;
  resolvedAt?: string | null;
  resolvedBy?: string | null;
  retryCount?: number;
  lastRetryAt?: string | null;
  lastError?: string | null;
}
