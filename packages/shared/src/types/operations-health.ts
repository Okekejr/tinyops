import type { FailedOpCategory, FailedOpOperation } from '../constants/operations-health';

export interface FailedOperation {
  id: string;
  category: FailedOpCategory;
  operation: FailedOpOperation;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  detail: string | null;
  context: Record<string, unknown> | null;
  retryable: 'yes' | 'no' | 'expired';
  status: 'open' | 'resolved' | 'dismissed';
  retryCount: number;
  lastRetryAt: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface OperationsHealthSummary {
  status: 'healthy' | 'degraded' | 'critical';
  openCount: number;
  criticalCount: number;
  categories: OperationsCategoryGroup[];
  integrationHealth: IntegrationHealthEntry[];
}

export interface OperationsCategoryGroup {
  category: string;
  severity: 'critical' | 'warning' | 'info';
  count: number;
  latestAt: string;
}

export interface IntegrationHealthEntry {
  provider: string;
  lastSuccessAt: string | null;
  status: 'connected' | 'stale' | 'unknown';
}

export interface ActiveOperation {
  id: string;
  type: 'policy-enforcement' | 'pack-activation' | 'deletion-purge' | 'export-expiry' | 'billing-verification';
  label: string;
  total: number;
  completed: number;
  failed: number;
  startedAt: string;
  completedAt?: string;
}

export interface OperationsHealthDetail {
  open: FailedOperation[];
  recentResolved: FailedOperation[];
  active: ActiveOperation[];
}
