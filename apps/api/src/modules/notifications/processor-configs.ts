export const PROCESSOR_CONFIGS: Record<string, { label: string; staleThreshold: number; heartbeatTtl: number }> = {
  'email-delivery':         { label: 'Email notifications',  staleThreshold: 3_600_000,      heartbeatTtl: 4 * 3_600_000 },
  'digest':                 { label: 'Daily digests',        staleThreshold: 2 * 3_600_000,  heartbeatTtl: 4 * 3_600_000 },
  'payment-failure-emails': { label: 'Billing alerts',       staleThreshold: 7 * 86_400_000, heartbeatTtl: 14 * 86_400_000 },
  'usage-limit':            { label: 'Usage monitoring',     staleThreshold: 2 * 3_600_000,  heartbeatTtl: 4 * 3_600_000 },
  'invitation-reminders':   { label: 'Invitation reminders', staleThreshold: 25 * 3_600_000, heartbeatTtl: 48 * 3_600_000 },
  'notification-triggers':  { label: 'Event notifications',  staleThreshold: 3_600_000,      heartbeatTtl: 4 * 3_600_000 },
};
