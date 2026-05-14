import { logger } from './logger';

// ─── Queue Names ─────────────────────────────────────────────────────────────
export const QUEUE_NAMES = {
  SYSTEM_MAINTENANCE: 'system-maintenance',
  PR_HEALTH_DIGEST: 'pr-health-digest',
  PR_HEALTH_RECOVERY: 'pr-health-recovery',
  NOTIFICATION_TRIGGERS: 'notification-triggers',
  EMAIL_DELIVERY: 'email-delivery',
  DIGEST: 'digest',
  PAYMENT_FAILURE_EMAILS: 'payment-failure-emails',
  USAGE_LIMIT: 'usage-limit',
  INVITATION_REMINDERS: 'invitation-reminders',
  SESSION_CLEANUP: 'session-cleanup',
  DELETION_PURGE: 'deletion-purge',
  DEPLOY_HEALTH_CHECKS: 'deploy-health-checks',
  POLICY_EVALUATIONS: 'policy-evaluations',
  POLICY_WEBHOOK_RETENTION: 'policy-webhook-retention',
  DATA_EXPORT: 'data-export',
  SCHEDULER_RETRIES: 'scheduler-retries',
  STRIPE_WEBHOOKS: 'stripe-webhooks',
  RULES: 'rules',
  CLEANUP: 'cleanup',
  AVATAR_CLEANUP: 'avatar-cleanup',
  SUGGESTIONS_SCAN: 'suggestions-scan',
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

// ─── Cron Patterns ───────────────────────────────────────────────────────────

const CRON_REGEX =
  /^([\*0-9,\-\/]+)\s+([\*0-9,\-\/]+)\s+([\*0-9,\-\/]+)\s+([\*0-9,\-\/]+)\s+([\*0-9,\-\/]+)$/;

function validateCron(envKey: string, value: string, fallback: string): string {
  if (!CRON_REGEX.test(value)) {
    logger.error({ envKey, value }, `Invalid cron pattern in ${envKey}, using default: "${fallback}"`);
    return fallback;
  }
  return value;
}

export const CRON_PATTERNS = {
  PR_HEALTH_DIGEST: validateCron(
    'CRON_PR_HEALTH_DIGEST',
    process.env.CRON_PR_HEALTH_DIGEST ?? '0 9 * * *',
    '0 9 * * *',
  ),
  PR_HEALTH_RECOVERY_INTERVAL_MS: Number(process.env.PR_HEALTH_RECOVERY_INTERVAL_MS) || 15 * 60 * 1000,
  FAILED_OPS_CLEANUP: validateCron(
    'CRON_FAILED_OPS_CLEANUP',
    process.env.CRON_FAILED_OPS_CLEANUP ?? '0 3 * * *',
    '0 3 * * *',
  ),
  SESSION_CLEANUP: validateCron(
    'CRON_SESSION_CLEANUP',
    process.env.CRON_SESSION_CLEANUP ?? '0 3 * * *',
    '0 3 * * *',
  ),
  DELETION_PURGE: validateCron(
    'CRON_DELETION_PURGE',
    process.env.CRON_DELETION_PURGE ?? '0 4 * * *',
    '0 4 * * *',
  ),
  POLICY_WEBHOOK_RETENTION: validateCron(
    'CRON_POLICY_WEBHOOK_RETENTION',
    process.env.CRON_POLICY_WEBHOOK_RETENTION ?? '30 4 * * *',
    '30 4 * * *',
  ),
  INVITATION_REMINDERS: validateCron(
    'CRON_INVITATION_REMINDERS',
    process.env.CRON_INVITATION_REMINDERS ?? '0 10 * * *',
    '0 10 * * *',
  ),
  DIGEST_HOURLY: validateCron(
    'CRON_DIGEST',
    process.env.CRON_DIGEST ?? '0 * * * *',
    '0 * * * *',
  ),
  USAGE_LIMIT_HOURLY: validateCron(
    'CRON_USAGE_LIMIT',
    process.env.CRON_USAGE_LIMIT ?? '0 * * * *',
    '0 * * * *',
  ),
  DUNNING_VERIFICATION: '0 */6 * * *',
  BILLING_RECONCILIATION: '0 3 * * *',
  EXPORT_EXPIRY: '0 * * * *',
  INTEGRATION_HEALTH_SWEEP: '*/30 * * * *',
  POLICY_STALE_EVALUATION: '*/5 * * * *',
  APPROVAL_EXPIRY: '0 * * * *',
  APPROVAL_EXPIRY_REMINDERS: '30 * * * *',
  APPROVAL_STALE_RETRY: '*/5 * * * *',
  CLEANUP_INTERVAL_MS: 5 * 60 * 1000,
  AVATAR_CLEANUP_INTERVAL_MS: 24 * 60 * 60 * 1000,
  SUGGESTIONS_SCAN_HOURLY: validateCron('CRON_SUGGESTIONS_SCAN_HOURLY', process.env.CRON_SUGGESTIONS_SCAN_HOURLY ?? '0 * * * *', '0 * * * *'),
  SUGGESTIONS_SCAN_DAILY: validateCron('CRON_SUGGESTIONS_SCAN_DAILY', process.env.CRON_SUGGESTIONS_SCAN_DAILY ?? '0 8 * * *', '0 8 * * *'),
  SUGGESTIONS_SCAN_WEEKLY: validateCron('CRON_SUGGESTIONS_SCAN_WEEKLY', process.env.CRON_SUGGESTIONS_SCAN_WEEKLY ?? '0 8 * * 1', '0 8 * * 1'),
};

// ─── Timeouts (milliseconds) ─────────────────────────────────────────────────
export const TIMEOUTS = {
  BILLING_RECONCILIATION_MS: 120_000,

  CLEANUP_BATCH_MS: Number(process.env.CLEANUP_TIMEOUT_MS) || 30_000,

  DIGEST_PER_ORG_MS: Number(process.env.DIGEST_PER_ORG_TIMEOUT_MS) || 60_000,
  DIGEST_PROCESSING_TTL_MS: 600_000,
  DIGEST_WALL_CLOCK_MS: Number(process.env.DIGEST_WALL_CLOCK_TIMEOUT_MS) || 10 * 60 * 1000,
  DIGEST_RUN_WARNING_MS: 600_000,
  DIGEST_RECENT_ALERT_MS: 20 * 60 * 60 * 1000,

  READ_IN_APP_DELAY_MS: (() => {
    if (process.env.READ_IN_APP_DELAY_MS === undefined) return 60_000;
    const parsed = Number(process.env.READ_IN_APP_DELAY_MS);
    if (Number.isNaN(parsed)) {
      logger.error({ envKey: 'READ_IN_APP_DELAY_MS', value: process.env.READ_IN_APP_DELAY_MS }, 'Invalid READ_IN_APP_DELAY_MS, using default: 60000');
      return 60_000;
    }
    return parsed;
  })(),
  DIGEST_JOB_MS: 240_000,
  DIGEST_LOCK_DURATION_MS: 300_000,
  DIGEST_STALLED_INTERVAL_MS: 60_000,

  SCAN_PROGRESS_FLUSH_MS: 1_000,
  SCAN_HARD_TIMEOUT_MS: Number(process.env.SCAN_HARD_TIMEOUT_MS) || 90_000,
  SCAN_ZOMBIE_CLEANUP_MS: 180_000,
  SCAN_PER_PHASE_MS: Number(process.env.SCAN_TIMEOUT_MS) || 60_000,
  SCAN_SLOT_ACQUISITION_MS: 15_000,

  SUGGESTIONS_SCAN_LOCK_TTL_MS: 150_000,
  SUGGESTIONS_SCAN_LOCK_DURATION_MS: 180_000,
};

// ─── Durations & TTLs ────────────────────────────────────────────────────────
export const DURATIONS = {
  ONE_DAY_MS: 86_400_000,
  ONE_DAY_SECONDS: 86_400,
} as const;

// ─── Batch Sizes ─────────────────────────────────────────────────────────────
export const BATCH_SIZES = {
  CLEANUP: 5_000,

  RULES_PAGE: 500,
  FINDINGS_LIMIT: 500,
  MEMBERS_LIMIT: 500,
  EMAIL_BATCH: 10,
  MAX_ITERATIONS: 200,

  MAX_ITEMS_PER_CATEGORY: 20,
  MAX_DIGEST_NOTIFICATIONS: 200,
  DIGEST_MEMBER_BATCH: 200,
  DIGEST_ORG_BATCH: 100,

  SCAN_API_CALL_BUDGET: 400,
  SCAN_MAX_CONCURRENCY: 5,

  SUGGESTIONS_SCAN_API_BUDGET: 400,
  SUGGESTIONS_SCAN_ORG_BATCH: 100,
} as const;

// ─── Job Retention ───────────────────────────────────────────────────────────
export const JOB_RETENTION = {
  SHORT_COMPLETE: 7,
  SHORT_FAIL: 14,
  MEDIUM_COMPLETE: 24,
  MEDIUM_FAIL: 48,
  LONG_COMPLETE: 30,
  LONG_FAIL: 60,
} as const;

// ─── Retention Periods ───────────────────────────────────────────────────────
export const RETENTION = {
  FAILED_OPS_DAYS: 30,
} as const;
