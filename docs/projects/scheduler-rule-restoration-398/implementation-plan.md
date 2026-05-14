## AI Context Summary

- **Purpose**: Fix silent scheduler de-sync on plan upgrade/downgrade — rules appear active but never fire
- **Use When**: Implementing issue #398, or reviewing any code that transitions rule mode/enabled state
- **Key Components**: BillingService, RulesService, SchedulerService, rule-health-indicator, rules page, billing-status-context, ops-health-strip, rule-restoration-card
- **Critical Dependencies**: BullMQ queue (`scheduler-retries`), SchedulerService, Redis polling, Drizzle ORM
- **Common Patterns**: `setMode()` register/remove pattern, `activatePack()` bulk registration with per-rule retry, `scheduleRetryRegistration` for fault tolerance
- **Related Files**: `docs/context/quality-rules.md`, `apps/api/src/modules/rules/rules.service.ts`, `apps/api/src/modules/billing/billing.service.ts`

# Issue #398: Restored Rules Not Re-registered with Scheduler After Plan Upgrade

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phase 2 and Phase 5

## Overview

When users upgrade their plan, `reEnableDowngradeDisabledRules` (billing.service.ts:710-773) and `restoreDowngradedRules` (rules.service.ts:723-768) re-enable rules in the database but never call `scheduler.registerRule()` to create BullMQ jobs. Rules appear "active" in the UI but silently never execute. Symmetrically, `prioritizeForDowngrade` and `handleSubscriptionDeleted` disable rules without calling `scheduler.removeRuleJob()`, leaving orphaned BullMQ jobs.

This is a P1 revenue-impacting bug: users pay to upgrade and see "Live" rules that do nothing.

## Current State Analysis

### Key Discoveries:

- **`setMode()` (rules.service.ts:282-344)** — Correctly calls `scheduler.registerRule()` on enable and `scheduler.removeRuleJob()` on disable, with `updateSchedulerStatus('registration_failed')` + `scheduleRetryRegistration()` fallback on failure
- **`activatePack()` (rules.service.ts:497-508)** — Correctly loops created rules and registers non-webhook rules with per-rule error handling
- **`deactivatePack()` (rules.service.ts:513-536)** — Correctly removes scheduler jobs for each deleted rule
- **`restoreDowngradedRules()` (rules.service.ts:723-768)** — BUG: Only updates DB, never touches scheduler
- **`reEnableDowngradeDisabledRules()` (billing.service.ts:710-773)** — BUG: Only updates DB, never touches scheduler. Only selects `{ id, previousMode }` — missing `triggerConfig` needed for registration
- **`handleSubscriptionDeleted()` (billing.service.ts:449-500)** — BUG: Disables rules in DB without calling `scheduler.removeRuleJob()`
- **`prioritizeForDowngrade()` (rules.service.ts:626+)** — BUG: Same issue — disables without removing scheduler jobs
- **BillingService constructor** — Does NOT inject `SchedulerService` or `RulesService` (billing.service.ts:68-74)
- **BillingModule** — Does NOT import `RulesModule` or `SchedulerModule` (billing.module.ts:12-22)
- **Rules list page** (rules/page.tsx:890-903) — Scheduler badges only show for `triggerType === 'schedule'`, missing `poll` type
- **`computeHealth()`** (rule-health-indicator.tsx:15-24) — Does NOT check `schedulerStatus`
- **OpsHealth endpoint** (system-health.controller.ts:78-84) — Only counts `registration_failed`, not `pending_registration`

## What We're NOT Doing

- Changing the `setMode()` pattern (it already works correctly)
- Adding a standalone reconciliation/healing cron (the `auditBrokenRules` startup job already exists)
- Redesigning the billing plan architecture
- Adding new API endpoints (the existing `POST /api/billing/restore-rules` is sufficient)
- Redesigning the rule detail page

## Implementation Approach

**Strategy**: Delegate scheduler operations from `BillingService` to `RulesService` (which already has `SchedulerService` injected), avoiding circular dependency issues. Add a new `registerRestoredRules()` method to `RulesService` that mirrors `activatePack()`'s pattern.

**Architecture decision**: Rather than injecting `SchedulerService` into `BillingService` (which would require also importing `SchedulerModule` and fetching `triggerConfig` in the billing layer), we inject `RulesService` into `BillingService`. This keeps scheduler logic in one place and avoids data fetching duplication.

---

## Phase 1: Backend — Scheduler Registration on Restore

### Overview
Add scheduler registration to both restoration paths and scheduler de-registration to both downgrade paths.

### Implementation:

#### 1. Add `registerRestoredRules()` to RulesService
**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: New public method after `restoreDowngradedRules`. Follows `activatePack()` pattern with per-rule error handling.

```typescript
async registerRestoredRules(ruleIds: string[]): Promise<{ registered: number; failed: Array<{ id: string; name: string }> }> {
  if (ruleIds.length === 0) return { registered: 0, failed: [] };

  const db = getDb();
  const rulesToRegister = await db
    .select({ id: rules.id, name: rules.name, triggerType: rules.triggerType, triggerConfig: rules.triggerConfig, orgId: rules.orgId })
    .from(rules)
    .where(inArray(rules.id, ruleIds))
    .limit(500);

  const registered: string[] = [];
  const failed: Array<{ id: string; name: string }> = [];

  // Set pending_registration ONLY for non-webhook rules (webhooks don't use the scheduler)
  const nonWebhookIds = rulesToRegister.filter(r => r.triggerType !== 'webhook').map(r => r.id);
  if (nonWebhookIds.length > 0) {
    await db.update(rules)
      .set({ schedulerStatus: 'pending_registration', schedulerLastVerifiedAt: null })
      .where(inArray(rules.id, nonWebhookIds));
  }

  for (const rule of rulesToRegister) {
    if (rule.triggerType === 'webhook') continue; // Webhooks have no scheduler involvement — skip entirely

    // Guard against malformed triggerConfig (missing type field) — nothing to schedule
    const triggerType = (rule.triggerConfig as { type?: string })?.type;
    if (!triggerType || (triggerType !== 'schedule' && triggerType !== 'poll')) {
      logger.warn({ ruleId: rule.id, triggerConfig: rule.triggerConfig }, 'Rule has invalid triggerConfig.type — marking as registered (nothing to schedule)');
      await this.updateSchedulerStatus(rule.id, 'registered');
      registered.push(rule.id);
      continue;
    }

    try {
      await this.scheduler.registerRule({
        id: rule.id,
        trigger: rule.triggerConfig as { type: 'schedule' | 'webhook' | 'poll'; cron?: string; interval?: string },
      });
      await db.update(rules).set({
        schedulerStatus: 'registered',
        schedulerLastVerifiedAt: new Date(),
      }).where(eq(rules.id, rule.id));
      registered.push(rule.id);
    } catch (error) {
      logger.error({ error: String(error), ruleId: rule.id }, 'Failed to register restored rule with scheduler');
      await this.updateSchedulerStatus(rule.id, 'registration_failed');
      await this.scheduleRetryRegistration(
        rule.id,
        rule.orgId,
        rule.triggerConfig as { type: string; cron?: string; interval?: string },
        rule.name,
      );
      failed.push({ id: rule.id, name: rule.name });
    }
  }

  return { registered: registered.length, failed };
}
```

**Note on double-registration safety**: BullMQ's `repeat` option with `key: 'rule_${rule.id}'` is idempotent — adding a repeatable job with the same key replaces the existing one. Additionally, `registerRule` calls `removeRuleJob(oldRule)` first when an `oldRule` is provided. The `retrySchedulerRegistration` processor should check `schedulerStatus !== 'registered'` before attempting re-registration to skip rules that were already registered by a concurrent path.

#### 2. Add `removeRuleJobs()` to RulesService
**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: New public method for bulk de-registration on downgrade.

```typescript
async removeRuleJobs(ruleIds: string[]): Promise<void> {
  if (ruleIds.length === 0) return;

  const db = getDb();
  const rulesToRemove = await db
    .select({ id: rules.id, triggerType: rules.triggerType, triggerConfig: rules.triggerConfig })
    .from(rules)
    .where(inArray(rules.id, ruleIds))
    .limit(500);

  for (const rule of rulesToRemove) {
    if (rule.triggerType === 'webhook') continue;
    try {
      await this.scheduler.removeRuleJob({
        id: rule.id,
        trigger: rule.triggerConfig as { type: 'schedule' | 'webhook' | 'poll'; cron?: string; interval?: string },
      });
    } catch (error) {
      logger.error({ error: String(error), ruleId: rule.id }, 'Failed to remove rule job during downgrade (best-effort)');
    }
  }
}
```

**Note on orphaned jobs**: If the app crashes mid-cleanup, orphaned repeatable jobs may persist. These are harmless because the rule executor checks `rule.enabled` before executing. The Phase 8 audit enhancement could be extended in future to detect `mode === 'disabled'` rules with active BullMQ jobs, but this is not critical for the initial fix.

#### 3. Wire `RulesService` into `BillingService`
**File**: `apps/api/src/modules/billing/billing.module.ts`
**Changes**: Import `RulesModule`.

```typescript
import { RulesModule } from '../rules/rules.module';

@Module({
  imports: [
    BullModule.registerQueue({ name: 'payment-failure-emails' }),
    BullModule.registerQueue({ name: 'stripe-webhooks' }),
    NotificationsModule,
    WebhookModule,
    RulesModule,  // NEW
  ],
  // ...
})
```

**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Add `RulesService` to constructor.

```typescript
import { RulesService } from '../rules/rules.service';

constructor(
  @Inject('REDIS') private readonly redis: IORedis | null,
  @InjectQueue('payment-failure-emails') private readonly paymentFailureQueue: Queue,
  private readonly notificationsService: NotificationsService,
  private readonly recipientResolver: RecipientResolver,
  private readonly systemEventListener: SystemEventListener,
  private readonly rulesService: RulesService,  // NEW
) {}
```

**Circular dependency constraint**: `RulesModule` does NOT import `BillingModule` (verified by grep). This one-directional dependency is safe. If future work requires `RulesModule` to depend on `BillingModule`, use NestJS `forwardRef()` — but avoid this if possible by keeping billing logic in BillingService.

#### 4. ~~Add scheduler registration to `reEnableDowngradeDisabledRules()`~~ — SUPERSEDED BY STEP 11
**Note**: This step is superseded by Step 11 (consolidation via delegation). During implementation, skip directly to Step 11 which replaces the entire `reEnableDowngradeDisabledRules` body with a single delegation call. The expanded code below is kept for historical reference only — do NOT implement it.

<details>
<summary>Original expanded implementation (superseded)</summary>

**File**: `apps/api/src/modules/billing/billing.service.ts` (lines 710-773)
**Changes**: After DB transaction commits, call `rulesService.registerRestoredRules()`. Update return type to include failures.

```typescript
private async reEnableDowngradeDisabledRules(orgId: string): Promise<{ restoredCount: number; byMode: Record<string, number>; schedulerFailures: Array<{ id: string; name: string }> }> {
  const db = getDb();
  const disabledRules = await db
    .select({ id: rules.id, previousMode: rules.previousMode })
    .from(rules)
    .where(and(eq(rules.orgId, orgId), eq(rules.disabledByDowngrade, true)))
    .limit(500);

  if (disabledRules.length === 0) return { restoredCount: 0, byMode: {}, schedulerFailures: [] };

  const now = new Date();
  const byPreviousMode = new Map<string, string[]>();
  for (const rule of disabledRules) {
    const mode = rule.previousMode ?? RULE_MODES.SHADOW;
    const ids = byPreviousMode.get(mode) ?? [];
    ids.push(rule.id);
    byPreviousMode.set(mode, ids);
  }

  // Identify non-webhook rule IDs for scheduler status update inside transaction
  // (We only have { id, previousMode } here — triggerType is fetched later by registerRestoredRules)
  const allRuleIds = disabledRules.map(r => r.id);

  await db.transaction(async (tx) => {
    for (const [mode, ids] of byPreviousMode) {
      await tx
        .update(rules)
        .set({
          mode,
          enabled: true,
          disabledByDowngrade: false,
          previousMode: null,
          schedulerStatus: 'pending_registration',
          updatedAt: now,
        })
        .where(inArray(rules.id, ids));
    }
  });

  // Register restored rules with scheduler (after DB commit)
  // registerRestoredRules will skip the redundant pending_registration update for rules already in that state
  const schedulerResult = await this.rulesService.registerRestoredRules(allRuleIds);

  const byMode: Record<string, number> = {};
  for (const [mode, ids] of byPreviousMode) {
    byMode[mode] = ids.length;
  }

  await db.update(organizations)
    .set({ rulesRestorationFailedAt: null, updatedAt: new Date() })
    .where(eq(organizations.id, orgId));

  log.info({ orgId, restoredCount: disabledRules.length, byMode, schedulerFailures: schedulerResult.failed.length }, 'Downgraded rules restored');

  // Update notification to include scheduler failure info
  const recipients = await this.recipientResolver.resolve(orgId, 'billing');
  await this.notificationsService.notify({
    orgId,
    category: 'billing',
    title: schedulerResult.failed.length > 0
      ? `${disabledRules.length} rules restored — ${schedulerResult.failed.length} need attention`
      : `${disabledRules.length} rules restored after upgrade`,
    body: schedulerResult.failed.length > 0
      ? `Rules restored but ${schedulerResult.failed.length} could not be scheduled. They will retry automatically.`
      : `Your rules have been restored: ${Object.entries(byMode).map(([m, c]) => `${c} → ${m}`).join(', ')}`,
    actionUrl: '/rules',
    resourceType: 'billing',
    resourceId: `restore-${orgId}`,
    severity: schedulerResult.failed.length > 0 ? 'warning' : 'success',
    recipients,
    emailTemplateId: 'billing-recovery-complete',
    emailSubject: schedulerResult.failed.length > 0
      ? 'Your rules are restored — some need attention'
      : 'Welcome back! Your rules are restored',
    emailData: { restoredCount: disabledRules.length, byMode, failedCount: schedulerResult.failed.length },
    suppressionKey: `billing-recovery:${orgId}`,
    suppressionWindowMs: 6 * 60 * 60 * 1000,
  }).catch((err) => log.error({ error: String(err), orgId }, 'Failed to send rule restore notification'));

  return { restoredCount: disabledRules.length, byMode, schedulerFailures: schedulerResult.failed };
}
```

</details>

#### 5. Add scheduler de-registration to `handleSubscriptionDeleted()`
**File**: `apps/api/src/modules/billing/billing.service.ts` (lines 449-500)
**Changes**: Refactor the transaction to return both count and IDs. After the transaction, remove scheduler jobs.

The current transaction returns `excessRules.length` (a number). Refactor to return a struct:

```typescript
// Refactored transaction — returns both count and IDs
const { disabledCount, disabledRuleIds } = await db.transaction(async (tx) => {
  await tx.update(organizations).set({
    plan: 'free',
    paymentStatus: 'unpaid',
    stripeSubscriptionId: null,
    updatedAt: new Date(),
  }).where(eq(organizations.id, org.id));

  const maxRules = PLAN_LIMITS.free.maxRules;
  const activeRules = await tx.select().from(rules)
    .where(and(eq(rules.orgId, org.id), sql`${rules.mode} != ${RULE_MODES.DISABLED}`))
    .orderBy(desc(rules.createdAt))
    .limit(500);

  const excessRules = activeRules.slice(maxRules);

  if (excessRules.length > 0) {
    const now = new Date();
    const modeGroups = new Map<string, string[]>();
    for (const rule of excessRules) {
      const ids = modeGroups.get(rule.mode) ?? [];
      ids.push(rule.id);
      modeGroups.set(rule.mode, ids);
    }

    for (const [mode, ids] of modeGroups) {
      await tx
        .update(rules)
        .set({
          previousMode: mode,
          mode: RULE_MODES.DISABLED,
          enabled: false,
          disabledByDowngrade: true,
          updatedAt: now,
        })
        .where(inArray(rules.id, ids));
    }
  }

  return { disabledCount: excessRules.length, disabledRuleIds: excessRules.map(r => r.id) };
});

// After transaction: remove scheduler jobs for disabled rules (best-effort, fire-and-forget with error logging per QR-009)
if (disabledRuleIds.length > 0) {
  void this.rulesService.removeRuleJobs(disabledRuleIds)
    .catch(err => log.error({ error: String(err), orgId: org.id }, 'Failed to remove scheduler jobs during downgrade'));
}

// disabledCount still available for the notification call below
await this.sendDowngradeNotification(org, disabledCount);
```

#### 6. Update `restoreDowngradedRules()` in RulesService
**File**: `apps/api/src/modules/rules/rules.service.ts` (lines 723-768)
**Changes**: Add `.limit(500)` to the query (QR-002), set `schedulerStatus: 'pending_registration'` inside the transaction (eliminates the stale-status window), and call scheduler registration after commit.

```typescript
async restoreDowngradedRules(orgId: string): Promise<{ restoredCount: number; byMode: Record<string, number>; schedulerFailures: Array<{ id: string; name: string }> }> {
  const db = getDb();

  const downgradedRules = await db
    .select()
    .from(rules)
    .where(
      and(
        eq(rules.orgId, orgId),
        eq(rules.disabledByDowngrade, true),
      ),
    )
    .limit(500);

  if (downgradedRules.length === 0) return { restoredCount: 0, byMode: {}, schedulerFailures: [] };

  const restoreGroups = new Map<string, string[]>();
  for (const rule of downgradedRules) {
    const targetMode = rule.previousMode ?? RULE_MODES.SHADOW;
    const group = restoreGroups.get(targetMode) ?? [];
    group.push(rule.id);
    restoreGroups.set(targetMode, group);
  }

  // Identify non-webhook rules that need scheduler registration
  const nonWebhookIds = downgradedRules.filter(r => r.triggerType !== 'webhook').map(r => r.id);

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

    // Set pending_registration INSIDE the transaction to eliminate stale-status window
    if (nonWebhookIds.length > 0) {
      await tx.update(rules)
        .set({ schedulerStatus: 'pending_registration', schedulerLastVerifiedAt: null })
        .where(inArray(rules.id, nonWebhookIds));
    }
  });

  // After transaction: register with scheduler
  const ruleIds = downgradedRules.map(r => r.id);
  const schedulerResult = await this.registerRestoredRules(ruleIds);

  const byMode: Record<string, number> = {};
  for (const [mode, ids] of restoreGroups) {
    byMode[mode] = ids.length;
  }

  logger.info({ orgId, restoredCount: downgradedRules.length, byMode, schedulerFailures: schedulerResult.failed.length }, 'Downgraded rules restored');
  return { restoredCount: downgradedRules.length, byMode, schedulerFailures: schedulerResult.failed };
}
```

**Note**: Since `pending_registration` is set inside the transaction, `registerRestoredRules` should skip the redundant bulk `pending_registration` update for rules that already have that status. Add a condition: only update rules that don't already have `pending_registration`.

#### 7. Update `prioritizeForDowngrade()` in RulesService
**File**: `apps/api/src/modules/rules/rules.service.ts` (lines 626-720)
**Changes**: `prioritizeForDowngrade` is a standalone `RulesService` method (called from `RulesController`, NOT from BillingService) that manages its own internal transaction. After the transaction disables excess rules, call `removeRuleJobs()` with the disabled rule IDs.

```typescript
async prioritizeForDowngrade(orgId: string, keepIds: string[]): Promise<void> {
  const db = getDb();
  const [org] = await db
    .select({ plan: organizations.plan })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);

  const plan = (org?.plan ?? 'free') as PlanType;
  const limit = PLAN_LIMITS[plan].maxRules;

  // Declare outside transaction to capture IDs for post-transaction scheduler ops
  let disabledRuleIds: string[] = [];
  let restoredKeepIds: string[] = [];

  await db.transaction(async (tx) => {
    // Restore previously-disabled rules that are in keepIds
    const rulesToRestore = await tx
      .select()
      .from(rules)
      .where(
        and(
          eq(rules.orgId, orgId),
          eq(rules.disabledByDowngrade, true),
          inArray(rules.id, keepIds),
        ),
      )
      .limit(500);

    if (rulesToRestore.length > 0) {
      restoredKeepIds = rulesToRestore.map(r => r.id);  // Capture IDs for registration

      const restoreGroups = new Map<string, string[]>();
      for (const rule of rulesToRestore) {
        const targetMode = rule.previousMode ?? RULE_MODES.SHADOW;
        const group = restoreGroups.get(targetMode) ?? [];
        group.push(rule.id);
        restoreGroups.set(targetMode, group);
      }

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

      // Set pending_registration for non-webhook restored rules inside transaction
      const nonWebhookRestoredIds = rulesToRestore.filter(r => r.triggerType !== 'webhook').map(r => r.id);
      if (nonWebhookRestoredIds.length > 0) {
        await tx.update(rules)
          .set({ schedulerStatus: 'pending_registration', schedulerLastVerifiedAt: null })
          .where(inArray(rules.id, nonWebhookRestoredIds));
      }
    }

    // Disable excess active rules that aren't in keepIds
    const activeRules = await tx
      .select()
      .from(rules)
      .where(
        and(
          eq(rules.orgId, orgId),
          sql`${rules.mode} != ${RULE_MODES.DISABLED}`,
          not(inArray(rules.id, keepIds)),
        ),
      )
      .limit(500);

    if (activeRules.length > 0) {
      disabledRuleIds = activeRules.map(r => r.id);  // Capture IDs

      const modeGroups = new Map<string, string[]>();
      for (const rule of activeRules) {
        const group = modeGroups.get(rule.mode) ?? [];
        group.push(rule.id);
        modeGroups.set(rule.mode, group);
      }

      for (const [mode, ids] of modeGroups) {
        await tx
          .update(rules)
          .set({
            previousMode: mode,
            mode: RULE_MODES.DISABLED,
            enabled: false,
            disabledByDowngrade: true,
            updatedAt: new Date(),
          })
          .where(inArray(rules.id, ids));
      }
    }
  });

  // After transaction: register restored keepIds rules with scheduler
  if (restoredKeepIds.length > 0) {
    void this.registerRestoredRules(restoredKeepIds)
      .catch(err => logger.error({ error: String(err), orgId }, 'Failed to register restored keepIds rules during prioritizeForDowngrade'));
  }

  // After transaction: remove scheduler jobs for disabled rules (best-effort)
  if (disabledRuleIds.length > 0) {
    void this.removeRuleJobs(disabledRuleIds)
      .catch(err => logger.error({ error: String(err), orgId }, 'Failed to remove scheduler jobs during prioritizeForDowngrade'));
  }
}
```

#### 8. Update `tryRestoreRules()` return type
**File**: `apps/api/src/modules/billing/billing.service.ts` (lines 672-706)
**Changes**: Pass through `schedulerFailures` in the return type.

```typescript
private async tryRestoreRules(
  orgId: string,
  context: string,
): Promise<{ restoredCount: number; byMode: Record<string, number>; schedulerFailures: Array<{ id: string; name: string }> }> {
  try {
    return await this.reEnableDowngradeDisabledRules(orgId);
  } catch (err) {
    // ... existing error handling ...
    return { restoredCount: 0, byMode: {}, schedulerFailures: [] };
  }
}
```

#### 9. Update `retryRuleRestoration()` return type
**File**: `apps/api/src/modules/billing/billing.service.ts` (line 306)
**Changes**: Return `schedulerFailures` so the frontend can show per-rule status.

#### 10. Update billing status endpoint to include scheduler failures
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: When caching `rulesRestored` in Redis (during `handleCheckoutCompleted`), include `schedulerFailures`. Extend the Redis TTL from 300s to 600s (10 minutes) to match the proof-of-life window in Phase 5.

#### 11. Consolidate dual restoration paths
**Architecture note**: After this fix, both `restoreDowngradedRules()` (RulesService) and `reEnableDowngradeDisabledRules()` (BillingService) perform the same logical operation with slightly different implementations. Since `BillingService` now has `RulesService` injected, refactor `reEnableDowngradeDisabledRules` to delegate to `rulesService.restoreDowngradedRules(orgId)`:

```typescript
private async reEnableDowngradeDisabledRules(orgId: string): Promise<{ restoredCount: number; byMode: Record<string, number>; schedulerFailures: Array<{ id: string; name: string }> }> {
  const result = await this.rulesService.restoreDowngradedRules(orgId);

  // Always clear the restoration failure flag (even when restoredCount === 0 — indicates healthy state)
  const db = getDb();
  await db.update(organizations)
    .set({ rulesRestorationFailedAt: null, updatedAt: new Date() })
    .where(eq(organizations.id, orgId));

  // Only send notification if rules were actually restored (skip for idempotent re-calls)
  if (result.restoredCount > 0) {
    const recipients = await this.recipientResolver.resolve(orgId, 'billing');
    await this.notificationsService.notify({
      orgId,
      category: 'billing',
      title: result.schedulerFailures.length > 0
        ? `${result.restoredCount} rules restored — ${result.schedulerFailures.length} need attention`
        : `${result.restoredCount} rules restored after upgrade`,
      body: result.schedulerFailures.length > 0
        ? `Rules restored but ${result.schedulerFailures.length} could not be activated. They will retry automatically.`
        : `Your rules have been restored: ${Object.entries(result.byMode).map(([m, c]) => `${c} → ${m}`).join(', ')}`,
      actionUrl: '/rules',
      resourceType: 'billing',
      resourceId: `restore-${orgId}`,
      severity: result.schedulerFailures.length > 0 ? 'warning' : 'success',
      recipients,
      emailTemplateId: 'billing-recovery-complete',
      emailSubject: result.schedulerFailures.length > 0
        ? 'Your rules are restored — some need attention'
        : 'Welcome back! Your rules are restored',
      emailData: { restoredCount: result.restoredCount, byMode: result.byMode, failedCount: result.schedulerFailures.length },
      suppressionKey: `billing-recovery:${orgId}`,
      suppressionWindowMs: 6 * 60 * 60 * 1000,
    }).catch((err) => log.error({ error: String(err), orgId }, 'Failed to send rule restore notification'));
  }

  return result;
}
```

This eliminates the dual-path divergence risk: scheduler registration logic lives in one place (`RulesService.restoreDowngradedRules` → `registerRestoredRules`). The billing service only handles notification/org-level state.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `RulesService.registerRestoredRules()`: Verify it calls `scheduler.registerRule()` per non-webhook rule, updates `schedulerStatus` to `registered` on success, sets `registration_failed` and queues retry on failure, skips webhooks entirely
- `RulesService.removeRuleJobs()`: Verify it calls `scheduler.removeRuleJob()` per non-webhook rule, handles errors gracefully
- `BillingService.reEnableDowngradeDisabledRules()`: Verify it delegates to `rulesService.restoreDowngradedRules()`, includes `schedulerFailures` in return
- `BillingService.handleSubscriptionDeleted()`: Verify it calls `rulesService.removeRuleJobs()` after disabling excess rules
- `RulesService.prioritizeForDowngrade()`: Verify it calls `registerRestoredRules()` for keepIds rules that were previously disabled by downgrade, AND calls `removeRuleJobs()` for newly disabled rules

#### Integration Tests:
- Full upgrade flow: downgrade → disable rules → upgrade → verify rules are re-registered with scheduler
- Partial failure: mock scheduler to fail on specific rules, verify others still register and failures get retry queued

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test` passes (all existing + new tests)
- [x] TypeScript compilation succeeds (`pnpm --filter @tinyops/api tsc --noEmit`)
- [ ] No lint errors (`pnpm --filter @tinyops/api lint`)

#### Manual Verification:
- [ ] After plan upgrade, rules transition from `disabledByDowngrade` to their `previousMode` AND have `schedulerStatus: 'registered'`
- [ ] After plan downgrade, disabled rules have their BullMQ jobs removed

---

## Phase 2: Backend — OpsHealth Scheduler Status Enhancement

### Overview
Make the OpsHealth endpoint aware of `pending_registration` state (not just `registration_failed`), so the dashboard reflects in-progress registrations.

### Implementation:

#### 1. Update scheduler health query
**File**: `apps/api/src/modules/system/system-health.controller.ts` (lines 78-84)
**Changes**: Count `pending_registration` separately and factor it into the status.

```typescript
const [schedulerHealth] = await db
  .select({
    total: sql<number>`count(*)::int`,
    failed: sql<number>`count(*) filter (where ${rules.schedulerStatus} = 'registration_failed')::int`,
    pending: sql<number>`count(*) filter (where ${rules.schedulerStatus} = 'pending_registration')::int`,
  })
  .from(rules)
  .where(and(eq(rules.orgId, orgId), ne(rules.mode, 'disabled')));
```

Update the return (lines 145-150):
```typescript
scheduler: {
  status: failed > 0 ? 'failing' : pending > 0 ? 'degraded' : 'healthy',
  metric: failed > 0
    ? `${failed} failed, ${total - failed - pending} registered`
    : pending > 0
    ? `${pending} registering, ${total - pending} registered`
    : `${total - failed}/${total} registered`,
  attentionCount: failed + pending,
},
```

#### 2. Update `OpsHealthResponse` shared type
**File**: Check `@tinyops/shared` for the type definition. Ensure the shape accommodates the new `pending` count in the metric string (no type change needed if `metric` is already `string`).

**Implementation note**: The `sql` template with PostgreSQL `filter (where ...)` syntax and Drizzle column refs is an established pattern in this file (the existing query at line 81 already uses it). Verify Drizzle correctly escapes the column ref inside the `filter` clause during implementation — if it doesn't, use a subquery or `CASE WHEN` fallback.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Verify `pending_registration` rules cause scheduler status = `degraded`
- Verify metric string formats correctly for failed, pending, and healthy states

### Success Criteria:

#### Automated Verification:
- [ ] Tests pass
- [x] Type check passes

#### Manual Verification:
- [ ] When rules are in `pending_registration` state, OpsHealthStrip shows warning indicator with "X registering" metric

---

## Phase 3: Frontend — Rule Health & Status Badges

### Overview
Make the UI accurately reflect scheduler state: update `computeHealth()`, show badges for ALL trigger types (not just `schedule`), and add overdue execution detection.

### Implementation:

#### 1. Add `schedulerStatus` to `computeHealth()`
**File**: `apps/web/src/components/rules/rule-health-indicator.tsx`
**Changes**: Accept `schedulerStatus` prop and factor it into health computation.

```typescript
interface RuleHealthIndicatorProps {
  lastRunAt: string | null;
  lastStatus: string | null;
  mode: string;
  runCount: number;
  schedulerStatus?: string | null;
  triggerType?: string;
  expectedIntervalMs?: number | null;
}

export function computeHealth(props: RuleHealthIndicatorProps): HealthStatus {
  if (props.mode === 'disabled') return 'disabled';
  if (props.schedulerStatus === 'pending_registration') return 'pending';
  if (props.schedulerStatus === 'registration_failed') return 'failing';
  if (!props.lastRunAt || props.runCount === 0) return 'pending';

  const hoursSinceRun = (Date.now() - new Date(props.lastRunAt).getTime()) / (1000 * 60 * 60);

  if (props.lastStatus === 'failure' || props.lastStatus === 'timeout') return 'failing';

  // Overdue detection: if rule has an expected interval and hasn't run in 3x that interval
  if (props.expectedIntervalMs && props.triggerType !== 'webhook') {
    const expectedHours = props.expectedIntervalMs / (1000 * 60 * 60);
    if (hoursSinceRun > expectedHours * 3) return 'stale';
  }

  if (hoursSinceRun > 24) return 'stale';
  return 'healthy';
}
```

Update tooltips — use user-friendly "activation" language instead of developer "scheduler" jargon:
```typescript
pending: {
  color: 'bg-content-tertiary/40',
  label: 'Activating',
  tooltip: (lastRunAt, schedulerStatus) =>
    schedulerStatus === 'pending_registration'
      ? 'This rule is being activated. It will start running shortly.'
      : 'This rule has not evaluated yet. It will run on its next scheduled interval.',
},
failing: {
  color: 'bg-danger',
  label: 'Failing',
  tooltip: (lastRunAt, schedulerStatus) =>
    schedulerStatus === 'registration_failed'
      ? 'This rule could not be activated. It will retry automatically within a few minutes. If this persists, open the rule to retry manually.'
      : `Last evaluation failed or timed out.${lastRunAt ? ` Last run: ${formatLastRun(lastRunAt)}.` : ''} Check evaluation history below for error details.`,
},
```

**User-facing copy rules** (applies to all phases):
- Never use "scheduler," "registration," or "BullMQ" in UI copy
- Use "activating" for `pending_registration`
- Use "could not be activated" for `registration_failed`
- Use "running" or "active" for `registered`
- Always include timeline expectations: "within a few minutes," "will retry automatically"

#### 2. Expand scheduler badges to ALL trigger types
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx` (lines 890-903)
**Changes**: Remove `rule.triggerType === 'schedule'` condition. Both `schedule` and `poll` types use the scheduler.

```typescript
{rule.triggerType !== 'webhook' && rule.schedulerStatus === 'registration_failed' && !rule.disabledByDowngrade && (
  <Tooltip content="This rule could not be activated. Open to retry, or it will retry automatically within a few minutes.">
    <Badge variant="danger" className="gap-1 text-2xs" aria-label={`Rule ${rule.name} could not be activated`}>
      <AlertTriangle className="h-3 w-3" />
      Not running
    </Badge>
  </Tooltip>
)}
{rule.triggerType !== 'webhook' && rule.schedulerStatus === 'pending_registration' && !rule.disabledByDowngrade && (
  <Badge variant="warning" className="gap-1 text-2xs" role="status" aria-label={`Rule ${rule.name} is being activated`}>
    <StatusPulse status="warning" size="sm" />
    Activating
  </Badge>
)}
```

**Changes from original:**
- Guard: `!rule.disabledByDowngrade` prevents showing scheduler badges on rules that are paused by plan limit (mutually exclusive states)
- Copy: "Not running" instead of "Schedule failed"; "Activating" instead of "Registering" (no jargon)
- A11y: `aria-label` on danger badge; `role="status"` on warning badge so screen readers announce it (WCAG 1.3.3)
- Visual: Replace `Clock animate-pulse` with `StatusPulse status="warning"` for visual consistency with OpsHealthStrip and better reduced-motion support

#### 3. Pass `schedulerStatus` to `RuleHealthIndicator` wherever it's used
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx` and any rule detail pages
**Changes**: Add `schedulerStatus={rule.schedulerStatus}` prop.

**Implementation note**: The rule detail page should also display `schedulerStatus` context. When `schedulerStatus === 'registration_failed'`, show a banner: "This rule could not be activated. Check your rule configuration and trigger settings. If everything looks correct, this is a temporary issue — it will retry automatically. You can also click Retry below." This prevents users from assuming all "Not running" states are configuration errors vs temporary activation issues.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `computeHealth()`: returns `pending` when `schedulerStatus === 'pending_registration'`
- `computeHealth()`: returns `failing` when `schedulerStatus === 'registration_failed'`
- `computeHealth()`: returns `stale` when `lastRunAt` exceeds 3x expected interval
- `computeHealth()`: still returns `healthy`/`stale`/`failing` for existing cases (no regression)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web tsc --noEmit` passes
- [ ] Component unit tests pass

#### Manual Verification:
- [ ] Rules with `schedulerStatus: 'pending_registration'` show amber pulsing "Activating" badge in list view
- [ ] Rules with `schedulerStatus: 'registration_failed'` show red "Not running" badge regardless of trigger type (schedule or poll)
- [ ] Health dot reflects scheduler status correctly

---

## Phase 4: Frontend — Enhanced Restoration Card with Per-Rule Status

### Overview
Upgrade `RuleRestorationCard` to show per-rule failure details and individual retry buttons. Add restoration progress indicator.

### Implementation:

#### 1. Update API response type
**File**: `apps/web/src/lib/api-client.ts` (or wherever the `restoreRules` response type is defined)
**Changes**: Add `schedulerFailures` to the response type.

```typescript
interface RestoreRulesResponse {
  restoredCount: number;
  byMode: Record<string, number>;
  schedulerFailures: Array<{ id: string; name: string }>;
}
```

#### 2. Rewrite `RuleRestorationCard` with per-rule granularity
**File**: `apps/web/src/components/billing/rule-restoration-card.tsx`
**Changes**: Show which rules failed to schedule, with per-rule retry buttons.

```typescript
'use client';

import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { AlertTriangle, Check, RefreshCw, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StatusPulse } from '@/components/ui/status-pulse';
import { toast } from 'sonner';
import { apiClient } from '@/lib/api-client';
import { useBillingStatus } from '@/contexts/billing-status-context';
import Link from 'next/link';

interface SchedulerFailure {
  id: string;
  name: string;
  retrying?: boolean;
  resolved?: boolean;
  retryCount?: number;
}

export function RuleRestorationCard() {
  const { billingStatus, refresh } = useBillingStatus();
  const [state, setState] = useState<'idle' | 'restoring' | 'success' | 'error'>('idle');
  const [failures, setFailures] = useState<SchedulerFailure[]>([]);

  const showCard = billingStatus?.rulesRestorationFailedAt && billingStatus.paymentStatus === 'active';

  const handleRestore = async () => {
    setState('restoring');
    try {
      const result = await apiClient.restoreRules();

      // Edge case: rules already restored by another session/webhook
      if (result.restoredCount === 0 && result.schedulerFailures.length === 0) {
        setState('success');
        toast.info('All rules already active', { description: 'No restoration was needed.' });
        await refresh();
        return;
      }

      if (result.schedulerFailures.length > 0) {
        setFailures(result.schedulerFailures.map(f => ({ ...f, retrying: false, resolved: false })));
        setState('idle');
        toast.warning(`${result.restoredCount} rules restored — ${result.schedulerFailures.length} still activating`, {
          description: 'They will retry automatically within a few minutes.',
        });
      } else {
        setState('success');
        const breakdown = Object.entries(result.byMode).map(([mode, count]) => `${count} → ${mode}`).join(', ');
        toast.success(`${result.restoredCount} rules restored and active`, { description: breakdown });
        await refresh();
        setTimeout(() => setState('idle'), 3000);
      }
    } catch {
      setState('error');
      toast.error('Failed to restore rules. Please try again or contact support.');
      setTimeout(() => setState('idle'), 4000);
    }
  };

  const handleRetryOne = async (ruleId: string) => {
    setFailures(prev => prev.map(f => f.id === ruleId ? { ...f, retrying: true } : f));
    try {
      await apiClient.retryScheduler(ruleId);  // Use existing method
      setFailures(prev => prev.map(f => f.id === ruleId ? { ...f, retrying: false, resolved: true } : f));
    } catch {
      setFailures(prev => prev.map(f => f.id === ruleId ? { ...f, retrying: false, retryCount: (f.retryCount ?? 0) + 1 } : f));
      const retryCount = failures.find(f => f.id === ruleId)?.retryCount ?? 0;
      if (retryCount >= 2) {
        toast.error('This rule has failed multiple attempts to activate', {
          description: 'It will continue retrying automatically. If still inactive after 10 minutes, contact support@tinyops.cc.',
          duration: 12000,
        });
      } else {
        toast.error('Retry failed. Will retry automatically within a few minutes.');
      }
    }
  };

  const unresolvedFailures = failures.filter(f => !f.resolved);

  return (
    <AnimatePresence>
      {(showCard || unresolvedFailures.length > 0) && (
        <motion.div
          key="rule-restoration-card"
          id="rule-restoration-card"
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: 0 }}
          transition={{ duration: 0.25, ease: [0.4, 0, 0.2, 1] }}
          className="rounded-xl border border-warning/20 bg-warning/[0.03] p-6"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-warning shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="text-sm font-semibold text-content-primary">
                {unresolvedFailures.length > 0 ? 'Some rules could not be activated' : 'Rules need to be restored'}
              </p>
              <p className="text-xs text-content-tertiary mt-1">
                {unresolvedFailures.length > 0
                  ? `${unresolvedFailures.length} rule${unresolvedFailures.length > 1 ? 's are' : ' is'} not currently running. They will retry automatically within a few minutes. If this persists, contact support.`
                  : 'Some rules were paused when your plan was downgraded. Now that your plan is active again, we can restore them.'}
              </p>

              {unresolvedFailures.length > 0 && (
                <div className="mt-3 space-y-2">
                  {unresolvedFailures.map(failure => (
                    <div key={failure.id} className="flex items-center justify-between rounded-lg bg-surface-secondary px-3 py-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <StatusPulse status={failure.retrying ? 'warning' : 'critical'} size="sm" />
                        <Link href={`/rules/${failure.id}`} className="text-xs text-content-primary hover:text-accent transition-colors truncate">
                          {failure.name}
                        </Link>
                        {(failure.retryCount ?? 0) > 0 && (
                          <span className="text-2xs text-content-tertiary shrink-0">({failure.retryCount} {failure.retryCount === 1 ? 'retry' : 'retries'})</span>
                        )}
                      </div>
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => handleRetryOne(failure.id)}
                        disabled={failure.retrying}
                        className="shrink-0 ml-2 min-h-[44px] min-w-[44px] flex items-center justify-center"
                        aria-label={`Retry activation for ${failure.name}`}
                      >
                        {failure.retrying ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
                      </Button>
                    </div>
                  ))}
                </div>
              )}

              {!unresolvedFailures.length && (
                <div className="mt-3">
                  {state === 'success' ? (
                    <span className="text-xs text-success flex items-center gap-1">
                      <Check className="h-3.5 w-3.5" /> Rules restored successfully
                    </span>
                  ) : state === 'error' ? (
                    <span className="text-xs text-danger">Restoration failed. Please try again.</span>
                  ) : (
                    <Button size="sm" onClick={handleRestore} disabled={state === 'restoring'}>
                      {state === 'restoring' ? (
                        <><Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />Restoring...</>
                      ) : 'Restore rules'}
                    </Button>
                  )}
                </div>
              )}
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
```

#### 3. Use existing `retryScheduler` API client method
**File**: `apps/web/src/lib/api-client.ts`
**Note**: The method already exists as `apiClient.retryScheduler(ruleId)` (line ~1220). Use this directly in the restoration card — do NOT add a new `retryRuleScheduler` method. Update the card code to call `apiClient.retryScheduler(ruleId)` instead.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `RuleRestorationCard`: renders restore button when `rulesRestorationFailedAt` is set
- `RuleRestorationCard`: shows per-rule failure list after restore returns `schedulerFailures`
- `RuleRestorationCard`: per-rule retry button calls API and updates state on success/failure

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compilation succeeds
- [ ] Component tests pass

#### Manual Verification:
- [ ] After restore with partial scheduler failure, card shows list of failed rules with retry buttons
- [ ] Clicking retry button shows loading spinner and resolves/removes item on success
- [ ] Card dismisses when all failures are resolved

---

## Phase 5: Frontend — Billing Status Polling & Proof of Life

### Overview
Accelerate polling during active restoration. Add "proof of life" toast after first successful execution post-restore.

### Implementation:

#### 1. Add restoration-aware polling
**File**: `apps/web/src/contexts/billing-status-context.tsx`
**Changes**: Detect when restoration just happened and temporarily increase poll frequency. Use 10s interval (not 5s) to reduce server load during the period when the scheduler is also busy registering rules.

**Prerequisites**: This file already has `const router = useRouter()` (from `next/navigation`) — verify during implementation. The snippets below reference `router` for toast action callbacks.

```typescript
// Add state for restoration tracking
const [restorationActive, setRestorationActive] = useState(false);

useEffect(() => {
  if (paymentStatus) {
    let nextInterval = 300_000;
    if (paymentStatus !== 'active') nextInterval = 60_000;
    else if (restorationActive) nextInterval = 10_000; // 10s poll during restoration (balanced: fast enough for UX, light enough for server)
    setPollInterval((prev) => prev !== nextInterval ? nextInterval : prev);
  }
}, [paymentStatus, restorationActive]);

// Detect restoration start — when rulesRestored appears or rulesRestorationFailedAt clears
useEffect(() => {
  if (data?.rulesRestored && data.rulesRestored.restoredCount > 0) {
    setRestorationActive(true);
    // Stop fast polling after 2 minutes (guards against infinite 10s polling)
    const timer = setTimeout(() => setRestorationActive(false), 120_000);
    return () => clearTimeout(timer);
  }
  // Safety: if rulesRestored data disappears (Redis TTL expired), reset to avoid stuck state
  if (restorationActive && !data?.rulesRestored) {
    setRestorationActive(false);
  }
}, [data?.rulesRestored, restorationActive]);
```

#### 2. Update success toast to mention scheduler status
**File**: `apps/web/src/contexts/billing-status-context.tsx` (lines 45-55)
**Changes**: Include scheduler failure info in toast.

```typescript
useEffect(() => {
  if (data?.rulesRestored && data.rulesRestored.restoredCount > 0 && !restoredShown.current) {
    restoredShown.current = true;
    const { restoredCount, byMode, schedulerFailures } = data.rulesRestored;
    const breakdown = Object.entries(byMode).map(([mode, count]) => `${count} → ${mode}`).join(', ');

    if (schedulerFailures?.length > 0 && schedulerFailures.length === restoredCount) {
      // Total failure — all rules failed to activate
      toast.error(`Rules restored but couldn't activate`, {
        description: 'Your rules (paused during plan change) are restored but our activation service is temporarily unavailable. They will retry automatically — we\'ll notify you when they\'re running.',
        action: { label: 'View rules', onClick: () => router.push('/rules') },
        duration: 15000,
      });
    } else if (schedulerFailures?.length > 0) {
      // Partial failure — some rules still activating
      toast.warning(`${restoredCount} rules restored — ${schedulerFailures.length} still activating`, {
        description: `Rules paused during plan change are restored. ${breakdown}. ${schedulerFailures.length} will retry automatically within a few minutes.`,
        action: { label: 'View rules', onClick: () => router.push('/rules') },
        duration: 10000,
      });
    } else {
      // Full success — all rules running
      toast.success(`${restoredCount} rules restored and running`, {
        description: `Rules paused during your plan change are now active again. ${breakdown}`,
        action: { label: 'View rules', onClick: () => router.push('/rules') },
        duration: 8000,
      });
    }
  }
}, [data?.rulesRestored, router]);
```

#### 3. Add proof-of-life check with fallback
**File**: `apps/web/src/contexts/billing-status-context.tsx`
**Changes**: After restoration, track if rules have fired. When the first execution appears, show a confirmation toast. If no execution fires within the 2-minute window but all rules registered successfully, show a fallback reassurance toast.

```typescript
const proofOfLifeShown = useRef(false);

// Proof of life: first execution post-restore
useEffect(() => {
  if (restorationActive && data?.firstExecutionSinceRestore && !proofOfLifeShown.current) {
    proofOfLifeShown.current = true;
    setRestorationActive(false);
    toast.success('Your rules are back in action', {
      description: `"${data.firstExecutionSinceRestore.ruleName}" just ran. Everything is working.`,
      duration: 6000,
    });
  }
}, [restorationActive, data?.firstExecutionSinceRestore]);

// Fallback: show reassurance toast if 2-minute window expires without proof-of-life.
// Uses a dedicated setTimeout ref to ensure only ONE timer runs per restoration window,
// even if the hook re-runs. Cleanup still fires on unmount (desired) to prevent stale timers.
const fallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

useEffect(() => {
  if (restorationActive && !proofOfLifeShown.current) {
    fallbackTimerRef.current = setTimeout(() => {
      if (!proofOfLifeShown.current && data?.rulesRestored && (data.rulesRestored.schedulerFailures?.length ?? 0) === 0) {
        toast.info('Rules activated successfully', {
          description: 'Your rules are scheduled and will fire at their next interval. Check the Rules page to see upcoming run times.',
          action: { label: 'View rules', onClick: () => router.push('/rules') },
          duration: 6000,
        });
      }
    }, 120_000);
  }
  return () => {
    if (fallbackTimerRef.current) clearTimeout(fallbackTimerRef.current);
  };
}, [restorationActive, data?.rulesRestored]);
```

Note: This requires a minor backend addition — the billing status endpoint should include `firstExecutionSinceRestore` when the org recently restored rules.

#### 4. Backend: Add `firstExecutionSinceRestore` to billing status
**File**: `apps/api/src/modules/billing/billing.controller.ts` (or wherever `getBillingStatus` is implemented)
**Changes**: If `rulesRestored` was cached recently, query for the first execution after that timestamp.

**Redis TTL fix**: The `rules-restored:{orgId}` Redis key currently has a 300s (5-min) TTL. Extend it to 600s (10 minutes) in Phase 1 Step 10 so the proof-of-life window has a valid timestamp to query against. Additionally, store the restoration timestamp explicitly in the cached value (not just the result).

```typescript
// In the billing status response builder:
let firstExecutionSinceRestore: { ruleName: string } | null = null;

// rulesRestoredAt comes from the Redis cache: { restoredAt: ISO string, restoredCount, byMode, schedulerFailures }
if (rulesRestoredAt) {
  const restoredTime = new Date(rulesRestoredAt);
  const ageMs = Date.now() - restoredTime.getTime();

  // Only query within the 10-minute window AND skip if already found (cache the result)
  if (ageMs < 10 * 60 * 1000) {
    const cachedExec = this.redis ? await this.redis.get(`restore-first-exec:${orgId}`) : null;
    if (cachedExec) {
      firstExecutionSinceRestore = JSON.parse(cachedExec);
    } else {
      const [exec] = await db
        .select({ ruleName: rules.name })
        .from(executions)
        .innerJoin(rules, eq(executions.ruleId, rules.id))
        .where(and(
          eq(executions.orgId, orgId),
          eq(executions.status, 'success'),
          gte(executions.createdAt, restoredTime),
        ))
        .orderBy(executions.createdAt)
        .limit(1);
      firstExecutionSinceRestore = exec ?? null;

      // Cache the result so subsequent polls don't re-query
      if (firstExecutionSinceRestore && this.redis) {
        await this.redis.set(`restore-first-exec:${orgId}`, JSON.stringify(firstExecutionSinceRestore), 'EX', 600);
      }
    }
  }
}
```

**Key changes from original:**
- Redis TTL extended from 300s → 600s for the `rules-restored` key
- `restoredAt` timestamp stored explicitly in the cache value
- Result cached in `restore-first-exec:{orgId}` with 600s TTL to avoid re-querying once found
- Query only runs when no cached result exists (prevents 24 redundant queries during fast-poll window)

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `BillingStatusProvider`: poll interval drops to 10s when `restorationActive` is true
- `BillingStatusProvider`: restoration auto-deactivates after 2 minutes
- `BillingStatusProvider`: proof-of-life toast fires when `firstExecutionSinceRestore` appears

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compilation succeeds
- [ ] Tests pass

#### Manual Verification:
- [ ] After upgrade with rule restoration, polling visibly accelerates (network tab shows 10s interval)
- [ ] When first restored rule executes, "Your rules are back in action" toast appears
- [ ] After 2 minutes, polling returns to normal 5-minute interval

---

## Phase 6: Frontend — OpsHealthStrip Scheduler Warning

### Overview
The `OpsHealthStrip` already shows scheduler health. Ensure it reflects `pending_registration` as a `degraded` state with an appropriate metric.

### Implementation:

#### 1. Update OpsHealthStrip to link appropriately
**File**: `apps/web/src/components/dashboard/ops-health-strip.tsx` (line 18)
**Changes**: Add a `degradedHref` for the scheduler indicator. **Important**: The existing logic at line 81 (`const resolvedHref = (isFailing || isDegraded) && degradedHref ? degradedHref : href`) correctly uses `degradedHref` for BOTH states. This is wrong for the scheduler case — when failing, it should link to failed rules, not pending ones. Fix the `resolvedHref` logic:

```typescript
// Indicator definition:
{ key: 'scheduler' as const, label: 'Scheduler', href: '/rules?filter=scheduler_failed', degradedHref: '/rules?filter=scheduler_pending' },

// Fix resolvedHref logic (line 81) — use degradedHref ONLY for degraded, not failing:
// Note: Only the scheduler indicator defines a degradedHref. All other indicators (executions,
// policies, approvals, sessions) have degradedHref: undefined, so this change is a no-op for them.
const resolvedHref = isDegraded && degradedHref ? degradedHref : href;
```

#### 2. Support `scheduler_pending` and `scheduler_failed` filters in rules page
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`
**Changes**: Add filter logic for both URL params. The `scheduler_*` URL params are internal routing; the UI displays user-friendly labels ("Activating" / "Not Running") — no developer jargon is exposed to users.

Add empty states for each filter:

```typescript
// Empty state for scheduler_pending filter:
if (filter === 'scheduler_pending' && filteredRules.length === 0) {
  return (
    <div className="text-center py-12">
      <StatusPulse status="active" size="md" />
      <p className="text-sm text-content-secondary mt-3">All rules are active</p>
      <p className="text-xs text-content-tertiary mt-1">No rules are waiting to be activated. Any pending activations may have already completed.</p>
    </div>
  );
}

// Empty state for scheduler_failed filter:
if (filter === 'scheduler_failed' && filteredRules.length === 0) {
  return (
    <div className="text-center py-12">
      <StatusPulse status="active" size="md" />
      <p className="text-sm text-content-secondary mt-3">All rules running normally</p>
      <p className="text-xs text-content-tertiary mt-1">No activation issues detected. Any previous failures may have resolved automatically.</p>
    </div>
  );
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Verify scheduler indicator shows `warning` status when backend returns `degraded`
- Verify `degradedHref` is used when status is `degraded`

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript passes
- [ ] Tests pass

#### Manual Verification:
- [ ] When rules are in `pending_registration`, scheduler tile shows amber warning with "X registering" text
- [ ] Clicking the tile navigates to rules page filtered to pending rules

---

## Phase 7: Frontend — Ambient Restoration Animation

### Overview
Add a subtle "lights turning on" glow animation to rule rows as they transition from `pending_registration` to `registered` after a plan upgrade.

### Implementation:

#### 1. Track recently-registered rule IDs
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`
**Changes**: Track which rules just transitioned from pending to registered between polls.

```typescript
const prevSchedulerStatuses = useRef<Map<string, string>>(new Map());
const [recentlyRegistered, setRecentlyRegistered] = useState<Map<string, number>>(new Map());

useEffect(() => {
  if (!rules) return;
  const justRegistered = new Map<string, number>();
  let index = 0;
  for (const rule of rules) {
    const prev = prevSchedulerStatuses.current.get(rule.id);
    if (prev === 'pending_registration' && rule.schedulerStatus === 'registered') {
      justRegistered.set(rule.id, index++);
    }
    prevSchedulerStatuses.current.set(rule.id, rule.schedulerStatus ?? '');
  }
  if (justRegistered.size > 0) {
    setRecentlyRegistered(justRegistered);
    setTimeout(() => setRecentlyRegistered(new Map()), 2500);
  }
}, [rules]);
```

#### 2. Apply glow animation to rule rows
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`
**Changes**: Add a `motion.div` wrapper with a staggered green outline glow that fades out when a rule registers. Use `outline` instead of `boxShadow` to avoid layout thrashing when many rules register simultaneously.

```typescript
<motion.div
  animate={recentlyRegistered.has(rule.id)
    ? { outlineColor: ['rgba(var(--success-rgb), 0.4)', 'rgba(var(--success-rgb), 0)'] }
    : {}
  }
  style={recentlyRegistered.has(rule.id) ? { outline: '1px solid transparent', outlineOffset: '-1px', borderRadius: 'inherit' } : {}}
  transition={{ duration: 2, ease: 'easeOut', delay: (recentlyRegistered.get(rule.id) ?? 0) * 0.08 }}
  className="motion-reduce:!outline-none"
>
  {/* existing rule row content */}
</motion.div>
```

**Key improvements:**
- Uses `outline` instead of `boxShadow` — no paint/layout cost
- Staggers animations by 80ms per rule (`delay: index * 0.08`) for a cascading "wave" effect that is both more performant and more visually distinctive
- `motion-reduce:!outline-none` properly suppresses for reduced-motion users (Tailwind utility overrides framer-motion inline styles)
- Animation is purely decorative — NOT the primary feedback mechanism. Primary feedback is the status badges + proof-of-life toast. This is supplementary polish.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Verify `recentlyRegistered` set is populated when status transitions from `pending_registration` to `registered`
- Verify the set clears after 2.5s timeout

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript passes
- [ ] No a11y violations (animation is decorative, respects `motion-reduce`)

#### Manual Verification:
- [ ] After rules register post-upgrade, their rows briefly glow green and fade with staggered timing
- [ ] With `prefers-reduced-motion`, no animation plays
- [ ] The glow does not interfere with row interactivity (clicks, hover states)
- [ ] Verify `--success-rgb` CSS variable is defined as an RGB triple (e.g., `34 197 94`) not a hex value — check `globals.css` or the design system tokens

---

## Phase 8: Audit Background Job Enhancement

### Overview
Update `auditBrokenRules` to also catch rules that are `mode !== 'disabled'` but have stale `schedulerStatus: 'registered'` with no recent executions.

### Implementation:

#### 1. Expand audit query
**File**: `apps/api/src/modules/rules/rules.service.ts` (lines 35-60)
**Changes**: In addition to catching `registration_failed`, also catch rules that claim `registered` but haven't run in 3x their expected interval.

```typescript
async auditBrokenRules(): Promise<void> {
  const db = getDb();

  // Existing: find rules with registration_failed (keep original .limit(100))
  const brokenRules = await db
    .select()
    .from(rules)
    .where(
      and(
        ne(rules.mode, RULE_MODES.DISABLED),
        eq(rules.schedulerStatus, 'registration_failed'),
      ),
    )
    .limit(100);

  // NEW: find rules stuck in pending_registration for > 5 minutes (crash recovery)
  // If the app crashed between DB commit and registerRestoredRules(), rules stay in pending_registration.
  // 5-minute threshold avoids racing with active registration processes.
  const stuckPending = await db
    .select()
    .from(rules)
    .where(
      and(
        ne(rules.mode, RULE_MODES.DISABLED),
        ne(rules.triggerType, 'webhook'),
        eq(rules.schedulerStatus, 'pending_registration'),
        lt(rules.updatedAt, new Date(Date.now() - 5 * 60 * 1000)), // stuck for > 5 min
      ),
    )
    .limit(50);

  // NEW: find rules that are "registered" but haven't executed in 7 days
  // Uses 7-day threshold (not 48h) to avoid false positives on weekly/infrequent cron schedules.
  const staleRegistered = await db
    .select()
    .from(rules)
    .where(
      and(
        ne(rules.mode, RULE_MODES.DISABLED),
        ne(rules.triggerType, 'webhook'),
        eq(rules.schedulerStatus, 'registered'),
        lt(rules.lastRunAt, new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)), // 7 days without execution
      ),
    )
    .limit(50);

  // Attempt re-registration for all three groups
  for (const rule of [...brokenRules, ...stuckPending, ...staleRegistered]) {
    try {
      await this.scheduler.registerRule({
        id: rule.id,
        trigger: rule.triggerConfig as { type: 'schedule' | 'webhook' | 'poll'; cron?: string; interval?: string },
      });
      await db.update(rules).set({
        schedulerStatus: 'registered',
        schedulerLastVerifiedAt: new Date(),
      }).where(eq(rules.id, rule.id));
    } catch (error) {
      logger.error({ error: String(error), ruleId: rule.id }, 'Audit: re-registration failed');
      await this.updateSchedulerStatus(rule.id, 'registration_failed');
    }
  }

  if (brokenRules.length > 0 || stuckPending.length > 0 || staleRegistered.length > 0) {
    logger.info({ brokenCount: brokenRules.length, stuckPendingCount: stuckPending.length, staleCount: staleRegistered.length }, 'Broken rules audit complete');
  }
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Verify audit picks up rules with `schedulerStatus: 'registered'` that haven't run in 7 days
- Verify audit picks up rules stuck in `pending_registration` for > 5 minutes (crash recovery)
- Verify audit does NOT pick up rules in `pending_registration` for < 5 minutes (avoids race with active retries)
- Verify audit attempts re-registration for stale and stuck rules
- Verify audit keeps `.limit(100)` for brokenRules and `.limit(50)` for staleRegistered and stuckPending
- Verify audit sets `schedulerLastVerifiedAt` on successful re-registration

### Success Criteria:

#### Automated Verification:
- [ ] Tests pass
- [ ] No unbounded queries (both have `.limit(50)` — QR-002)

#### Manual Verification:
- [ ] On module init (after 10s delay), audit runs and re-registers stale rules

---

## Cross-Cutting Concerns

### Email Notification on Restoration (all paths)
The `billing-recovery-complete` templateId is referenced by `reEnableDowngradeDisabledRules` but **the template file does not exist in `packages/email/src/templates/`**. It must be created during this implementation.

**File to create**: `packages/email/src/templates/billing-recovery-complete.tsx`
**Register in**: `packages/email/src/index.ts` (add to `TEMPLATES` map with `from: 'transactional'`)

The consolidated implementation (Phase 1 Step 11) ensures this email fires for both automatic and manual restoration. The email includes `failedCount` so the template can differentiate full-success from partial-failure messaging.

**Template props**:
```typescript
interface BillingRecoveryCompleteProps {
  restoredCount: number;
  byMode: Record<string, number>;
  failedCount: number;
  unsubscribeUrl: string;
}
```

**Email copy requirements** (implement in `packages/email/src/templates/billing-recovery-complete.tsx`):

1. **Context for first-timers**: Always explain WHY rules were paused — e.g., "These rules were paused when your plan was downgraded. Now that you've upgraded, they've been restored."
2. **Partial failure copy**: Never say "re-enable manually" — the actual behavior is auto-retry. Use: "X rules are still activating and will retry automatically within a few minutes. No action needed unless this persists beyond 10 minutes."
3. **Escalation path for repeated failures**: If `failedCount > 0`, include: "If any rules remain inactive after 10 minutes, visit your Rules page to retry individually, or contact support@tinyops.cc for help."
4. **Success copy**: "Your rules are back! They'll fire at their next scheduled interval."
5. **CTA button**: Link to `/rules` with text "View your rules"

### Accessibility (WCAG compliance)
- All toasts use sonner's `<Toaster>` component which includes `aria-live="polite"` by default — **verify this during implementation** by inspecting the rendered DOM
- All interactive elements (retry buttons, links) have explicit `aria-label` attributes
- "Activating" badge uses `role="status"` for screen reader announcement
- All animations gated behind `motion-reduce` / `prefers-reduced-motion`
- Touch targets for retry buttons set to minimum 44x44px

### Responsive Design
- Per-rule failure list in `RuleRestorationCard`: retry buttons have `min-h-[44px] min-w-[44px]` for mobile tap targets. On screens < 640px, the row uses `flex-wrap` so the retry button appears below the rule name if space is tight
- OpsHealthStrip metric text has `truncate` class to prevent overflow on tablets
- Rule name column in failure list uses `truncate` with `min-w-0` on the flex container
- Failure row layout: `className="flex items-center justify-between flex-wrap sm:flex-nowrap ..."` ensures no horizontal scroll on small viewports

### Idempotency
- The `POST /api/billing/restore-rules` endpoint calls `reEnableDowngradeDisabledRules` which queries for `disabledByDowngrade: true`. If called twice (concurrent team members), the second call returns `{ restoredCount: 0 }` because rules are already restored. The frontend handles this with the "All rules already active" message (Phase 4).
- BullMQ repeatable jobs use `key: 'rule_${rule.id}'` which is idempotent — re-registering an already-registered rule replaces the existing job, not creates a duplicate.

---

## Testing Strategy

Tests are written alongside each phase using TDD. Key test scenarios:

1. **Happy path**: Upgrade triggers restoration → all rules register with scheduler → status updates
2. **Partial failure**: Some scheduler registrations fail → failed rules get retry queued → UI shows which failed
3. **Downgrade path**: Rules disabled → scheduler jobs removed → no orphan jobs
4. **Background audit**: Stale rules detected → re-registration attempted
5. **UI state transitions**: Badges reflect real-time scheduler status; glow animation fires on transition

## Performance Considerations

- **Scheduler registration is sequential per rule** (matching `activatePack` pattern). For orgs with 50+ rules restored simultaneously, this could take several seconds. The `pending_registration` state and polling UI handle this gracefully.
- **The `firstExecutionSinceRestore` query** runs only when restoration happened within the last 10 minutes and only on billing status poll (every 10s during restoration). Result is cached in Redis after first hit (`restore-first-exec:{orgId}`, 600s TTL) so subsequent polls skip the DB query entirely.
- **The audit job** runs once on startup (10s delay), not on a repeating cron. It processes max 200 rules (100 broken + 50 stuck-pending + 50 stale). No ongoing performance concern.
- **Polling frequency**: 10s during restoration (not 5s) — balances UX responsiveness against server load, especially since the scheduler is simultaneously busy registering rules.

## Edge Cases: Total Scheduler Failure

If ALL scheduler registrations fail (e.g., Redis down), `registerRestoredRules` returns `{ registered: 0, failed: [all rules] }`. The notification and UI messaging must differentiate:

- **Total failure** (all rules failed): "Your rules are restored but could not be activated. Our scheduler is experiencing issues. They will retry automatically — we'll notify you when they're running."
- **Partial failure** (some failed): "X rules restored and active. Y rules still activating — they will retry automatically within a few minutes."

Add this differentiation in the `reEnableDowngradeDisabledRules` notification (Phase 1 Step 11) and the billing-status-context toast (Phase 5 Step 2).

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | `registerRestoredRules` uses a loop but calls the scheduler (external service) per rule — this is intentional and cannot be batched. The DB status update per rule is a side-effect of per-rule registration result. Batch update for initial `pending_registration` state is used. |
| QR-002: All queries must have limits | Yes | All queries have explicit `.limit()`: `registerRestoredRules` (500), `removeRuleJobs` (500), `reEnableDowngradeDisabledRules` (500), `restoreDowngradedRules` (500), audit `brokenRules` (100), audit `stuckPending` (50), audit `staleRegistered` (50). No unbounded selects. |
| QR-003: No raw parseInt | No | No integer parsing added. |
| QR-004: JSONB typed access | Yes | `triggerConfig` is cast as `{ type: 'schedule' | 'webhook' | 'poll'; cron?: string; interval?: string }` — matches the established pattern throughout the file. |
| QR-005: Rate limiting fail closed | No | No rate limiting added. |
| QR-006: Dedup/idempotency TTL | No | No dedup added. |
| QR-007: Token format validation | No | No tokens. |
| QR-008: Public endpoint rate limiting | No | No public endpoints added. |
| QR-009: Fire-and-forget error logging | Yes | `removeRuleJobs` is called with `void ... .catch(err => log.error(...))` in the downgrade path. |
| QR-010: Loops must have timeouts | Yes | `registerRestoredRules` loops through a bounded set (max 200 rules per org limit). Each iteration has its own scheduler call timeout (inherits from BullMQ client timeout). |
| QR-011: DB commit before fallible side-effects | Yes | **Partial compliance — follows existing `setMode()` precedent.** DB commits first (setting `pending_registration` inside the transaction), scheduler registration follows. Acceptable deviation because: (a) `pending_registration` intermediate state is set atomically with the enable, preventing silent false-positive "registered" display, (b) BullMQ retry queued on failure with 10s delay and 2 max attempts, (c) startup audit catches any stragglers. Full saga-pattern compliance would require distributed transactions which is over-engineering for this use case. |
| QR-012: No hardcoded enum strings | Yes | Mode references use `RULE_MODES.DISABLED` etc. Scheduler status strings (`'registered'`, `'pending_registration'`, `'registration_failed'`) follow the pre-existing pattern in `setMode()`, `activatePack()`, and the rules page. **Tech debt note**: These strings should be extracted to a `SCHEDULER_STATUS` constant in `@tinyops/shared` in a future cleanup pass — not in scope for this fix. |
| QR-013: Centralized config | No | No env vars accessed. |
| QR-014: Distinct states | Yes | We use existing distinct states: `pending_registration` vs `registration_failed` vs `registered`. |
| QR-015: Bulk-load before loop | Yes | `registerRestoredRules` bulk-fetches all rules first (`inArray(rules.id, ruleIds)`), then loops. No N+1. |

## Migration Notes

No database schema changes required. All fields (`schedulerStatus`, `schedulerLastVerifiedAt`, `disabledByDowngrade`, `previousMode`) already exist in the schema.

## References

- Original issue: GitHub #398
- Correct pattern (setMode): `apps/api/src/modules/rules/rules.service.ts:282-344`
- Correct pattern (activatePack): `apps/api/src/modules/rules/rules.service.ts:497-508`
- Scheduler service: `apps/api/src/modules/scheduler/scheduler.service.ts:25-54`
- Billing restore flow: `apps/api/src/modules/billing/billing.service.ts:672-773`
- Rules page badges: `apps/web/src/app/(dashboard)/rules/page.tsx:890-903`
- Health indicator: `apps/web/src/components/rules/rule-health-indicator.tsx:15-24`
- OpsHealth endpoint: `apps/api/src/modules/system/system-health.controller.ts:74-168`
- Quality rules: `docs/context/quality-rules.md`
