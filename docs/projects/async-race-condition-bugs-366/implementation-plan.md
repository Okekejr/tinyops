## AI Context Summary

- **Purpose**: Fix 4 async/race condition bugs and add frontend trust signals for notification, rule, schedule, and integration reliability
- **Use When**: Implementing issue #366 — async bugs in rules, schedules, notifications, and integrations
- **Key Components**: rules.service.ts, business-hours.service.ts, notification-trigger.processor.ts, integrations.service.ts, notification-delivery-log schema, integration-health-transitions schema, frontend trust UIs
- **Critical Dependencies**: Drizzle ORM, PostgreSQL transactions, Redis cache, sonner toast library, React Query
- **Common Patterns**: db.transaction(), onConflictDoUpdate(), try/catch with structured logging, optimistic UI with React Query
- **Related Files**: docs/context/quality-rules.md, docs/context/audit-baseline.md, packages/db/src/schema/

# Async/Race Condition Bugs & Trust Signals — Implementation Plan (#366)

## Skills To Be Used

- **manage-tests**: Use when implementing test files for Phases 1-4 (backend fixes) and Phase 6 (API endpoints)

## Overview

Fix 4 confirmed async/race condition bugs that cause data corruption, silent notification failures, and broken health monitoring. Additionally, ship frontend trust signals so users can verify reliability, and add a notification delivery log + test notification + health transition history for full observability.

## Current State Analysis

### Key Discoveries:

- `restoreDowngradedRules` (rules.service.ts:788-824): Sequential batch updates with no transaction. The companion method `prioritizeForDowngrade` at line 718 correctly uses `db.transaction()` — this method should follow the same pattern.
- `upsert` (business-hours.service.ts:27-47): Classic check-then-act race. The `businessHours` table already has a `UNIQUE` constraint on `orgId` (schema line 18), so `onConflictDoUpdate()` is directly usable.
- `handleRuleExecutionCompleted` (notification-trigger.processor.ts:534-575): No try/catch. All other handlers in the same file also lack try/catch (inconsistently), but this one was specifically flagged because it's the only handler that performs a DB query (fetching rule name) before sending notifications — making it the highest-risk handler.
- `forceCheckHealth` (integrations.service.ts:254-261): Deletes both Redis cache and in-memory fallback before calling `checkHealth()`. Inside `checkHealth()`, `wasHealthy` comes from `cached?.healthy` (line 271). Since cache was just deleted, `getCachedHealth()` returns `null`, so `wasHealthy` is `undefined` — and the transition checks (line 298: `wasHealthy === true`) never match.

### Existing Patterns:
- Transactions: `db.transaction(async (tx) => {...})` pattern at rules.service.ts:718-785
- Logging: `logger.info()` / `logger.error()` with object context `{ ruleId, orgId, err }`
- Toasts: `sonner` library (`toast.success()`, `toast.error()`)
- Test pattern: Vitest with vi.mock, vi.fn, `*.test.ts` suffix
- Schema exports: All from `packages/db/src/schema/index.ts`

## What We're NOT Doing

- Refactoring all event handlers to add try/catch (only fixing the single flagged handler: `handleRuleExecutionCompleted`)
- Adding retry logic for failed notifications (out of scope — separate enhancement)
- Building a full notification delivery dashboard (just a simple log view)
- Changing the health check polling interval or caching strategy
- Adding WebSocket real-time updates for health transitions

## Implementation Approach

**Phase order:** Backend fixes first (foundation) → Schema changes → API endpoints → Frontend trust signals → Tests throughout each phase (TDD)

---

## Phase 1: Fix `restoreDowngradedRules` Transaction Bug

### Overview
Wrap the restore loop in a transaction so all rules are restored atomically or none are. The bug exists in **two locations**:
1. `apps/api/src/modules/rules/rules.service.ts:restoreDowngradedRules` (exposed via manual `POST /rules/restore-downgraded`)
2. `apps/api/src/modules/billing/billing.service.ts:reEnableDowngradeDisabledRules` (private, called from 3 Stripe webhook handlers: `handleCheckoutCompleted`, `handleSubscriptionUpdated`, `handlePaymentSucceeded`)

Both must be fixed. The billing service version is the **primary** path (triggered automatically on plan upgrade via Stripe). The billing service already has `notificationsService` and `recipientResolver` injected.

### Implementation:

#### 1a. Fix `billing.service.ts:reEnableDowngradeDisabledRules` (primary)
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Wrap in transaction, add return value for restore summary, emit persistent notification.

```typescript
private async reEnableDowngradeDisabledRules(orgId: string): Promise<{ restoredCount: number; byMode: Record<string, number> }> {
  const db = getDb();
  const disabledRules = await db
    .select({ id: rules.id, previousMode: rules.previousMode })
    .from(rules)
    .where(and(eq(rules.orgId, orgId), eq(rules.disabledByDowngrade, true)));

  if (disabledRules.length === 0) return { restoredCount: 0, byMode: {} };

  const now = new Date();
  const byPreviousMode = new Map<string, string[]>();
  for (const rule of disabledRules) {
    const mode = rule.previousMode ?? RULE_MODES.LIVE;
    const ids = byPreviousMode.get(mode) ?? [];
    ids.push(rule.id);
    byPreviousMode.set(mode, ids);
  }

  await db.transaction(async (tx) => {
    for (const [mode, ids] of byPreviousMode) {
      await tx
        .update(rules)
        .set({
          mode,
          enabled: true,
          disabledByDowngrade: false,
          previousMode: null,
          updatedAt: now,
        })
        .where(inArray(rules.id, ids));
    }
  });

  const byMode: Record<string, number> = {};
  for (const [mode, ids] of byPreviousMode) {
    byMode[mode] = ids.length;
  }

  logger.info({ orgId, restoredCount: disabledRules.length, byMode }, 'Downgraded rules restored');

  // Emit persistent in-app notification (billing service already has notificationsService)
  await this.notificationsService.notify({
    orgId,
    category: 'billing',
    title: `${disabledRules.length} rules restored after upgrade`,
    body: `Your rules have been restored: ${Object.entries(byMode).map(([m, c]) => `${c} → ${m}`).join(', ')}`,
    actionUrl: '/rules',
    resourceType: 'billing',
    resourceId: `restore-${orgId}`,
    severity: 'success',
    recipients: await this.recipientResolver.resolve(orgId, 'billing'),
  }).catch((err) => logger.error({ error: String(err), orgId }, 'Failed to send rule restore notification'));

  return { restoredCount: disabledRules.length, byMode };
}
```

#### 1b. Fix `rules.service.ts:restoreDowngradedRules` (manual endpoint)
**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: Same transaction pattern as above, return summary. No notification here (it's a manual admin action).

```typescript
async restoreDowngradedRules(orgId: string): Promise<{ restoredCount: number; byMode: Record<string, number> }> {
  const db = getDb();

  // No .limit() — team/business orgs can have unlimited rules.
  // The billing.service.ts version also has no limit. Both are correct:
  // restore-all must actually restore ALL downgraded rules.
  const downgradedRules = await db
    .select()
    .from(rules)
    .where(
      and(
        eq(rules.orgId, orgId),
        eq(rules.disabledByDowngrade, true),
      ),
    );

  if (downgradedRules.length === 0) return { restoredCount: 0, byMode: {} };

  const restoreGroups = new Map<string, string[]>();
  for (const rule of downgradedRules) {
    const targetMode = rule.previousMode ?? RULE_MODES.SHADOW;
    const group = restoreGroups.get(targetMode) ?? [];
    group.push(rule.id);
    restoreGroups.set(targetMode, group);
  }

  await db.transaction(async (tx) => {
    for (const [targetMode, ids] of restoreGroups) {
      await tx
        .update(rules)
        .set({
          mode: targetMode,
          enabled: true,
          disabledByDowngrade: false,
          previousMode: null,
          updatedAt: new Date(),
        })
        .where(inArray(rules.id, ids));
    }
  });

  const byMode: Record<string, number> = {};
  for (const [mode, ids] of restoreGroups) {
    byMode[mode] = ids.length;
  }

  logger.info({ orgId, restoredCount: downgradedRules.length, byMode }, 'Downgraded rules restored');
  return { restoredCount: downgradedRules.length, byMode };
}
```

#### 2. Store restore summary for frontend retrieval
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: After calling `reEnableDowngradeDisabledRules`, cache the result in Redis (TTL: 5 minutes) so the billing status endpoint can include it in its response. Key: `rules-restored:${orgId}`.

```typescript
// In handleCheckoutCompleted, handleSubscriptionUpdated, handlePaymentSucceeded:
const restoreResult = await this.reEnableDowngradeDisabledRules(orgId);
if (restoreResult.restoredCount > 0 && this.redis) {
  await this.redis.set(
    `rules-restored:${orgId}`,
    JSON.stringify(restoreResult),
    'EX', 300, // 5 minutes TTL
  ).catch(() => {});
}
```

In the billing status endpoint, check for and return the cached restore result:
```typescript
// In GET /api/billing/status handler:
let rulesRestored = null;
if (this.redis) {
  const cached = await this.redis.get(`rules-restored:${orgId}`).catch(() => null);
  if (cached) {
    rulesRestored = JSON.parse(cached);
    await this.redis.del(`rules-restored:${orgId}`).catch(() => {});
  }
}
return { ...billingStatus, rulesRestored };
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `rules.service.test.ts`: Test that `restoreDowngradedRules` calls transaction, restores all rules atomically, returns correct counts, handles empty case

#### Integration Tests:
- Verify that if a transaction fails mid-way, no rules are partially restored (mock tx to throw after first update)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- rules.service.test.ts` passes
- [ ] TypeScript compilation passes
- [ ] Return type change doesn't break callers

#### Manual Verification:
- [ ] Downgrade then upgrade a plan — all rules restore atomically
- [ ] If DB error injected, no rules are left in partial state

---

## Phase 2: Fix `upsert` Race Condition in Business Hours

### Overview
Replace the check-then-act pattern with an atomic `INSERT...ON CONFLICT DO UPDATE` using Drizzle's `.onConflictDoUpdate()`.

### Implementation:

#### 1. Atomic upsert
**File**: `apps/api/src/modules/schedules/business-hours.service.ts`
**Changes**: Replace the entire `upsert` method with a single atomic operation.

```typescript
async upsert(orgId: string, schedule: BusinessHoursSchedule) {
  const db = getDb();

  const [result] = await db
    .insert(businessHours)
    .values({ orgId, schedule, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: businessHours.orgId,
      set: { schedule, updatedAt: new Date() },
    })
    .returning();

  this.cache.delete(orgId);
  return result;
}
```

#### 2. Add logging
**File**: Same file
**Changes**: Add logger import and log upsert operations.

```typescript
import { logger } from '../../common/logger';

// In upsert method, after the operation:
logger.info({ orgId }, 'Business hours upserted');
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `business-hours.service.test.ts` (new file): Test that upsert creates when no record exists, updates when record exists, handles concurrent calls without error

#### Integration Tests:
- Simulate concurrent upsert calls — verify no duplicate key errors and final state is consistent

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- business-hours.service.test.ts` passes
- [ ] No duplicate key errors under concurrent access
- [ ] TypeScript compilation passes

#### Manual Verification:
- [ ] Save business hours from two tabs simultaneously — no error, latest write wins

---

## Phase 3: Fix Missing Error Boundary in `handleRuleExecutionCompleted`

### Overview
Add try/catch to `handleRuleExecutionCompleted` — the highest-risk event handler because it performs a DB query before sending notifications. Other handlers are out-of-scope per "What We're NOT Doing."

### Implementation:

#### 1. Add try/catch to handleRuleExecutionCompleted
**File**: `apps/api/src/modules/notifications/notification-trigger.processor.ts`
**Changes**: Wrap the handler body in try/catch with error-level logging.

```typescript
@OnEvent('rule.execution.completed', { async: true })
async handleRuleExecutionCompleted(payload: {
  ruleId: string;
  orgId: string;
  mode: string;
  conditionData?: unknown;
  conditionConfig?: Record<string, unknown> | null;
  actionResult?: Record<string, unknown>;
}) {
  try {
    if (payload.mode !== 'live') return;
    if (!payload.conditionConfig) return;
    if (payload.actionResult?.gracePeriod === true) return;

    const db = getDb();
    const [rule] = await db.select({ name: rules.name }).from(rules).where(eq(rules.id, payload.ruleId)).limit(1);
    if (!rule) return;

    const body = this.buildRuleNotificationBody(
      { name: rule.name, conditionConfig: payload.conditionConfig },
      payload.conditionData,
    );

    const suppressed = await this.suppressionService.isSuppressed(
      payload.orgId,
      'rule-success',
      payload.ruleId,
      3_600_000,
    );
    if (suppressed) return;

    await this.notificationsService.notify({
      orgId: payload.orgId,
      category: 'rule_alerts',
      title: `Rule "${rule.name}" triggered`,
      body,
      actionUrl: `/rules/${payload.ruleId}`,
      resourceType: 'rule',
      resourceId: payload.ruleId,
      severity: 'info',
      recipients: await this.recipientResolver.resolve(payload.orgId, 'rule_alerts'),
    });

    logger.info({ ruleId: payload.ruleId, orgId: payload.orgId }, 'Rule execution notification sent');
  } catch (error) {
    logger.error({ error: String(error), ruleId: payload.ruleId, orgId: payload.orgId }, 'Failed to process rule execution completed notification');
  }
}
```

#### 2. Add suppression service dependency
**File**: Same file — verify `suppressionService` is injected (it's referenced but need to confirm the constructor injection exists).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `notification-trigger.processor.test.ts`: Add test that `handleRuleExecutionCompleted` catches errors from `notify()` without throwing, verify error is logged

#### Integration Tests:
- Verify that a failing notification doesn't crash the event loop or prevent other events from processing

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- notification-trigger.processor.test.ts` passes
- [ ] No unhandled rejection when `notify()` throws

#### Manual Verification:
- [ ] Trigger a rule execution when notification service is down — no crash, error logged

---

## Phase 4: Fix `forceCheckHealth` Notification Drop

### Overview
Preserve the previous health status before clearing the cache so that `checkHealth` can detect transitions on forced checks.

### Implementation:

#### 1. Preserve previous health before clearing cache
**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Changes**: Read cached health BEFORE deleting, then pass it to `checkHealth` or store it temporarily.

```typescript
async forceCheckHealth(orgId: string, providerName: string): Promise<{ healthy: boolean; checkedAt: number }> {
  const cacheKey = `${orgId}:${providerName}`;

  // Preserve previous health state before clearing cache
  const previousHealth = await this.getCachedHealth(cacheKey);

  if (this.redis) {
    try { await this.redis.del(`health:${cacheKey}`); } catch { /* best-effort */ }
  }
  this.healthFallback.delete(cacheKey);

  return this.checkHealth(orgId, providerName, previousHealth?.healthy);
}
```

#### 2. Modify `checkHealth` to accept optional previous state override
**File**: Same file
**Changes**: Add an optional `previousHealthOverride` parameter to `checkHealth` that takes precedence over `cached?.healthy` when provided.

```typescript
async checkHealth(
  orgId: string,
  providerName: string,
  previousHealthOverride?: boolean,
): Promise<{ healthy: boolean; checkedAt: number }> {
  const cacheKey = `${orgId}:${providerName}`;
  const cached = await this.getCachedHealth(cacheKey);

  if (cached?.fresh) {
    return { healthy: cached.healthy, checkedAt: cached.checkedAt };
  }

  const wasHealthy = previousHealthOverride ?? cached?.healthy;

  // ... rest of method unchanged
}
```

#### 3. Add structured logging for health transitions
**File**: Same file
**Changes**: Add log line when a transition is detected.

```typescript
if (wasHealthy === true && !healthy) {
  log.info({ orgId, provider: providerName, transition: 'healthy→unhealthy' }, 'Integration health transition detected');
  // ... existing notification code
} else if (wasHealthy === false && healthy) {
  log.info({ orgId, provider: providerName, transition: 'unhealthy→healthy' }, 'Integration health transition detected');
  // ... existing notification code
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `integrations.service.test.ts`: Test that `forceCheckHealth` preserves previous state, detects transitions, sends notifications on state change
- **MUST UPDATE existing test** at `integrations.service.test.ts:534` ("does not trigger transition notifications") — this test asserts the BUGGY behavior. Replace it with a test that asserts transitions ARE detected during forced checks.

#### Integration Tests:
- Force check when integration is healthy→unhealthy: verify notification fires
- Force check when integration is unhealthy→healthy: verify recovery notification fires
- Force check when no change: verify no notification

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- integrations.service.test.ts` passes
- [ ] Transition detection works when cache is cleared

#### Manual Verification:
- [ ] Click "Check Now" on an integration that has changed state — notification arrives

---

## Phase 5: Schema Changes (Notification Delivery Log + Health Transitions)

### Overview
Add two new tables: `notification_delivery_log` for tracking notification sends, and `integration_health_transitions` for health change history. Also add `lastFiredAt` to the notifications system metadata.

### Implementation:

#### 1. Notification Delivery Log Schema
**File**: `packages/db/src/schema/notification-delivery-log.ts` (new)

```typescript
import { pgTable, uuid, varchar, timestamp, text, integer, index } from 'drizzle-orm/pg-core';
import { organizations } from './organizations';

export const notificationDeliveryLog = pgTable(
  'notification_delivery_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    triggerType: varchar('trigger_type', { length: 50 }).notNull(),
    category: varchar('category', { length: 50 }).notNull(),
    title: varchar('title', { length: 255 }).notNull(),
    resourceType: varchar('resource_type', { length: 50 }),
    resourceId: varchar('resource_id', { length: 255 }),
    status: varchar('status', { length: 20 }).notNull().default('sent'),
    errorMessage: text('error_message'),
    recipientCount: integer('recipient_count'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_delivery_log_org_created').on(table.orgId, table.createdAt),
    index('idx_delivery_log_org_trigger').on(table.orgId, table.triggerType, table.createdAt),
    index('idx_delivery_log_org_resource').on(table.orgId, table.resourceType, table.resourceId),
  ],
);
```

#### 2. Integration Health Transitions Schema
**File**: `packages/db/src/schema/integration-health-transitions.ts` (new)

```typescript
import { pgTable, uuid, varchar, boolean, timestamp, index } from 'drizzle-orm/pg-core';
import { organizations } from './organizations';

export const integrationHealthTransitions = pgTable(
  'integration_health_transitions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    provider: varchar('provider', { length: 50 }).notNull(),
    fromHealthy: boolean('from_healthy').notNull(),
    toHealthy: boolean('to_healthy').notNull(),
    trigger: varchar('trigger', { length: 20 }).notNull().default('automatic'),
    notificationSent: boolean('notification_sent').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_health_transitions_org_provider').on(table.orgId, table.provider, table.createdAt),
  ],
);
```

#### 3. Export from schema index
**File**: `packages/db/src/schema/index.ts`
**Changes**: Add exports for both new schemas.

```typescript
export { notificationDeliveryLog } from './notification-delivery-log';
export { integrationHealthTransitions } from './integration-health-transitions';
```

#### 4. Data retention
Both tables grow with usage. Add a cleanup note:
- `notification_delivery_log`: Retain last 90 days per org. Add a cron job (or extend the existing daily digest cron) that runs `DELETE FROM notification_delivery_log WHERE created_at < NOW() - INTERVAL '90 days'` daily.
- `integration_health_transitions`: Retain last 90 days per org. Same cleanup pattern.

These cleanup queries are fast due to the `(orgId, createdAt)` indexes. Implementation: add to the existing scheduled jobs module as a low-priority daily task.

#### 5. Generate migration
**Command**: `pnpm --filter @tinyops/db drizzle-kit generate`

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Verify schema exports are correct and types are properly inferred

### Success Criteria:

#### Automated Verification:
- [ ] `drizzle-kit generate` produces a valid migration SQL file
- [ ] Migration applies cleanly: `DATABASE_URL=... pnpm --filter @tinyops/db db:migrate`
- [ ] TypeScript compilation passes with new schema types

#### Manual Verification:
- [ ] Tables created in database with correct columns and indexes

---

## Phase 6: API Endpoints for Delivery Log, Test Notification, and Health Transitions

### Overview
Add API endpoints to serve the notification delivery log, send test notifications through the full pipeline, and retrieve health transition history.

### Implementation:

#### 1. Log notification deliveries in the processor
**File**: `apps/api/src/modules/notifications/notification-trigger.processor.ts`
**Changes**: After each successful/failed notification send, insert into `notificationDeliveryLog`.

```typescript
// After successful notify() call in each handler:
await db.insert(notificationDeliveryLog).values({
  orgId: payload.orgId,
  triggerType: 'rule_execution_completed',
  category: 'rule_alerts',
  title: `Rule "${rule.name}" triggered`,
  resourceType: 'rule',
  resourceId: payload.ruleId,
  status: 'sent',
  recipientCount: result.sent,
});
```

In the catch block:
```typescript
await db.insert(notificationDeliveryLog).values({
  orgId: payload.orgId,
  triggerType: 'rule_execution_completed',
  category: 'rule_alerts',
  title: `Rule execution notification`,
  resourceType: 'rule',
  resourceId: payload.ruleId,
  status: 'failed',
  errorMessage: String(error),
}).catch((logErr) => logger.error({ error: String(logErr), orgId: payload.orgId }, 'Failed to write notification delivery log'));
```

#### 2. Log health transitions in integrations service
**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Changes**: After detecting a transition, insert into `integrationHealthTransitions`.

```typescript
if (wasHealthy === true && !healthy) {
  await db.insert(integrationHealthTransitions).values({
    orgId,
    provider: providerName,
    fromHealthy: true,
    toHealthy: false,
    trigger: previousHealthOverride !== undefined ? 'manual' : 'automatic',
    notificationSent: true,
  }).catch((err) => log.error({ error: String(err), orgId, provider: providerName }, 'Failed to write health transition log'));
  // ... existing notification code
}
```

#### 3. Notification delivery log endpoint
**File**: `apps/api/src/modules/notifications/notifications.controller.ts`
**Changes**: Add `GET /api/notifications/delivery-log` endpoint.

```typescript
@Get('delivery-log')
async getDeliveryLog(
  @Req() req: AuthenticatedRequest,
  @Query() query: { limit?: string; offset?: string; triggerType?: string },
) {
  const { orgId } = req.user;
  const limit = Math.min(Number(query.limit) || 20, 50);
  const offset = Math.min(Number(query.offset) || 0, 200);
  const db = getDb();

  const conditions = [eq(notificationDeliveryLog.orgId, orgId)];
  if (query.triggerType) {
    conditions.push(eq(notificationDeliveryLog.triggerType, query.triggerType));
  }

  return db
    .select()
    .from(notificationDeliveryLog)
    .where(and(...conditions))
    .orderBy(desc(notificationDeliveryLog.createdAt))
    .offset(offset)
    .limit(limit);
}
```

#### 4. Send test notification endpoint
**File**: `apps/api/src/modules/notifications/notifications.controller.ts`
**Changes**: Add `POST /api/notifications/test-trigger` that fires a test notification through the full trigger pipeline.

```typescript
@Post('test-trigger')
async sendTestTrigger(
  @Req() req: AuthenticatedRequest,
  @Body() body: { category: string },
) {
  const { orgId, userId } = req.user;
  await this.triggerProcessor.processTestTrigger(orgId, userId, body.category);
  return { sent: true };
}
```

#### 4b. Define `processTestTrigger` method on processor
**File**: `apps/api/src/modules/notifications/notification-trigger.processor.ts`
**Changes**: Add method that synthesizes a test payload and processes it through the real pipeline.

```typescript
async processTestTrigger(orgId: string, userId: string, category: string): Promise<void> {
  // Frontend sends category names directly (e.g., 'rule_alerts', 'system_alerts', 'cost_guard')
  // These match the CATEGORY_LABELS keys in the notifications-tab UI.
  const validCategories = [
    'rule_alerts', 'system_alerts', 'policy_violations', 'cost_guard',
    'deploy_safety', 'integration_issues', 'billing', 'approvals',
    'pr_health', 'team_updates', 'security',
  ];

  if (!validCategories.includes(category)) {
    throw new AppException({
      code: 'VALIDATION_FAILED',
      message: `Invalid notification category: ${category}`,
      status: 400,
    });
  }

  const displayCategory = category.replace(/_/g, ' ');

  await this.notificationsService.notify({
    orgId,
    category,
    title: `[Test] ${displayCategory} notification`,
    body: 'This is a test notification to verify your notification pipeline is working.',
    actionUrl: '/settings/notifications',
    resourceType: 'test',
    resourceId: `test-${Date.now()}`,
    severity: 'info',
    recipients: [{ userId, email: '', role: 'owner' }],
  });

  const db = getDb();
  await db.insert(notificationDeliveryLog).values({
    orgId,
    triggerType: `test_${category}`,
    category,
    title: `[Test] ${displayCategory} notification`,
    resourceType: 'test',
    resourceId: `test-${Date.now()}`,
    status: 'sent',
    recipientCount: 1,
  }).catch((err) => logger.error({ error: String(err), orgId }, 'Failed to write test delivery log'));
}
```

#### 5. Health transitions endpoint
**File**: `apps/api/src/modules/integrations/integrations.controller.ts`
**Changes**: Add `GET /api/integrations/:provider/health-transitions` endpoint.

```typescript
@Get(':provider/health-transitions')
async getHealthTransitions(
  @Req() req: AuthenticatedRequest,
  @Param('provider') provider: string,
  @Query() query: { limit?: string },
) {
  const { orgId } = req.user;
  const limit = Math.min(Number(query.limit) || 10, 25);
  const db = getDb();

  return db
    .select()
    .from(integrationHealthTransitions)
    .where(
      and(
        eq(integrationHealthTransitions.orgId, orgId),
        eq(integrationHealthTransitions.provider, provider),
      ),
    )
    .orderBy(desc(integrationHealthTransitions.createdAt))
    .limit(limit);
}
```

#### 6. Update `forceCheckHealth` response to include transition info
**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Changes**: Return whether a transition occurred and notification was sent.

```typescript
async forceCheckHealth(orgId: string, providerName: string): Promise<{
  healthy: boolean;
  checkedAt: number;
  transitionDetected: boolean;
  previousStatus?: boolean;
}> {
  // ... implementation returns additional fields
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `notifications.controller.test.ts`: Test delivery-log endpoint returns correct data with org scoping
- `integrations.controller.test.ts`: Test health-transitions endpoint with org scoping

#### Integration Tests:
- Full pipeline: trigger event → notification sent → delivery log entry created
- Force check → transition detected → health transition row created

### Success Criteria:

#### Automated Verification:
- [ ] All new endpoint tests pass
- [ ] Endpoints are org-scoped (no IDOR)
- [ ] Query limits enforced (max 50)
- [ ] TypeScript compilation passes

#### Manual Verification:
- [ ] GET /api/notifications/delivery-log returns recent deliveries
- [ ] POST /api/notifications/test-trigger sends a real notification
- [ ] GET /api/integrations/github/health-transitions returns history

---

## Phase 7: Frontend — Rule Restoration Confirmation Toast

### Overview
After a plan upgrade restores rules, show a toast summarizing the restoration.

### Implementation:

#### 1. Include restore summary in billing status response
**File**: `apps/api/src/modules/billing/billing.controller.ts` (or equivalent billing status endpoint)
**Changes**: When the backend processes a subscription upgrade (via Stripe webhook `checkout.completed` or `subscription.updated`), call `restoreDowngradedRules(orgId)` and include the result in the billing status response.

Add a `rulesRestored` field to the `GET /api/billing/status` response:
```typescript
{
  plan: 'pro',
  paymentStatus: 'active',
  rulesRestored: { restoredCount: 12, byMode: { live: 5, shadow: 7 } } | null
}
```

#### 2. Show toast AND persist notification on billing status change
**File**: `apps/web/src/contexts/billing-status-context.tsx`
**Changes**: In the polling callback that detects a plan upgrade (when `billingStatus.plan` changes from a lower tier to a higher tier), check for `rulesRestored` in the response.

```typescript
// Inside the billing status poll success handler:
if (data.rulesRestored && data.rulesRestored.restoredCount > 0) {
  const modeBreakdown = Object.entries(data.rulesRestored.byMode)
    .map(([mode, count]) => `${count} → ${mode}`)
    .join(', ');

  toast.success(`${data.rulesRestored.restoredCount} rules restored`, {
    description: modeBreakdown,
    duration: 6000,
  });
}
```

The toast is ephemeral (6s), but the backend also creates a persistent in-app notification via `notificationsService.notify()` during the restore process (category: `billing`, severity: `success`). This ensures users who miss the toast can still see the restoration summary in their notification center.

#### 3. Persistent in-app notification (handled by billing service in Phase 1)
The persistent notification is already emitted inside `billing.service.ts:reEnableDowngradeDisabledRules` (Phase 1, Step 1a). No additional work needed here — the billing service already has `notificationsService` and `recipientResolver` injected.

#### 4. Update API client types
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add `rulesRestored?: { restoredCount: number; byMode: Record<string, number> } | null` to the billing status response type.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Component test: verify toast shown when `rulesRestored` present in response
- Component test: verify no toast when `restoredCount` is 0

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compilation passes
- [ ] Component tests pass

#### Manual Verification:
- [ ] Upgrade from free → paid with downgraded rules: toast appears with correct count
- [ ] Upgrade with no downgraded rules: no toast

---

## Phase 8: Frontend — Business Hours Save Confirmation

### Overview
Add optimistic save feedback: disable button on click, show "Saved" confirmation.

### Implementation:

#### 1. Update business hours editor
**File**: `apps/web/src/components/schedules/business-hours-editor.tsx`
**Changes**: Add mutation state tracking and save confirmation.

```typescript
// Use React Query mutation state:
const { mutate, isPending } = useMutation({...});

// Save button with inline confirmation:
const [showSaved, setShowSaved] = useState(false);

<div className="flex items-center gap-2">
  <Button
    onClick={() => mutate(schedule)}
    disabled={isPending || !isDirty}
  >
    {isPending ? 'Saving...' : 'Save'}
  </Button>
  {showSaved && (
    <span className="text-sm text-emerald-600 animate-in fade-in duration-200 flex items-center gap-1">
      <Check className="h-3.5 w-3.5" /> Saved
    </span>
  )}
</div>

// On success callback:
onSuccess: () => {
  setShowSaved(true);
  setTimeout(() => setShowSaved(false), 2000);
  setIsDirty(false);
},
onError: (error) => {
  toast.error('Couldn\'t save business hours. Please check your schedule and try again.', {
    description: error instanceof Error ? error.message : 'An unexpected error occurred',
  });
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Button disabled while saving
- Toast shown on success
- Button re-enabled after save completes

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compilation passes

#### Manual Verification:
- [ ] Click save: button disables, shows "Saving...", then toast appears
- [ ] Double-click: only one request sent
- [ ] Error: button re-enables, error toast shown

---

## Phase 9: Frontend — Notification Delivery Log & "Last Fired" Indicator

### Overview
Show when each notification category last fired, and provide a delivery log view.

### Implementation:

#### 1. API client method for delivery log
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add `getDeliveryLog()` and `sendTestTrigger()` methods.

```typescript
async getDeliveryLog(params?: { limit?: number; triggerType?: string }) {
  return this.get('/notifications/delivery-log', { params });
}

async sendTestTrigger(category: string) {
  return this.post('/notifications/test-trigger', { category });
}
```

#### 2. Delivery log component
**File**: `apps/web/src/components/notifications/delivery-log.tsx` (new)
**Placement**: Rendered as a collapsible section at the bottom of `apps/web/src/components/settings/notifications-tab.tsx`, under the category preferences. Section title: "Delivery History" with a disclosure triangle. Collapsed by default, so it doesn't overwhelm the settings page.

**Navigation**: Also accessible directly via `/settings/notifications#delivery-log` anchor link (the section scrolls into view and expands when this hash is present in the URL).

**Layout**: Vertical list with compact rows (48px height each):
```
┌──────────────────────────────────────────────────────────────┐
│ ● Rule "Auto-scale check" triggered     sent    2 hours ago  │
│ ● Cost guard alert: Budget exceeded      sent    4 hours ago  │
│ ✕ Rule execution notification           failed   5 hours ago  │
│                                                               │
│                    [Load more (20 more)]                       │
└──────────────────────────────────────────────────────────────┘
```

Key elements:
- List of deliveries with: status dot (green=sent, red=failed), title, status label, relative timestamp
- Filter dropdown at top: "All triggers" / specific trigger types
- Empty state: "No notifications sent yet. Triggers fire when rules execute in live mode." with subtle illustration
- Relative timestamps ("2 hours ago", "just now") using existing `formatRelative` utility
- "Load more" button that fetches the next page using offset-based pagination (offset += 20 per click, API limit stays at 20 per request, max 5 pages = 100 total entries viewable)
- Loading state: 3 skeleton rows matching the 48px height, with shimmer animation (left-to-right, 1s cycle)
- Failed entries show error message on hover (tooltip) or click (expandable row)
- Transitions: New items fade in with `200ms ease-in-out` opacity transition. Section expand/collapse uses `300ms ease-in-out` height animation via CSS `grid-template-rows: 0fr → 1fr` pattern

#### 3. "Last Fired" in notifications settings
**File**: `apps/web/src/components/settings/notifications-tab.tsx`
**Changes**: Fetch delivery log grouped by category (single query: `GET /api/notifications/delivery-log?limit=50` then group client-side by category, extracting the most recent entry per category). Display "Last fired: X ago" or "Never fired".

```typescript
// Single query to get latest per category:
const { data: deliveryLog, isLoading: logLoading } = useQuery({
  queryKey: ['delivery-log'],
  queryFn: () => apiClient.getDeliveryLog({ limit: 50 }),
  staleTime: 60_000, // refresh every 60s
});

// Derive last-fired map:
const lastFiredByCategory = useMemo(() => {
  if (!deliveryLog) return {};
  const map: Record<string, string> = {};
  for (const entry of deliveryLog) {
    if (!map[entry.category]) map[entry.category] = entry.createdAt;
  }
  return map;
}, [deliveryLog]);

// Per category row, add:
<span className="text-xs text-muted-foreground">
  {logLoading ? (
    <span className="inline-block w-20 h-3 bg-muted animate-pulse rounded" />
  ) : lastFiredByCategory[category] ? (
    `Last fired ${formatRelative(lastFiredByCategory[category])}`
  ) : (
    'Never fired'
  )}
</span>
```

#### 4. "Send Test" button per trigger type
**File**: `apps/web/src/components/settings/notifications-tab.tsx`
**Changes**: Add a "Test" button next to each category that fires a test notification through the full pipeline.

```typescript
const { mutate: sendTest, isPending: testPending } = useMutation({
  mutationFn: (category: string) => apiClient.sendTestTrigger(category),
  onSuccess: () => {
    toast.success('Test notification sent — check your notification center');
    // Invalidate delivery log query so it shows the new test entry
    queryClient.invalidateQueries({ queryKey: ['delivery-log'] });
  },
  onError: () => {
    toast.error('Failed to send test notification. Check your notification preferences — email and in-app must be enabled for this category.');
  },
});

// Per category row:
<Button
  variant="ghost"
  size="sm"
  onClick={() => sendTest(category)}
  disabled={testPending}
>
  {testPending ? 'Sending...' : 'Send Test'}
</Button>
```

**States**:
- Default: "Send Test" button (ghost style, subtle)
- Pending: "Sending..." with button disabled
- Success: Toast confirms delivery + delivery log entry appears
- Error: Toast with actionable message about checking preferences
- Cooldown: After success, disable button for 30s to prevent spam (match existing 5-minute cooldown pattern from the test notification settings)

**Coexistence with existing test section**: The existing "Test Notifications" section (line ~626 in notifications-tab) tests per-channel delivery (Email/Slack/In-App). The new per-category "Send Test" buttons test category-specific trigger pipeline. These serve different purposes — keep both, but add a one-line caption to each:
- Existing section: "Test delivery channels (email, in-app)"
- New per-category buttons: tooltip on hover: "Send a test notification for this category"

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Delivery log renders entries correctly
- Empty state shown when no entries
- "Last fired" displays relative time
- Test button calls correct endpoint

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compilation passes
- [ ] Component renders without errors

#### Manual Verification:
- [ ] Delivery log shows real notification history
- [ ] "Last fired" updates after a notification is sent
- [ ] "Send Test" fires a notification that appears in the delivery log and notification center
- [ ] Empty state shown for new orgs

---

## Phase 10: Frontend — Health Check Result Feedback & Transition History

### Overview
After clicking "Check Now," show inline result with transition info. Display health transition history on integration detail.

### Implementation:

#### 1. API client methods
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Update `forceCheckHealth` response type and add `getHealthTransitions()`.

```typescript
async forceCheckHealth(provider: string): Promise<{
  healthy: boolean;
  checkedAt: number;
  transitionDetected: boolean;
  previousStatus?: boolean;
}> {
  return this.post(`/integrations/${provider}/force-check-health`);
}

async getHealthTransitions(provider: string, limit = 10) {
  return this.get(`/integrations/${provider}/health-transitions`, { params: { limit } });
}
```

#### 2. Update health check UI
**File**: Integration health component (find the "Check Now" button)
**Changes**: After force check completes, show inline result message.

```typescript
// After mutation succeeds:
if (result.transitionDetected) {
  toast.warning(
    result.healthy
      ? `${provider} reconnected — notification sent`
      : `${provider} disconnected — notification sent`,
    { duration: 6000 },
  );
} else if (result.healthy) {
  toast.success(`Checked: ${provider} is healthy`);
} else {
  toast.error(`Still unhealthy — try reconnecting or check your ${provider} credentials`, {
    action: { label: 'Reconnect', onClick: () => navigate(`/integrations/${provider}/reconnect`) },
    duration: 8000,
  });
}
```

#### 3. Health transition history component
**File**: `apps/web/src/components/integrations/health-transition-history.tsx` (new)
**Placement**: Rendered inside the integration detail panel/card, below the current health status indicator and "Check Now" button.

**Visual format**: Vertical timeline with status dots (inspired by Vercel's deployment history):
```
┌──────────────────────────────────────────────────────────────┐
│  Health History                                               │
│                                                               │
│  ● Healthy → Unhealthy    manual check    2:34 PM today  ✓   │
│  │                                                            │
│  ● Unhealthy → Healthy    automatic       11:00 AM today ✓   │
│  │                                                            │
│  ● Healthy → Unhealthy    automatic       Yesterday 4 PM  ✓  │
│                                                               │
│  ✓ = notification sent                                        │
└──────────────────────────────────────────────────────────────┘
```

Key elements:
- Vertical timeline with connecting line between dots (1px border-left, muted color)
- Status dot: green for healthy→unhealthy recovery, red for healthy→unhealthy degradation
- Each row: transition direction, trigger type badge ("manual" | "automatic"), relative timestamp, notification-sent checkmark
- Max 10 entries, "Show more" link if more exist
- Empty state: "No health transitions recorded. Transitions are logged when integration status changes." (muted text, centered)
- Loading state: 3 skeleton rows matching timeline layout (shimmer animation)
- Accessible: `aria-label` on each transition describing the change in plain text

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Transition message shown correctly for healthy→unhealthy
- Transition message shown correctly for unhealthy→healthy
- "No change" message shown when no transition
- History component renders entries

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compilation passes
- [ ] Component renders without errors

#### Manual Verification:
- [ ] Click "Check Now" when healthy: see "Checked: Healthy (no change)"
- [ ] Click "Check Now" when transition occurs: see transition message + notification sent
- [ ] Transition history shows correct timeline with timestamps

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary of test files:

| Phase | Test File | Type |
|-------|-----------|------|
| 1 | `apps/api/src/modules/rules/rules.service.test.ts` | Unit (extend existing) |
| 2 | `apps/api/src/modules/schedules/business-hours.service.test.ts` | Unit (new) |
| 3 | `apps/api/src/modules/notifications/notification-trigger.processor.test.ts` | Unit (extend existing) |
| 4 | `apps/api/src/modules/integrations/integrations.service.test.ts` | Unit (extend existing) |
| 5 | Schema type verification | Compilation |
| 6 | Controller tests for new endpoints | Unit (extend existing) |
| 7-10 | Frontend component tests | Unit |

## Accessibility Requirements

All new UI components must meet WCAG 2.1 AA:

- **Toasts (Phases 7, 8, 10)**: sonner already uses `aria-live="polite"` regions. No additional work needed — confirm toast messages are descriptive (not just "Saved" but "Business hours saved").
- **Delivery log (Phase 9)**: Table rows must be keyboard-navigable (`tabIndex={0}` on expandable rows), filter dropdown accessible via keyboard, loading skeletons use `aria-busy="true"`.
- **Health transition history (Phase 10)**: Timeline uses `role="list"` with `role="listitem"` for each entry. Each item has an `aria-label` describing the full transition: "Integration changed from healthy to unhealthy via manual check at 2:34 PM, notification sent."
- **"Send Test" and "Check Now" buttons**: Must announce result to screen readers. Wrap result toasts in an `aria-live="polite"` container (sonner handles this).
- **Status dots**: Never rely solely on color. Green/red dots must also have text labels ("sent" / "failed") visible beside them for colorblind users.
- **Focus management**: After "Check Now" completes, focus remains on the button (no focus steal). After "Send Test" completes, focus remains on the button.

## Performance Considerations

- **Delivery log inserts**: Fire-and-forget with `.catch((err) => logger.error(...))` — never block the notification pipeline for logging, but always log failures per QR-009
- **Health transition inserts**: Same pattern — best-effort with error logging, never delay the health check response
- **Delivery log queries**: Indexed on `(orgId, createdAt)` — fast for recent entries with limit
- **Health transition queries**: Indexed on `(orgId, provider, createdAt)` — fast for per-integration lookup
- **No N+1 queries**: "Last fired" per category uses a single query grouped by trigger type, not per-category queries

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | Phase 1: loop updates wrapped in transaction (atomic batch) |
| QR-002: All queries must have limits | Yes | Phase 6: all new endpoints enforce limit (max 50) |
| QR-003: No raw parseInt | Yes | Phase 6: uses `Number(query.limit) \|\| 20` with Math.min cap |
| QR-004: JSONB typed access | No | No new JSONB access |
| QR-005: Rate limiting fail-closed | No | No new public endpoints |
| QR-006: Dedup respects TTL | No | Using existing suppression service |
| QR-007: Token validation format | No | No token changes |
| QR-008: Public endpoints rate limited | No | All endpoints behind JwtGuard |
| QR-009: Fire-and-forget has error logging | Yes | Phase 3: try/catch with logger.error. Phase 6: all .catch() blocks include logger.error with context |
| QR-010: Loops/waits have timeouts | No | No new loops/waits |
| QR-011: Commit must not precede fallible side-effects | Yes | Phase 1: transaction ensures atomicity. Phase 4: cache cleared after preserving state |
| QR-012: No hardcoded string literals | Yes | Using existing constants (RULE_MODES, categories from existing patterns) |
| QR-013: Centralized config | Yes | Using existing appConfig pattern |
| QR-014: No conflated states | Yes | Delivery log has explicit 'sent'/'failed' status |
| QR-015: Bulk-load before loop | No | No per-iteration loading introduced |

## Migration Notes

- Two new tables (`notification_delivery_log`, `integration_health_transitions`) — additive only, no existing data affected
- No destructive changes to existing tables
- Migration generated via `drizzle-kit generate`, applied via `db:migrate`
- Rollback: drop both tables (no data dependencies from existing system)

## References

- Original issue: GitHub #366
- Quality rules: `docs/context/quality-rules.md`
- Audit baseline: `docs/context/audit-baseline.md`
- Transaction pattern: `apps/api/src/modules/rules/rules.service.ts:718-785`
- Upsert pattern (Drizzle): `onConflictDoUpdate()` with `target` on unique column
- Test pattern: `apps/api/src/modules/notifications/notification-trigger.processor.test.ts`
- Toast library: `sonner` (imported as `import { toast } from 'sonner'`)
- Schema exports: `packages/db/src/schema/index.ts`
