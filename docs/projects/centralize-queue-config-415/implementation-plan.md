## AI Context Summary

- **Purpose**: Centralize all hardcoded queue names, cron patterns, timeouts, and batch sizes into a single config module with env var overrides and observability warnings
- **Use When**: Implementing issue #415, or when adding new queues/schedulers/timeouts to the API
- **Key Components**: queue-config.ts (new), appConfig extension, all scheduler/processor/service files with magic numbers
- **Critical Dependencies**: BullMQ decorators require compile-time string literals — queue names must be `as const` exports
- **Common Patterns**: Follows existing `processor-configs.ts` and `appConfig` getter patterns
- **Related Files**: `apps/api/src/common/app-config.ts`, `apps/api/src/modules/notifications/processor-configs.ts`, all `*.scheduler.ts` and `*.processor.ts` files

# Centralize Queue Config, Cron Patterns & Timeouts (Issue #415)

## Skills To Be Used

- **manage-tests**: Use when updating test files in Phases 3 and 4

## Overview

Business-critical timeouts, queue names, batch sizes, and cron schedules are scattered across 20+ files as inline magic numbers. This makes operational tuning impossible without code changes and deploys. We'll consolidate them into a single `queue-config.ts` module with env var overrides for the most critical values, and add observability (warning logs) when timeouts approach their limits.

## Current State Analysis

### Key Discoveries:

- **appConfig pattern** (`apps/api/src/common/app-config.ts`): Singleton with getter properties, already handles HTTP timeouts. Natural extension point.
- **processor-configs.ts** (`apps/api/src/modules/notifications/processor-configs.ts`): Existing pattern for centralized processor thresholds — keyed by queue name string.
- **20 unique queue names** registered across 10+ modules via `BullModule.registerQueue`, `@Processor()`/`@InjectQueue()` decorators, and raw `new Queue()` in worker files.
- **9 scheduler files** each with hardcoded cron patterns or intervals.
- **33 test files** across the 4 affected modules; ~5 directly reference the values being centralized.

### Constraint — BullMQ Decorators:

`@Processor('queue-name')` and `@InjectQueue('queue-name')` require compile-time string literals. TypeScript const assertions (`as const`) satisfy this, but template literals or runtime values do not. The centralized constants must be exported as `as const` string literals.

## What We're NOT Doing

- No admin UI for runtime config editing
- No per-tenant/per-org timeout overrides (future work)
- No hot-reload without restart — env var overrides take effect on deploy
- No changes to HTTP timeouts in `appConfig.http` (already centralized)
- No changes to processor stale/heartbeat thresholds in `processor-configs.ts` (values stay as-is; only the string keys change to use `QUEUE_NAMES.*`)

## Implementation Approach

**4 phases, executed sequentially:**

1. **Create the centralized config module** — single source of truth for all queue names, cron patterns, timeouts, and batch sizes with env var overrides for critical values
2. **Migrate all source files** — replace every hardcoded value with an import from the config module
3. **Add observability** — warning logs when operations approach timeout thresholds
4. **Update tests** — ensure test files import from config rather than duplicating magic numbers

---

## Phase 1: Create Centralized Config Module

### Overview
Create `apps/api/src/common/queue-config.ts` containing all queue infrastructure constants, organized by category. Add env var overrides for the 5 most operationally-critical values.

### Implementation:

#### 1. Create `apps/api/src/common/queue-config.ts`

**File**: `apps/api/src/common/queue-config.ts`
**Changes**: New file — single source of truth for all queue infrastructure constants

```typescript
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
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

// ─── Cron Patterns ───────────────────────────────────────────────────────────
// No `as const` — values are resolved from env vars at runtime

const CRON_REGEX = /^([\*0-9,\-\/]+)\s+([\*0-9,\-\/]+)\s+([\*0-9,\-\/]+)\s+([\*0-9,\-\/]+)\s+([\*0-9,\-\/]+)$/;

function validateCron(envKey: string, value: string, fallback: string): string {
  if (!CRON_REGEX.test(value)) {
    logger.error({ envKey, value }, `Invalid cron pattern in ${envKey}, using default: "${fallback}"`);
    return fallback;
  }
  return value;
}

export const CRON_PATTERNS = {
  PR_HEALTH_DIGEST: validateCron('CRON_PR_HEALTH_DIGEST', process.env.CRON_PR_HEALTH_DIGEST ?? '0 9 * * *', '0 9 * * *'),
  PR_HEALTH_RECOVERY_INTERVAL_MS: Number(process.env.PR_HEALTH_RECOVERY_INTERVAL_MS) || 15 * 60 * 1000,
  FAILED_OPS_CLEANUP: validateCron('CRON_FAILED_OPS_CLEANUP', process.env.CRON_FAILED_OPS_CLEANUP ?? '0 3 * * *', '0 3 * * *'),
  SESSION_CLEANUP: validateCron('CRON_SESSION_CLEANUP', process.env.CRON_SESSION_CLEANUP ?? '0 3 * * *', '0 3 * * *'),
  DELETION_PURGE: validateCron('CRON_DELETION_PURGE', process.env.CRON_DELETION_PURGE ?? '0 4 * * *', '0 4 * * *'),
  POLICY_WEBHOOK_RETENTION: validateCron('CRON_POLICY_WEBHOOK_RETENTION', process.env.CRON_POLICY_WEBHOOK_RETENTION ?? '30 4 * * *', '30 4 * * *'),
  INVITATION_REMINDERS: validateCron('CRON_INVITATION_REMINDERS', process.env.CRON_INVITATION_REMINDERS ?? '0 10 * * *', '0 10 * * *'),
  DIGEST_HOURLY: validateCron('CRON_DIGEST', process.env.CRON_DIGEST ?? '0 * * * *', '0 * * * *'),
  USAGE_LIMIT_HOURLY: validateCron('CRON_USAGE_LIMIT', process.env.CRON_USAGE_LIMIT ?? '0 * * * *', '0 * * * *'),
  // @Cron() decorator patterns (NestJS ScheduleModule)
  DUNNING_VERIFICATION: '0 */6 * * *',
  BILLING_RECONCILIATION: '0 3 * * *',
  EXPORT_EXPIRY: '0 * * * *',
  INTEGRATION_HEALTH_SWEEP: '*/30 * * * *',
  POLICY_STALE_EVALUATION: '*/5 * * * *',
  APPROVAL_EXPIRY: '0 * * * *',
  APPROVAL_EXPIRY_REMINDERS: '30 * * * *',
  APPROVAL_STALE_RETRY: '*/5 * * * *',
  // Non-BullMQ repeat intervals (worker-main.ts)
  CLEANUP_INTERVAL_MS: 5 * 60 * 1000,
  AVATAR_CLEANUP_INTERVAL_MS: 24 * 60 * 60 * 1000,
};

// ─── Timeouts (milliseconds) ─────────────────────────────────────────────────
// No `as const` — some values are resolved from env vars at runtime
export const TIMEOUTS = {
  // System cleanup
  CLEANUP_BATCH_MS: Number(process.env.CLEANUP_TIMEOUT_MS) || 30_000,

  // PR Health digest
  DIGEST_PER_ORG_MS: Number(process.env.DIGEST_PER_ORG_TIMEOUT_MS) || 60_000,
  DIGEST_PROCESSING_TTL_MS: 600_000,
  DIGEST_RUN_WARNING_MS: 600_000,
  DIGEST_RECENT_ALERT_MS: 20 * 60 * 60 * 1000, // Suppress re-alert if findings were alerted within 20h

  // Notifications — nullish check allows 0 (disable delay entirely)
  READ_IN_APP_DELAY_MS: process.env.READ_IN_APP_DELAY_MS !== undefined
    ? Number(process.env.READ_IN_APP_DELAY_MS) || 0
    : 60_000,
  DIGEST_JOB_MS: 240_000,
  DIGEST_LOCK_DURATION_MS: 300_000,
  DIGEST_STALLED_INTERVAL_MS: 60_000,

  // Org scan
  SCAN_PROGRESS_FLUSH_MS: 1_000,
  SCAN_HARD_TIMEOUT_MS: Number(process.env.SCAN_HARD_TIMEOUT_MS) || 90_000,
  SCAN_ZOMBIE_CLEANUP_MS: 180_000,
  SCAN_PER_PHASE_MS: Number(process.env.SCAN_TIMEOUT_MS) || 60_000,
  SCAN_SLOT_ACQUISITION_MS: 15_000,

};

// ─── Durations & TTLs ────────────────────────────────────────────────────────
export const DURATIONS = {
  ONE_DAY_MS: 86_400_000,
  ONE_DAY_SECONDS: 86_400,
} as const;

// ─── Batch Sizes ─────────────────────────────────────────────────────────────
export const BATCH_SIZES = {
  // System cleanup
  CLEANUP: 5_000,

  // PR Health digest
  RULES_PAGE: 500,
  FINDINGS_LIMIT: 500,
  MEMBERS_LIMIT: 500,
  EMAIL_BATCH: 10,
  MAX_ITERATIONS: 200,

  // Digest processor
  MAX_ITEMS_PER_CATEGORY: 20,
  MAX_DIGEST_NOTIFICATIONS: 200,
  DIGEST_MEMBER_BATCH: 200,
  DIGEST_ORG_BATCH: 100,

  // Org scan
  SCAN_API_CALL_BUDGET: 400,
  SCAN_MAX_CONCURRENCY: 5,
} as const;

// ─── Job Retention ───────────────────────────────────────────────────────────
export const JOB_RETENTION = {
  // Used by: pr-health-digest, failed-ops-cleanup, invitation-reminders
  SHORT_COMPLETE: 7,
  SHORT_FAIL: 14,
  // Used by: pr-health-recovery, digest, usage-limit
  MEDIUM_COMPLETE: 24,
  MEDIUM_FAIL: 48,
  // Used by: session-cleanup, deletion-purge, policy-webhook-retention
  LONG_COMPLETE: 30,
  LONG_FAIL: 60,
} as const;

// ─── Retention Periods ───────────────────────────────────────────────────────
export const RETENTION = {
  FAILED_OPS_DAYS: 30,
} as const;
```

#### 2. Re-export from `apps/api/src/common/index.ts` (if barrel exists)

If a barrel file exists at `apps/api/src/common/index.ts`, add:
```typescript
export * from './queue-config';
```

Otherwise, consumers import directly from `./queue-config`.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **queue-config.ts**: Verify all constants have expected default values
- **queue-config.ts**: Verify env var overrides work (set `process.env.DIGEST_PER_ORG_TIMEOUT_MS = '120000'` and assert)
- **queue-config.ts**: Verify invalid env vars fall back to defaults (set to `'abc'` → NaN → falls back)
- **queue-config.ts**: Verify invalid cron patterns fall back to defaults and log an error
- **queue-config.ts**: Verify valid cron override is accepted

**File**: `apps/api/src/common/queue-config.test.ts`

Note: Since `CRON_PATTERNS` and `TIMEOUTS` evaluate at module import time, tests must use `vi.resetModules()` + dynamic `import()` to test different env var states.

```typescript
describe('queue-config', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  describe('QUEUE_NAMES', () => {
    it('exports queue name constants with string values', async () => {
      const { QUEUE_NAMES } = await import('./queue-config');
      expect(Object.keys(QUEUE_NAMES).length).toBeGreaterThan(0);
      for (const value of Object.values(QUEUE_NAMES)) {
        expect(typeof value).toBe('string');
        expect(value.length).toBeGreaterThan(0);
      }
    });
  });

  describe('TIMEOUTS with env var overrides', () => {
    it('uses default when env var not set', async () => {
      delete process.env.DIGEST_PER_ORG_TIMEOUT_MS;
      const { TIMEOUTS } = await import('./queue-config');
      expect(TIMEOUTS.DIGEST_PER_ORG_MS).toBe(60_000);
    });

    it('uses env var when set to valid number', async () => {
      process.env.DIGEST_PER_ORG_TIMEOUT_MS = '120000';
      const { TIMEOUTS } = await import('./queue-config');
      expect(TIMEOUTS.DIGEST_PER_ORG_MS).toBe(120_000);
    });

    it('falls back to default on invalid env var', async () => {
      process.env.DIGEST_PER_ORG_TIMEOUT_MS = 'not-a-number';
      const { TIMEOUTS } = await import('./queue-config');
      expect(TIMEOUTS.DIGEST_PER_ORG_MS).toBe(60_000);
    });
  });

  describe('CRON_PATTERNS with env var overrides', () => {
    it('uses default cron when env var not set', async () => {
      delete process.env.CRON_PR_HEALTH_DIGEST;
      const { CRON_PATTERNS } = await import('./queue-config');
      expect(CRON_PATTERNS.PR_HEALTH_DIGEST).toBe('0 9 * * *');
    });

    it('accepts valid cron override', async () => {
      process.env.CRON_PR_HEALTH_DIGEST = '0 14 * * *';
      const { CRON_PATTERNS } = await import('./queue-config');
      expect(CRON_PATTERNS.PR_HEALTH_DIGEST).toBe('0 14 * * *');
    });

    it('falls back to default on invalid cron pattern and logs error', async () => {
      process.env.CRON_PR_HEALTH_DIGEST = 'not-a-cron';
      const { CRON_PATTERNS } = await import('./queue-config');
      expect(CRON_PATTERNS.PR_HEALTH_DIGEST).toBe('0 9 * * *');
      // Verify logger.error was called (mock logger in test setup)
    });
  });
});
```

### Success Criteria:

#### Automated Verification:
- [ ] `apps/api/src/common/queue-config.ts` exists and exports `QUEUE_NAMES`, `CRON_PATTERNS`, `TIMEOUTS`, `BATCH_SIZES`, `DURATIONS`, `JOB_RETENTION`, `RETENTION`
- [ ] `apps/api/src/common/queue-config.test.ts` passes
- [ ] TypeScript compiles without errors (`pnpm --filter @tinyops/api tsc --noEmit`)

#### Manual Verification:
- [ ] Setting `DIGEST_PER_ORG_TIMEOUT_MS=120000` in env and restarting uses the override

---

## Phase 2: Migrate All Source Files

### Overview
Replace every hardcoded queue name, cron pattern, timeout, and batch size with imports from `queue-config.ts`. This phase touches ~25 files but each change is mechanical (replace literal → import reference).

### Implementation:

#### 1. Queue Name Migrations (Processor + InjectQueue + Module Registration)

**Pattern**: Replace string literal with `QUEUE_NAMES.X` constant.

| File | Line | Before | After |
|------|------|--------|-------|
| `system/failed-operations-cleanup.processor.ts` | 11 | `@Processor('system-maintenance', ...)` | `@Processor(QUEUE_NAMES.SYSTEM_MAINTENANCE, ...)` |
| `system/failed-operations-cleanup.scheduler.ts` | 7 | `@InjectQueue('system-maintenance')` | `@InjectQueue(QUEUE_NAMES.SYSTEM_MAINTENANCE)` |
| `system/system.module.ts` | 20 | `{ name: 'system-maintenance' }` | `{ name: QUEUE_NAMES.SYSTEM_MAINTENANCE }` |
| `pr-health/pr-health-digest.scheduler.ts` | 8 | `@InjectQueue('pr-health-digest')` | `@InjectQueue(QUEUE_NAMES.PR_HEALTH_DIGEST)` |
| `pr-health/pr-health-digest.processor.ts` | 6 | `@Processor('pr-health-digest', ...)` | `@Processor(QUEUE_NAMES.PR_HEALTH_DIGEST, ...)` |
| `pr-health/pr-health-recovery.scheduler.ts` | 8 | `@InjectQueue('pr-health-recovery')` | `@InjectQueue(QUEUE_NAMES.PR_HEALTH_RECOVERY)` |
| `pr-health/pr-health-recovery.processor.ts` | 9 | `@Processor('pr-health-recovery', ...)` | `@Processor(QUEUE_NAMES.PR_HEALTH_RECOVERY, ...)` |
| `pr-health/pr-health.module.ts` | 23-27 | Inline strings | `QUEUE_NAMES.*` references |
| `pr-health/pr-health.service.ts` | 84 | `@InjectQueue('notification-triggers')` | `@InjectQueue(QUEUE_NAMES.NOTIFICATION_TRIGGERS)` |
| `notifications/notifications.module.ts` | 26-33 | Inline strings | `QUEUE_NAMES.*` references |
| `notifications/email-queue.service.ts` | 18 | `@InjectQueue('email-delivery')` | `@InjectQueue(QUEUE_NAMES.EMAIL_DELIVERY)` |
| `notifications/email.processor.ts` | 11 | `@Processor('email-delivery', ...)` | `@Processor(QUEUE_NAMES.EMAIL_DELIVERY, ...)` |
| `notifications/digest-scheduler.ts` | 9 | `@InjectQueue('digest')` | `@InjectQueue(QUEUE_NAMES.DIGEST)` |
| `notifications/digest.processor.ts` | ~28 | `@Processor('digest', ...)` | `@Processor(QUEUE_NAMES.DIGEST, ...)` |
| `notifications/notification-trigger.processor.ts` | 166 | `@Processor('notification-triggers', ...)` | `@Processor(QUEUE_NAMES.NOTIFICATION_TRIGGERS, ...)` |
| `notifications/system-alert.listener.ts` | 33 | `@InjectQueue('notification-triggers')` | `@InjectQueue(QUEUE_NAMES.NOTIFICATION_TRIGGERS)` |
| `notifications/payment-failure.processor.ts` | 28 | `@Processor('payment-failure-emails', ...)` | `@Processor(QUEUE_NAMES.PAYMENT_FAILURE_EMAILS, ...)` |
| `notifications/usage-limit.processor.ts` | 14 | `@Processor('usage-limit', ...)` | `@Processor(QUEUE_NAMES.USAGE_LIMIT, ...)` |
| `notifications/usage-limit.scheduler.ts` | 9 | `@InjectQueue('usage-limit')` | `@InjectQueue(QUEUE_NAMES.USAGE_LIMIT)` |
| `notifications/invitation-reminder.processor.ts` | 10 | `@Processor('invitation-reminders', ...)` | `@Processor(QUEUE_NAMES.INVITATION_REMINDERS, ...)` |
| `notifications/invitation-reminder.scheduler.ts` | 9 | `@InjectQueue('invitation-reminders')` | `@InjectQueue(QUEUE_NAMES.INVITATION_REMINDERS)` |
| `rules/rules.module.ts` | 17-20 | Inline strings | `QUEUE_NAMES.*` references |
| `rules/rules.service.ts` | 22 | `@InjectQueue('scheduler-retries')` | `@InjectQueue(QUEUE_NAMES.SCHEDULER_RETRIES)` |
| `rules/scheduler-retry.processor.ts` | 11, 15-16 | Inline strings | `QUEUE_NAMES.*` references |
| `policies/policies.module.ts` | 26-30 | Inline strings | `QUEUE_NAMES.*` references |
| `policies/policy-evaluation-queue.service.ts` | 25-26 | Inline strings | `QUEUE_NAMES.*` references |
| `policies/policy-evaluation.processor.ts` | 12, 17 | Inline strings | `QUEUE_NAMES.*` references |
| `policies/policy-webhook-retention.processor.ts` | 10 | `@Processor('policy-webhook-retention', ...)` | `@Processor(QUEUE_NAMES.POLICY_WEBHOOK_RETENTION, ...)` |
| `policies/policy-webhook-retention.scheduler.ts` | 9 | `@InjectQueue('policy-webhook-retention')` | `@InjectQueue(QUEUE_NAMES.POLICY_WEBHOOK_RETENTION)` |
| `policies/enforcement.service.ts` | 74 | `@InjectQueue('notification-triggers')` | `@InjectQueue(QUEUE_NAMES.NOTIFICATION_TRIGGERS)` |
| `deletion/deletion.module.ts` | 9-17 | Inline string | `QUEUE_NAMES.DELETION_PURGE` |
| `deletion/deletion-purge.scheduler.ts` | 9 | `@InjectQueue('deletion-purge')` | `@InjectQueue(QUEUE_NAMES.DELETION_PURGE)` |
| `deletion/deletion-purge.processor.ts` | 21 | `@Processor('deletion-purge', ...)` | `@Processor(QUEUE_NAMES.DELETION_PURGE, ...)` |
| `export/export.module.ts` | 11-19 | Inline string | `QUEUE_NAMES.DATA_EXPORT` |
| `export/export.service.ts` | 64 | `@InjectQueue('data-export')` | `@InjectQueue(QUEUE_NAMES.DATA_EXPORT)` |
| `export/export.processor.ts` | 51 | `@Processor('data-export', ...)` | `@Processor(QUEUE_NAMES.DATA_EXPORT, ...)` |
| `deploy-safety/deploy-safety.module.ts` | 13 | Inline string | `QUEUE_NAMES.DEPLOY_HEALTH_CHECKS` |
| `deploy-safety/deploy-safety.service.ts` | 47 | `@InjectQueue('deploy-health-checks')` | `@InjectQueue(QUEUE_NAMES.DEPLOY_HEALTH_CHECKS)` |
| `deploy-safety/deploy-health-check.processor.ts` | 29, 35 | Inline strings | `QUEUE_NAMES.DEPLOY_HEALTH_CHECKS` |
| `billing/billing.module.ts` | 15-16 | Inline strings | `QUEUE_NAMES.*` references |
| `billing/billing.service.ts` | 71 | `@InjectQueue('payment-failure-emails')` | `@InjectQueue(QUEUE_NAMES.PAYMENT_FAILURE_EMAILS)` |
| `billing/stripe-webhook.service.ts` | 45 | `@InjectQueue('stripe-webhooks')` | `@InjectQueue(QUEUE_NAMES.STRIPE_WEBHOOKS)` |
| `billing/stripe-webhook.processor.ts` | 12 | `@Processor('stripe-webhooks', ...)` | `@Processor(QUEUE_NAMES.STRIPE_WEBHOOKS, ...)` |
| `billing/dunning-verification.cron.ts` | 19 | `@InjectQueue('payment-failure-emails')` | `@InjectQueue(QUEUE_NAMES.PAYMENT_FAILURE_EMAILS)` |
| `auth/auth.module.ts` | 18 | Inline string | `QUEUE_NAMES.SESSION_CLEANUP` |
| `auth/session-cleanup.scheduler.ts` | 9 | `@InjectQueue('session-cleanup')` | `@InjectQueue(QUEUE_NAMES.SESSION_CLEANUP)` |
| `auth/session-cleanup.processor.ts` | 10 | `@Processor('session-cleanup', ...)` | `@Processor(QUEUE_NAMES.SESSION_CLEANUP, ...)` |

#### 2. Cron Pattern Migrations (Scheduler Files)

| File | Before | After |
|------|--------|-------|
| `pr-health/pr-health-digest.scheduler.ts:19` | `{ pattern: '0 9 * * *' }` | `{ pattern: CRON_PATTERNS.PR_HEALTH_DIGEST }` |
| `pr-health/pr-health-recovery.scheduler.ts:19` | `{ every: 15 * 60 * 1000 }` | `{ every: CRON_PATTERNS.PR_HEALTH_RECOVERY_INTERVAL_MS }` |
| `system/failed-operations-cleanup.scheduler.ts:17` | `{ pattern: '0 3 * * *' }` | `{ pattern: CRON_PATTERNS.FAILED_OPS_CLEANUP }` |
| `auth/session-cleanup.scheduler.ts:20` | `{ pattern: '0 3 * * *' }` | `{ pattern: CRON_PATTERNS.SESSION_CLEANUP }` |
| `deletion/deletion-purge.scheduler.ts` | `{ pattern: '0 4 * * *' }` | `{ pattern: CRON_PATTERNS.DELETION_PURGE }` |
| `policies/policy-webhook-retention.scheduler.ts` | `{ pattern: '30 4 * * *' }` | `{ pattern: CRON_PATTERNS.POLICY_WEBHOOK_RETENTION }` |
| `notifications/invitation-reminder.scheduler.ts` | `{ pattern: '0 10 * * *' }` | `{ pattern: CRON_PATTERNS.INVITATION_REMINDERS }` |
| `notifications/digest-scheduler.ts` | `{ pattern: '0 * * * *' }` | `{ pattern: CRON_PATTERNS.DIGEST_HOURLY }` |
| `notifications/usage-limit.scheduler.ts` | `{ pattern: '0 * * * *' }` | `{ pattern: CRON_PATTERNS.USAGE_LIMIT_HOURLY }` |

#### 3. Timeout Migrations

| File | Line | Before | After |
|------|------|--------|-------|
| `system/failed-operations-cleanup.processor.ts` | 9 | `CLEANUP_TIMEOUT_MS = 30_000` | `CLEANUP_TIMEOUT_MS = TIMEOUTS.CLEANUP_BATCH_MS` |
| `pr-health/pr-health-digest.service.ts` | 71 | `600_000` (TTL) | `TIMEOUTS.DIGEST_PROCESSING_TTL_MS` |
| `pr-health/pr-health-digest.service.ts` | 74 | `ORG_DIGEST_TIMEOUT_MS = 60_000` | `ORG_DIGEST_TIMEOUT_MS = TIMEOUTS.DIGEST_PER_ORG_MS` |
| `pr-health/pr-health-digest.service.ts` | 107 | `600_000` (warning) | `TIMEOUTS.DIGEST_RUN_WARNING_MS` |
| `pr-health/pr-health-digest.service.ts` | 131 | `20 * 60 * 60 * 1000` | `TIMEOUTS.DIGEST_RECENT_ALERT_MS` |
| `pr-health/pr-health-digest.service.ts` | 135 | `86400000` | `DURATIONS.ONE_DAY_MS` |
| `pr-health/pr-health-digest.service.ts` | 215 | `86400` (seconds) | `DURATIONS.ONE_DAY_SECONDS` |
| `notifications/notifications.service.ts` | 261 | `60_000` | `TIMEOUTS.READ_IN_APP_DELAY_MS` |
| `notifications/digest.processor.ts` | 25 | `JOB_TIMEOUT_MS = 240_000` | `JOB_TIMEOUT_MS = TIMEOUTS.DIGEST_JOB_MS` |
| `notifications/digest.processor.ts` | 29 | `300_000` (lockDuration) | `TIMEOUTS.DIGEST_LOCK_DURATION_MS` |
| `notifications/digest.processor.ts` | 30 | `60_000` (stalledInterval) | `TIMEOUTS.DIGEST_STALLED_INTERVAL_MS` |
| `integrations/org-scan.service.ts` | 32 | `PROGRESS_FLUSH_MS = 1000` | `PROGRESS_FLUSH_MS = TIMEOUTS.SCAN_PROGRESS_FLUSH_MS` |
| `integrations/org-scan.service.ts` | 33 | `HARD_SCAN_TIMEOUT = 90_000` | `HARD_SCAN_TIMEOUT = TIMEOUTS.SCAN_HARD_TIMEOUT_MS` |
| `integrations/org-scan.service.ts` | 34 | `ZOMBIE_CLEANUP_MS = 180_000` | `ZOMBIE_CLEANUP_MS = TIMEOUTS.SCAN_ZOMBIE_CLEANUP_MS` |
| `integrations/org-scan.service.ts` | 290 | `SCAN_TIMEOUT = 60_000` | `SCAN_TIMEOUT = TIMEOUTS.SCAN_PER_PHASE_MS` |
| `integrations/org-scan.service.ts` | 319 | `SLOT_TIMEOUT = 15_000` | `SLOT_TIMEOUT = TIMEOUTS.SCAN_SLOT_ACQUISITION_MS` |

#### 4. Batch Size Migrations

| File | Line | Before | After |
|------|------|--------|-------|
| `system/failed-operations-cleanup.processor.ts` | 8 | `CLEANUP_BATCH_SIZE = 5000` | `CLEANUP_BATCH_SIZE = BATCH_SIZES.CLEANUP` |
| `pr-health/pr-health-digest.service.ts` | 35 | `PAGE_SIZE = 500` | `PAGE_SIZE = BATCH_SIZES.RULES_PAGE` |
| `pr-health/pr-health-digest.service.ts` | 39 | `MAX_ITERATIONS = 200` | `MAX_ITERATIONS = BATCH_SIZES.MAX_ITERATIONS` |
| `pr-health/pr-health-digest.service.ts` | 117 | `FINDINGS_LIMIT = 500` | `FINDINGS_LIMIT = BATCH_SIZES.FINDINGS_LIMIT` |
| `pr-health/pr-health-digest.service.ts` | 202 | `MEMBERS_LIMIT = 500` | `MEMBERS_LIMIT = BATCH_SIZES.MEMBERS_LIMIT` |
| `pr-health/pr-health-digest.service.ts` | 239 | `EMAIL_BATCH_SIZE = 10` | `EMAIL_BATCH_SIZE = BATCH_SIZES.EMAIL_BATCH` |
| `notifications/digest.processor.ts` | 21 | `MAX_ITEMS_PER_CATEGORY = 20` | `MAX_ITEMS_PER_CATEGORY = BATCH_SIZES.MAX_ITEMS_PER_CATEGORY` |
| `notifications/digest.processor.ts` | 22 | `MAX_DIGEST_NOTIFICATIONS = 200` | `MAX_DIGEST_NOTIFICATIONS = BATCH_SIZES.MAX_DIGEST_NOTIFICATIONS` |
| `notifications/digest.processor.ts` | 23 | `MEMBER_BATCH_SIZE = 200` | `MEMBER_BATCH_SIZE = BATCH_SIZES.DIGEST_MEMBER_BATCH` |
| `notifications/digest.processor.ts` | 24 | `ORG_BATCH_SIZE = 100` | `ORG_BATCH_SIZE = BATCH_SIZES.DIGEST_ORG_BATCH` |
| `integrations/org-scan.service.ts` | 316 | `API_CALL_BUDGET = 400` | `API_CALL_BUDGET = BATCH_SIZES.SCAN_API_CALL_BUDGET` |
| `integrations/org-scan.service.ts` | 319 | `maxConcurrency: 5` | `maxConcurrency: BATCH_SIZES.SCAN_MAX_CONCURRENCY` |

#### 5. Job Retention Migrations

| File | Before | After |
|------|--------|-------|
| `pr-health/pr-health-digest.scheduler.ts` | `{ count: 7 }` / `{ count: 14 }` | `{ count: JOB_RETENTION.SHORT_COMPLETE }` / `{ count: JOB_RETENTION.SHORT_FAIL }` |
| `system/failed-operations-cleanup.scheduler.ts` | `{ count: 7 }` / `{ count: 14 }` | `{ count: JOB_RETENTION.SHORT_COMPLETE }` / `{ count: JOB_RETENTION.SHORT_FAIL }` |
| `notifications/invitation-reminder.scheduler.ts` | `{ count: 7 }` / `{ count: 14 }` | `{ count: JOB_RETENTION.SHORT_COMPLETE }` / `{ count: JOB_RETENTION.SHORT_FAIL }` |
| `pr-health/pr-health-recovery.scheduler.ts` | `{ count: 24 }` / `{ count: 48 }` | `{ count: JOB_RETENTION.MEDIUM_COMPLETE }` / `{ count: JOB_RETENTION.MEDIUM_FAIL }` |
| `notifications/digest-scheduler.ts` | `{ count: 24 }` / `{ count: 48 }` | `{ count: JOB_RETENTION.MEDIUM_COMPLETE }` / `{ count: JOB_RETENTION.MEDIUM_FAIL }` |
| `notifications/usage-limit.scheduler.ts` | `{ count: 24 }` / `{ count: 48 }` | `{ count: JOB_RETENTION.MEDIUM_COMPLETE }` / `{ count: JOB_RETENTION.MEDIUM_FAIL }` |
| `auth/session-cleanup.scheduler.ts` | `{ count: 30 }` / `{ count: 60 }` | `{ count: JOB_RETENTION.LONG_COMPLETE }` / `{ count: JOB_RETENTION.LONG_FAIL }` |
| `deletion/deletion-purge.scheduler.ts` | `{ count: 30 }` / `{ count: 60 }` | `{ count: JOB_RETENTION.LONG_COMPLETE }` / `{ count: JOB_RETENTION.LONG_FAIL }` |
| `policies/policy-webhook-retention.scheduler.ts` | `{ count: 30 }` / `{ count: 60 }` | `{ count: JOB_RETENTION.LONG_COMPLETE }` / `{ count: JOB_RETENTION.LONG_FAIL }` |

#### 6. Retention Period Migrations

| File | Line | Before | After |
|------|------|--------|-------|
| `system/failed-operations-cleanup.processor.ts` | 26 | `'30 days'` | `sql.raw(\`'${RETENTION.FAILED_OPS_DAYS} days'\`)` |

**Important**: The `INTERVAL '30 days'` is inside a Drizzle `sql` tagged template. Drizzle treats interpolated values as parameterized bindings (`$1`), but PostgreSQL's `INTERVAL` syntax requires a string literal — it cannot accept a parameter binding. Use `sql.raw()` to embed the value as a literal SQL fragment:

```typescript
// Before:
AND ${failedOperations.resolvedAt} < NOW() - INTERVAL '30 days'

// After:
AND ${failedOperations.resolvedAt} < NOW() - INTERVAL ${sql.raw(`'${RETENTION.FAILED_OPS_DAYS} days'`)}
```

#### 7. Update `processor-configs.ts` to use `QUEUE_NAMES`

**File**: `apps/api/src/modules/notifications/processor-configs.ts`
**Changes**: Replace string literal keys with `QUEUE_NAMES.*` references

```typescript
import { QUEUE_NAMES } from '../../common/queue-config';

export const PROCESSOR_CONFIGS: Record<string, { label: string; staleThreshold: number; heartbeatTtl: number }> = {
  [QUEUE_NAMES.EMAIL_DELIVERY]:         { label: 'Email notifications',  staleThreshold: 3_600_000,      heartbeatTtl: 4 * 3_600_000 },
  [QUEUE_NAMES.DIGEST]:                 { label: 'Daily digests',        staleThreshold: 2 * 3_600_000,  heartbeatTtl: 4 * 3_600_000 },
  [QUEUE_NAMES.PAYMENT_FAILURE_EMAILS]: { label: 'Billing alerts',       staleThreshold: 7 * 86_400_000, heartbeatTtl: 14 * 86_400_000 },
  [QUEUE_NAMES.USAGE_LIMIT]:            { label: 'Usage monitoring',     staleThreshold: 2 * 3_600_000,  heartbeatTtl: 4 * 3_600_000 },
  [QUEUE_NAMES.INVITATION_REMINDERS]:   { label: 'Invitation reminders', staleThreshold: 25 * 3_600_000, heartbeatTtl: 48 * 3_600_000 },
  [QUEUE_NAMES.NOTIFICATION_TRIGGERS]:  { label: 'Event notifications',  staleThreshold: 3_600_000,      heartbeatTtl: 4 * 3_600_000 },
};
```

#### 8. `@Cron()` Decorator Migrations

| File | Before | After |
|------|--------|-------|
| `billing/dunning-verification.cron.ts` | `@Cron('0 */6 * * *')` | `@Cron(CRON_PATTERNS.DUNNING_VERIFICATION)` |
| `billing/billing-reconciliation.cron.ts` | `@Cron(CronExpression.EVERY_DAY_AT_3AM)` | `@Cron(CRON_PATTERNS.BILLING_RECONCILIATION)` |
| `export/export-expiry.service.ts` | `@Cron('0 * * * *')` | `@Cron(CRON_PATTERNS.EXPORT_EXPIRY)` |
| `integrations/integration-health-sweep.cron.ts` | `@Cron('*/30 * * * *')` | `@Cron(CRON_PATTERNS.INTEGRATION_HEALTH_SWEEP)` |
| `policies/policy-evaluation-queue.service.ts` | `@Cron('*/5 * * * *')` | `@Cron(CRON_PATTERNS.POLICY_STALE_EVALUATION)` |
| `approvals/approvals.service.ts` (expiry) | `@Cron('0 * * * *')` | `@Cron(CRON_PATTERNS.APPROVAL_EXPIRY)` |
| `approvals/approvals.service.ts` (reminders) | `@Cron('30 * * * *')` | `@Cron(CRON_PATTERNS.APPROVAL_EXPIRY_REMINDERS)` |
| `approvals/approvals.service.ts` (stale retry) | `@Cron('*/5 * * * *')` | `@Cron(CRON_PATTERNS.APPROVAL_STALE_RETRY)` |

#### 9. Worker-Main Queue Name & Interval Migrations

| File | Before | After |
|------|--------|-------|
| `worker-main.ts` / `main.ts` | `new Queue('rules')` | `new Queue(QUEUE_NAMES.RULES)` |
| `worker-main.ts` | `new Queue('cleanup')` with `every: 5 * 60 * 1000` | `new Queue(QUEUE_NAMES.CLEANUP)` with `every: CRON_PATTERNS.CLEANUP_INTERVAL_MS` |
| `workers/avatar-cleanup.worker.ts` | `new Queue('avatar-cleanup')` with `every: 24 * 60 * 60 * 1000` | `new Queue(QUEUE_NAMES.AVATAR_CLEANUP)` with `every: CRON_PATTERNS.AVATAR_CLEANUP_INTERVAL_MS` |

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Verify TypeScript compiles with all constant references (type safety check)
- Verify no remaining hardcoded queue name strings in source files (grep-based lint check)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api tsc --noEmit` passes (no type errors)
- [ ] `grep -r "'system-maintenance'" apps/api/src --include='*.ts' | grep -v test | grep -v queue-config` returns nothing
- [ ] `grep -r "'pr-health-digest'" apps/api/src --include='*.ts' | grep -v test | grep -v queue-config` returns nothing
- [ ] (Same pattern for all 20 queue names — no raw strings outside config and tests)

#### Manual Verification:
- [ ] API starts successfully with `pnpm --filter @tinyops/api dev`
- [ ] BullMQ dashboard (if available) shows same queue names as before

---

## Phase 3: Add Observability

### Overview
Add warning logs when operations approach their timeout thresholds (>80% consumed). This transforms silent failures into visible operational signals.

### Implementation:

#### 1. Create timeout warning utility

**File**: `apps/api/src/common/timeout-warning.ts`
**Changes**: New utility for elapsed-time warnings

```typescript
import { logger } from './logger';

const WARNING_THRESHOLD = 0.8;

export function checkTimeoutWarning(
  operationName: string,
  elapsedMs: number,
  timeoutMs: number,
  context?: Record<string, unknown>,
): void {
  if (elapsedMs >= timeoutMs * WARNING_THRESHOLD) {
    logger.warn(
      { operationName, elapsedMs, timeoutMs, percentUsed: Math.round((elapsedMs / timeoutMs) * 100), ...context },
      `Operation "${operationName}" used ${Math.round((elapsedMs / timeoutMs) * 100)}% of timeout budget`,
    );
  }
}
```

#### 2. Integrate into PR Health digest service

**File**: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`
**Changes**: Add warning check after each org processes

```typescript
import { checkTimeoutWarning } from '../../common/timeout-warning';

// Inside the per-org processing loop, after org completes:
const orgElapsed = Date.now() - orgStartTime;
checkTimeoutWarning('pr-health-digest-org', orgElapsed, TIMEOUTS.DIGEST_PER_ORG_MS, { orgId });
```

#### 3. Integrate into org scan service

**File**: `apps/api/src/modules/integrations/org-scan.service.ts`
**Changes**: Add warning check during scan loop

```typescript
import { checkTimeoutWarning } from '../../common/timeout-warning';

// Inside the scan loop, after progress flush:
const scanElapsed = Date.now() - scanStart;
checkTimeoutWarning('org-scan', scanElapsed, TIMEOUTS.SCAN_PER_PHASE_MS, { orgId, reposScanned });
```

#### 4. Integrate into digest processor

**File**: `apps/api/src/modules/notifications/digest.processor.ts`
**Changes**: Add warning check after batch processing

```typescript
import { checkTimeoutWarning } from '../../common/timeout-warning';

// After processing each org batch:
const jobElapsed = Date.now() - jobStartTime;
checkTimeoutWarning('digest-processor', jobElapsed, TIMEOUTS.DIGEST_JOB_MS, { orgsProcessed });
```

#### 5. Integrate into cleanup processor

**File**: `apps/api/src/modules/system/failed-operations-cleanup.processor.ts`
**Changes**: Add proactive warning INSIDE the loop (before timeout hits), while preserving the existing post-loop timeout log

```typescript
import { checkTimeoutWarning } from '../../common/timeout-warning';

// Inside the while loop, after each batch deletion:
checkTimeoutWarning('failed-ops-cleanup', Date.now() - startTime, TIMEOUTS.CLEANUP_BATCH_MS, { totalDeleted });

// The existing post-loop timeout check remains unchanged:
if (Date.now() - startTime >= CLEANUP_TIMEOUT_MS) {
  logger.warn({ totalDeleted }, 'Cleanup processor hit timeout — will continue next run');
}
```

The loop-break behavior (`while (Date.now() - startTime < CLEANUP_TIMEOUT_MS)`) is preserved. The `checkTimeoutWarning` call fires at 80% to give early warning before the hard cutoff.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
**File**: `apps/api/src/common/timeout-warning.test.ts`

- `checkTimeoutWarning` does NOT log when elapsed < 80% of timeout
- `checkTimeoutWarning` DOES log warning when elapsed >= 80% of timeout
- `checkTimeoutWarning` includes correct structured fields (operationName, elapsedMs, timeoutMs, percentUsed)
- `checkTimeoutWarning` includes custom context fields in log output

### Success Criteria:

#### Automated Verification:
- [ ] `apps/api/src/common/timeout-warning.test.ts` passes
- [ ] TypeScript compiles without errors
- [ ] No lint errors

#### Manual Verification:
- [ ] Temporarily set `DIGEST_PER_ORG_TIMEOUT_MS=1` in env → observe warning log during digest run
- [ ] Normal operation produces no spurious warnings

---

## Phase 4: Update Tests

### Overview
Update test files that reference hardcoded values to import from `queue-config.ts` instead. This ensures tests stay in sync if values are tuned via env vars.

### Implementation:

#### 1. Update PR Health digest scheduler test

**File**: `apps/api/src/modules/pr-health/pr-health-digest.scheduler.test.ts`
**Changes**: Import and use `CRON_PATTERNS.PR_HEALTH_DIGEST` and `QUEUE_NAMES.PR_HEALTH_DIGEST`

#### 2. Update PR Health recovery scheduler test

**File**: `apps/api/src/modules/pr-health/pr-health-recovery.scheduler.test.ts`
**Changes**: Import and use `CRON_PATTERNS.PR_HEALTH_RECOVERY_INTERVAL_MS` and `QUEUE_NAMES.PR_HEALTH_RECOVERY`

#### 3. Update PR Health digest service test

**File**: `apps/api/src/modules/pr-health/pr-health-digest.service.test.ts`
**Changes**: Import `BATCH_SIZES` and `TIMEOUTS`, replace any hardcoded `500`, `200`, `60_000` references in assertions

#### 4. Update digest processor test

**File**: `apps/api/src/modules/notifications/digest.processor.test.ts`
**Changes**: Import `BATCH_SIZES` and `TIMEOUTS`, replace `240_000`, `200`, `100` references

#### 5. Update org-scan service test

**File**: `apps/api/src/modules/integrations/org-scan.service.test.ts`
**Changes**: Import `TIMEOUTS` and `BATCH_SIZES`, replace `60_000`, `90_000`, `15_000`, `400`, `5` references

#### 6. Update notifications service test

**File**: `apps/api/src/modules/notifications/notifications.service.test.ts`
**Changes**: Import `TIMEOUTS.READ_IN_APP_DELAY_MS`, replace `60_000` reference

### Tests (write alongside implementation — TDD):

#### Integration Tests:
- Run full test suite to verify no regressions: `pnpm --filter @tinyops/api test`

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test` — all 33+ test files in affected modules pass
- [ ] No remaining hardcoded timeout/batch values in test assertion strings (verified by grep)
- [ ] `pnpm --filter @tinyops/api tsc --noEmit` passes

#### Manual Verification:
- [ ] Test output shows all specs passing with no skipped tests

---

## Testing Strategy

Tests follow TDD — written alongside or before implementation:
- **Phase 1**: Unit tests for the new `queue-config.ts` module (env var overrides, defaults, fallbacks)
- **Phase 3**: Unit tests for `timeout-warning.ts` utility (threshold behavior, structured logging)
- **Phase 4**: Update existing tests to import from config (no behavior change, just source-of-truth alignment)

Run full suite after each phase: `pnpm --filter @tinyops/api test`

## Performance Considerations

- **Zero runtime overhead**: Constants are resolved at module load time (not per-request)
- **env var reads happen once**: `Number(process.env.X) || default` evaluates at import time, not per-call
- **No hot-reload**: Changing env vars requires restart — acceptable for current scale
- **`checkTimeoutWarning` is O(1)**: Single comparison + conditional log, no allocations unless triggered

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No DB updates in loops |
| QR-002: All queries must have limits | No | No new queries |
| QR-003: No raw parseInt | Yes | Using `Number()` with `\|\|` fallback, not `parseInt` |
| QR-004: No untyped JSONB | No | No JSONB access |
| QR-005: Fail-closed rate limiting | No | No rate limiting changes |
| QR-006: TTL-respecting dedup | No | No dedup changes |
| QR-007: Token format validation | No | No token handling |
| QR-008: Public endpoint rate limiting | No | No endpoint changes |
| QR-009: Error logging in fire-and-forget | No | No fire-and-forget changes |
| QR-010: Timeout guards on loops | Yes | Existing timeout guards preserved, now referencing centralized config |
| QR-011: DB transaction ordering | No | No transactions |
| QR-012: No hardcoded enum strings | Yes | This is the fix — all magic strings moved to typed constants |
| QR-013: No direct process.env | Yes | env vars read only in `queue-config.ts`, not scattered across modules |
| QR-014: No conflating distinct states | No | No state handling changes |
| QR-015: No N+1 queries | No | No query changes |

## Changelog

**Include entry:** No
**Reason:** Internal refactoring with no user-visible behavior change. All timeouts, schedules, and queue names retain their current default values. This is operational infrastructure improvement only.

## Migration Notes

- **Zero-downtime**: No DB schema changes, no API contract changes
- **Rollback**: Revert the branch — all behavior was preserved with identical default values

### Operator Runbook (created as part of Phase 2)

Create file: `docs/runbooks/queue-config-overrides.md`

This file is created during implementation (not deferred). Contents:

```markdown
# Queue & Scheduler Configuration Overrides

All values below can be set as environment variables. Changes require a restart.

## Timeouts

| Env Var | Default | Unit | What It Controls |
|---------|---------|------|------------------|
| `DIGEST_PER_ORG_TIMEOUT_MS` | 60000 | ms | Max time to process one org's PR Health digest |
| `SCAN_TIMEOUT_MS` | 60000 | ms | Max time for one scan phase (per-repo analysis) |
| `SCAN_HARD_TIMEOUT_MS` | 90000 | ms | Absolute hard limit on entire org scan |
| `CLEANUP_TIMEOUT_MS` | 30000 | ms | Max time for failed-operations cleanup batch |
| `READ_IN_APP_DELAY_MS` | 60000 | ms | Delay before sending email if user read in-app |

## Cron Schedules

| Env Var | Default | Description |
|---------|---------|-------------|
| `CRON_PR_HEALTH_DIGEST` | `0 9 * * *` | Daily PR Health digest (9 AM UTC) |
| `CRON_FAILED_OPS_CLEANUP` | `0 3 * * *` | Cleanup resolved failed operations (3 AM UTC) |
| `CRON_SESSION_CLEANUP` | `0 3 * * *` | Purge expired sessions (3 AM UTC) |
| `CRON_DELETION_PURGE` | `0 4 * * *` | Purge soft-deleted accounts (4 AM UTC) |
| `CRON_POLICY_WEBHOOK_RETENTION` | `30 4 * * *` | Purge old policy webhook deliveries (4:30 AM UTC) |
| `CRON_INVITATION_REMINDERS` | `0 10 * * *` | Send expiring invitation reminders (10 AM UTC) |
| `CRON_DIGEST` | `0 * * * *` | Process notification digests (hourly) |
| `CRON_USAGE_LIMIT` | `0 * * * *` | Check usage limits (hourly) |
| `PR_HEALTH_RECOVERY_INTERVAL_MS` | 900000 | PR Health recovery check interval (15 min) |

## Validation

- Cron patterns are validated at startup with a regex check
- Invalid patterns log an ERROR and fall back to the default
- Numeric overrides that parse to NaN fall back to the default (no crash)

## When to tune

- **Large enterprise org (500+ repos)**: Increase `SCAN_TIMEOUT_MS` and `SCAN_HARD_TIMEOUT_MS`
- **Digest emails timing out**: Increase `DIGEST_PER_ORG_TIMEOUT_MS`
- **Digest arriving too early for US teams**: Change `CRON_PR_HEALTH_DIGEST` to `0 14 * * *` (2 PM UTC / 9 AM ET)
```

## References

- Original ticket: GitHub issue #415
- Existing config pattern: `apps/api/src/common/app-config.ts`
- Existing processor config pattern: `apps/api/src/modules/notifications/processor-configs.ts`
- Quality rules: `docs/context/quality-rules.md` (QR-012, QR-013)
- Audit baseline: `docs/context/audit-baseline.md` (issue #415 tracked)
