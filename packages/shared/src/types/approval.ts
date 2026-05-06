import type { RuleSnapshot } from '../validation/rule-snapshot-schema';

export interface ApprovalSummary {
  id: string;
  orgId: string;
  ruleId: string;
  requestedBy: string;
  actionType: string;
  status: 'pending' | 'approved' | 'denied' | 'expired' | 'cancelled' | 'approved_execution_failed' | 'retrying';
  notes?: string | null;
  ruleSnapshot?: RuleSnapshot | null;
  expiresAt: string;
  createdAt: string;
  resolvedAt?: string | null;
  resolvedBy?: string | null;
  retryCount?: number;
  lastRetryAt?: string | null;
  lastError?: string | null;
}
