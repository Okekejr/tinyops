export const WEBHOOK_DELIVERY_STATUS = {
  ACCEPTED: 'accepted',
  REJECTED: 'rejected',
  DISABLED: 'disabled',
  DUPLICATE: 'duplicate',
  RATE_LIMITED: 'rate_limited',
  THROTTLED_DEGRADED: 'throttled_degraded',
  FAILED: 'failed',
  PENDING: 'pending',
} as const;

export type WebhookDeliveryStatus = (typeof WEBHOOK_DELIVERY_STATUS)[keyof typeof WEBHOOK_DELIVERY_STATUS];
