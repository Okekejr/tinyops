export type WebhookDeliveryStatus =
  | 'accepted'
  | 'rejected'
  | 'rate_limited'
  | 'throttled_degraded'
  | 'disabled'
  | 'duplicate';

export interface WebhookHealthStats {
  total: number;
  accepted: number;
  rateLimited: number;
  throttledDegraded: number;
  avgIntakeLatencyMs: number | null;
  period: string;
}

export interface WebhookDelivery {
  id: string;
  ruleId: string;
  status: WebhookDeliveryStatus;
  statusCode: number;
  requestHeaders: Record<string, string> | null;
  requestBody: unknown;
  requestBodySize: number | null;
  sourceIp: string | null;
  requestId: string | null;
  rejectReason: string | null;
  executionId: string | null;
  receivedAt: string;
}
