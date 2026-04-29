export type WebhookDeliveryStatus =
  | 'accepted'
  | 'rejected'
  | 'rate_limited'
  | 'disabled'
  | 'duplicate';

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
