export interface PolicyWebhookStatus {
  webhookUrl: string;
  hasSecret: boolean;
  secretConfiguredAt: string | null;
  lastDeliveryAt: string | null;
  stats: { total: number; successful: number; failed: number };
  signatureEnforced: boolean;
  migrationMode: boolean;
}

export interface PolicyWebhookDelivery {
  id: string;
  status: string;
  statusCode: number;
  event: string | null;
  action: string | null;
  repo: string | null;
  prNumber: number | null;
  signatureValid: string | null;
  sourceIp: string | null;
  deliveryId: string | null;
  rejectReason: string | null;
  evalStatus: 'pending' | 'evaluating' | 'evaluated' | 'evaluation_failed' | 'retrying' | 'queue_failed' | null;
  evalAttempts: number | null;
  evalMaxAttempts: number | null;
  evalLastError: string | null;
  evalCompletedAt: string | null;
  evalNextRetryAt: string | null;
  evalRetryHistory: EvaluationAttempt[] | null;
  commitStatusPosted: string | null;
  responseRetryAfter: number | null;
  responseRateLimitRemaining: number | null;
  receivedAt: string;
}

export interface EvaluationAttempt {
  attempt: number;
  startedAt: string;
  completedAt: string | null;
  durationMs: number | null;
  status: 'success' | 'failed' | 'active';
  error: string | null;
  backoffMs: number | null;
}

export interface PolicyWebhookDeliveryStats {
  total: number;
  successful: number;
  failed: number;
  avgResponseMs: number;
  dailyVolume: number[];
  evalSuccessRate: number;
  evalFailedCount: number;
}

export interface EnforcementGap {
  deliveryId: string;
  repo: string;
  prNumber: number;
  failedAt: string;
  retryAttempts: number;
  lastError: string;
  evalStatus: string;
}
