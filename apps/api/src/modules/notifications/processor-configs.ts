import { QUEUE_NAMES } from '../../common/queue-config';

export const PROCESSOR_CONFIGS: Record<string, { label: string; staleThreshold: number; heartbeatTtl: number }> = {
  [QUEUE_NAMES.EMAIL_DELIVERY]:       { label: 'Email notifications',  staleThreshold: 3_600_000,      heartbeatTtl: 4 * 3_600_000 },
  [QUEUE_NAMES.DIGEST]:               { label: 'Daily digests',        staleThreshold: 2 * 3_600_000,  heartbeatTtl: 4 * 3_600_000 },
  [QUEUE_NAMES.PAYMENT_FAILURE_EMAILS]: { label: 'Billing alerts',       staleThreshold: 7 * 86_400_000, heartbeatTtl: 14 * 86_400_000 },
  [QUEUE_NAMES.USAGE_LIMIT]:          { label: 'Usage monitoring',     staleThreshold: 2 * 3_600_000,  heartbeatTtl: 4 * 3_600_000 },
  [QUEUE_NAMES.INVITATION_REMINDERS]: { label: 'Invitation reminders', staleThreshold: 25 * 3_600_000, heartbeatTtl: 48 * 3_600_000 },
  [QUEUE_NAMES.NOTIFICATION_TRIGGERS]: { label: 'Event notifications',  staleThreshold: 3_600_000,      heartbeatTtl: 4 * 3_600_000 },
};
