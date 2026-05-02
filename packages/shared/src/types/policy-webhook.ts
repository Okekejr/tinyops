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
  receivedAt: string;
}

export interface PolicyWebhookDeliveryStats {
  total: number;
  successful: number;
  failed: number;
  avgResponseMs: number;
  dailyVolume: number[];
}
