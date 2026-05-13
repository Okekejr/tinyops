## AI Context Summary

- **Purpose**: Fix 4 concurrency/reliability bugs (TOCTOU race, Redis startup failure, unbounded idempotency, billing cron starvation) and add a comprehensive UX layer so users can observe system reliability
- **Use When**: Implementing issue #429 fixes — backend concurrency + frontend observability
- **Key Components**: executor.service.ts, main.ts, webhook.service.ts, executions.service.ts, billing-reconciliation.cron.ts, rule-health-indicator.tsx, webhook-delivery-log.tsx, webhook-health-widget.tsx, schedules/page.tsx, health/page.tsx, system-health.service.ts, system-alert.listener.ts
- **Critical Dependencies**: BullMQ, IORedis, Drizzle ORM transactions, @tinyops/shared types, existing health contexts
- **Common Patterns**: CAS UPDATE WHERE RETURNING (approvals.service.ts:166), raw SQL FOR UPDATE (deletion-purge.processor.ts:132), event-driven alerts (system-alert.listener.ts), usePoll contexts, StatusPulse component, DegradationBanner
- **Related Files**: docs/context/quality-rules.md, docs/context/audit-baseline.md

# Concurrency & Reliability Fixes + Observability UX (Issue #429)

## Skills To Be Used

- **manage-tests**: Phases 1-5 (unit tests for each backend fix, integration tests for health endpoints)

## Overview

Fix 4 remaining concurrency/reliability bugs from issue #429 (SIGTERM already fixed in PR #434) and implement a comprehensive UX observability layer so every backend fix is user-visible. The work spans the API backend (NestJS), shared types, and web frontend (Next.js).

## Current State Analysis

### Key Discoveries:

- **TOCTOU race** (`executor.service.ts:353-397`): Transaction at line 353 checks rule count, but the disable UPDATE at lines 388-397 happens OUTSIDE the transaction. The approvals service demonstrates CAS at line 166. The `deletion-purge.processor.ts:132` demonstrates raw SQL `FOR UPDATE` — the established pattern in this codebase.
- **Redis startup** (`main.ts:60-72`): BullMQ queue init in try/catch with warn log. If it fails, `SchedulerService` and `WebhookService` never get a queue. No reconnection, no health signal. The `SchedulerService` only holds a `Queue` reference — it does NOT have access to the raw IORedis connection.
- **Idempotency** (`webhook.service.ts:247-261`): `findByIdempotencyKey` at `executions.service.ts:76-84` queries with no time constraint. The `executions` table has `startedAt` column (indexed) that can be used for TTL. Note: the worker path in `webhook-processor.worker.ts` also calls this method — the fix covers both paths since we modify the shared `ExecutionsService.findByIdempotencyKey`.
- **Billing cron** (`billing-reconciliation.cron.ts:29-36`): Sequential Stripe calls in a for loop with no deadline guard.
- **Health system**: `SystemHealthService` tracks per-service health, `system-alert.listener.ts` handles `system.degraded`/`system.recovered` events. Frontend has `SystemHealthContext` (30s poll) and `OperationsHealthContext` (60s poll, admin-only). The `OpsHealthResponse` has a `scheduler` field of type `OpsHealthIndicator` but no explicit `schedulerConnected` boolean — we will add one.
- **Module structure**: `SystemModule` does NOT import the Scheduler module. Cross-module health signals must use events (not direct injection).
- **RuleHealthIndicator** (`rule-health-indicator.tsx:18-35`): Computes health per-rule but does NOT check global scheduler connectivity.
- **Webhook delivery log** (`webhook-delivery-log.tsx`): Already handles `duplicate` status type with UI badges.
- **Schedules page** (`schedules/page.tsx:175-199`): Shows freeze/business-hours state via `StatusPulse` in a single card pattern.

## What We're NOT Doing

- SIGTERM fix (already done in PR #434)
- Redis HA/clustering (Railway container restart is the reconnection strategy)
- Parallelizing the billing reconciliation cron (deadline guard is sufficient at current scale)
- Full `/status` public page (deferred — would require auth/role changes beyond this issue's scope; will create a GitHub issue)
- Pre-creation plan limit check with upgrade CTA (good UX improvement but separate scope — will create GitHub issue)

## Implementation Approach

**Strategy**: Fix each backend bug first (inside its transaction/guard), then add the system health event emission, then build the frontend observability layer. Each phase is independently shippable but the full value comes from all phases together.

**Key decisions:**
1. Redis failure at startup → `process.exit(1)` after a single 10s connection attempt (no retry — Railway handles restart backoff)
2. Idempotency TTL → 24-hour window via `AND started_at > ${ttlCutoff}`
3. TOCTOU → move disable UPDATE inside the existing transaction using raw SQL `FOR UPDATE` (matching codebase pattern from `deletion-purge.processor.ts`)
4. Billing cron → deadline guard with `TIMEOUTS.BILLING_RECONCILIATION_MS = 120_000` (in queue-config.ts for consistency)
5. Scheduler health → use event-based communication (not cross-module injection) since SystemModule doesn't import SchedulerModule
6. `isQueueConnected()` → track RUNTIME connection state via IORedis events (not just queue !== null)

---

## Phase 1: TOCTOU Race Fix + Plan Compliance Observability

### Overview
Move the disable UPDATE inside the transaction using raw SQL FOR UPDATE (matching codebase pattern), add improved notifications with recovery path, and surface "Paused (plan limit)" distinctly from user-disabled.

### Implementation:

#### 1. Fix the TOCTOU race
**File**: `apps/api/src/modules/engine/executor.service.ts`
**Changes**: Move lines 381-417 (the `if (!isAllowed)` block) inside the transaction. Use raw SQL `FOR UPDATE` on the rule row (matching codebase pattern in `deletion-purge.processor.ts:132`).

```typescript
// Replace the current checkRulePlanCompliance method (lines 343-421)
private async checkRulePlanCompliance(
  rule: { id: string; orgId: string; mode: string; name: string },
): Promise<boolean> {
  const db = getDb();
  const plan = await this.getOrgPlanCached(rule.orgId);
  if (!plan) return false;

  const maxRules = PLAN_LIMITS[plan].maxRules;
  if (maxRules === -1) return true;

  return db.transaction(async (tx) => {
    // Lock all active rules for this org to prevent concurrent modifications
    const activeRuleRows = await tx.execute(
      sql`SELECT id, created_by FROM ${rules}
          WHERE ${rules.orgId} = ${rule.orgId}
          AND ${rules.mode} != ${RULE_MODES.DISABLED}
          ORDER BY ${rules.createdAt} ASC
          FOR UPDATE`
    );

    const activeCount = activeRuleRows.rows.length;
    if (activeCount <= maxRules) return true;

    // First N rules (by createdAt) are allowed
    const allowedIds = new Set(
      activeRuleRows.rows.slice(0, maxRules).map((r: any) => r.id),
    );

    const isAllowed = allowedIds.has(rule.id);

    if (!isAllowed) {
      const ruleRow = activeRuleRows.rows.find((r: any) => r.id === rule.id);

      await tx
        .update(rules)
        .set({
          previousMode: rule.mode,
          mode: RULE_MODES.DISABLED,
          enabled: false,
          disabledByDowngrade: true,
          updatedAt: new Date(),
        })
        .where(eq(rules.id, rule.id));

      log.warn(
        { ruleId: rule.id, orgId: rule.orgId, plan, activeCount, maxRules },
        'Rule exceeded plan limit at execution time — auto-disabled (atomic)',
      );

      // Notification sent after transaction returns (fire-and-forget, non-critical)
      const createdBy = ruleRow?.created_by ?? null;
      setImmediate(() => {
        void this.notificationsService.notify({
          orgId: rule.orgId,
          category: 'billing',
          title: `Rule paused: ${rule.name}`,
          body: `Your ${plan} plan allows ${maxRules} active rules. You currently have ${activeCount}. This rule was paused automatically — re-enable it by upgrading or disabling another rule.`,
          actionUrl: `/rules/${rule.id}`,
          resourceType: 'rule',
          resourceId: rule.id,
          severity: 'warning',
          recipients: createdBy
            ? [{ userId: createdBy, email: '', role: 'author' }]
            : [],
          metadata: {
            enforcedAt: new Date().toISOString(),
            activeCount,
            planLimit: maxRules,
            plan,
            disabledBySystem: true,
          },
        }).catch((err) => log.error({ err }, 'Failed to notify rule author of plan-limit disable'));
      });
    }

    return isAllowed;
  });
}
```

**Why raw SQL FOR UPDATE on all active rules**: This serializes concurrent compliance checks for the same org, preventing both over-disabling (two checks each disable a different rule) and under-disabling (race allowing rules to exceed limit). The lock scope is narrow (only active rules for one org) and brief (sub-100ms transaction).

#### 2. Add `disabledBySystem` distinction to rules listing
**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: Ensure the `disabledByDowngrade` field is included in rule list responses so the frontend can distinguish system-disabled vs user-disabled.

#### 3. Update frontend rule status display (BOTH locations)
**File**: `apps/web/src/components/rules/rule-health-indicator.tsx`
**Changes**: Add a `disabledByDowngrade` prop check. Use user-friendly label "Paused" (not "Paused (plan limit)" which reads like a DB enum exposed to UI).

```typescript
export function getDisabledLabel(props: { mode: string; disabledByDowngrade?: boolean }): string {
  if (props.mode !== 'disabled') return '';
  return props.disabledByDowngrade ? 'Paused' : 'Disabled';
}

// Tooltip when disabledByDowngrade: "This rule was paused because you reached your plan limit. Upgrade or disable another rule to re-enable it."
```

**File**: `apps/web/src/app/(dashboard)/rules/page.tsx` (line 936)
**Changes**: Also update the existing "Paused (plan limit)" badge text to use the same "Paused" label with tooltip for explanation. This ensures consistency between the rule list badge and the health indicator.

#### 4. Add contextual recovery banner on rule detail page
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx` (or rule detail component)
**Changes**: When `disabledByDowngrade === true`, show a contextual banner with clear recovery actions:

```tsx
{rule.disabledByDowngrade && (
  <div className="rounded-lg border border-warning/20 bg-warning/[0.04] p-4">
    <p className="text-sm text-content-primary font-medium">
      This rule was paused because you've reached your plan limit
    </p>
    <p className="text-2xs text-content-secondary mt-1">
      Your {plan} plan allows {maxRules} active rules.
      Re-enable this rule by upgrading your plan or disabling another rule.
    </p>
    <div className="flex gap-3 mt-3">
      <Button size="sm" variant="default" href="/settings?tab=billing">
        Upgrade plan
      </Button>
      <Button size="sm" variant="ghost" href="/rules?filter=active&sort=lastRun">
        Manage active rules
      </Button>
    </div>
  </div>
)}
```

#### 5. Add re-enable button on rule detail when capacity available
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: When `disabledByDowngrade === true` AND current active rules < plan limit, show a prominent "Re-enable this rule" button with confirmation toast on success: "Rule re-enabled. It will run on its next scheduled interval."

#### 6. Update notification to include dual action links
**File**: `apps/web/src/components/notifications/notification-item.tsx`
**Changes**: When notification has `metadata.disabledBySystem`, render two links: "View rule" (existing actionUrl) and "Manage plan" (→ /settings?tab=billing).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `executor.service.spec.ts`: Test that concurrent rule creation during compliance check does NOT allow rules to remain active beyond plan limit (simulate with concurrent transactions)
- `executor.service.spec.ts`: Test that the notification includes correct `activeCount` and `planLimit` metadata
- `executor.service.spec.ts`: Test that `disabledByDowngrade` is set to `true` on the rule after atomic disable
- `executor.service.spec.ts`: Test that notification is NOT sent inside the transaction (use setImmediate)

#### Integration Tests:
- Concurrent compliance check: two rules created simultaneously where only one should be disabled — verify exactly one gets disabled (not zero, not both)

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass for atomic disable
- [ ] Linting passes (no `tinyops/no-await-in-loop` violation since this is a single transaction, not a loop)
- [ ] TypeScript compiles without errors

#### Manual Verification:
- [ ] Create rules up to plan limit, then create one more — verify the excess rule is disabled atomically
- [ ] Notification shows user-friendly language with dual action links
- [ ] Rule list shows "Paused" badge (not generic "Disabled") for system-disabled rules
- [ ] Rule detail page shows recovery banner with "Upgrade plan" and "Manage active rules" buttons
- [ ] When capacity is available, "Re-enable" button appears and works with success toast

---

## Phase 2: Redis Startup Failure → Fail-Fast + Scheduler Health Signal

### Overview
Make Redis failure at startup fatal (process.exit(1)) with a single 10s timeout (no retries — Railway handles restart backoff). Add runtime scheduler connectivity tracking via IORedis events, and surface it in the health system using event-based communication (not cross-module injection).

### Implementation:

#### 1. Make Redis failure fatal at startup (simplified — no retry)
**File**: `apps/api/src/main.ts`
**Changes**: Replace the try/catch warn-and-continue with a single connection attempt and fatal exit on failure. No retryStrategy needed — Railway's container restart policy provides exponential backoff.

```typescript
// Replace lines 60-72
if (appConfig.redisUrl) {
  try {
    const redis = new IORedis(appConfig.redisUrl, {
      maxRetriesPerRequest: null,
      connectTimeout: 10_000,
      lazyConnect: true,
    });

    await redis.connect(); // Single attempt, 10s timeout

    const rulesQueue = new Queue(QUEUE_NAMES.RULES, { connection: redis });
    const scheduler = app.get(SchedulerService);
    scheduler.setQueue(rulesQueue, redis);
    const webhookService = app.get(WebhookService);
    webhookService.setQueue(rulesQueue);
    logger.info('BullMQ scheduler connected to Redis');
  } catch (e) {
    logger.error({ error: String(e) }, 'FATAL: Failed to connect to Redis for BullMQ. Exiting to trigger container restart.');
    process.exit(1);
  }
} else {
  logger.warn('REDIS_URL not configured — scheduling features disabled');
}
```

#### 2. Track runtime connection state in SchedulerService
**File**: `apps/api/src/modules/scheduler/scheduler.service.ts`
**Changes**: 
1. Add `EventEmitter2` constructor injection (currently the service has no constructor — it's zero-dependency).
2. Accept the IORedis instance alongside the Queue in `setQueue`.
3. Listen to IORedis `close`/`ready` events to track runtime connectivity.
4. Emit infrastructure-scoped events (NOT `system.degraded` which requires `orgId`).

```typescript
import { EventEmitter2 } from '@nestjs/event-emitter';

@Injectable()
export class SchedulerService {
  private queue: Queue | null = null;
  private redisConnected = false;

  constructor(private readonly eventEmitter: EventEmitter2) {}

  setQueue(queue: Queue, redis: IORedis) {
    this.queue = queue;
    this.redisConnected = true;

    redis.on('close', () => {
      this.redisConnected = false;
      // Emit infrastructure event (global, not org-scoped)
      this.eventEmitter.emit('infra.scheduler.disconnected', {
        timestamp: new Date().toISOString(),
      });
    });

    redis.on('ready', () => {
      if (!this.redisConnected) {
        this.redisConnected = true;
        this.eventEmitter.emit('infra.scheduler.recovered', {
          timestamp: new Date().toISOString(),
        });
      }
    });
  }

  isQueueConnected(): boolean {
    return this.queue !== null && this.redisConnected;
  }
}
```

**Why a NEW event channel (`infra.*`)**: The existing `system.degraded` event requires `orgId` (used by `SystemAlertListener` to route notifications to specific org admins). A Redis disconnect is a GLOBAL infrastructure event with no specific org. Rather than hacking `orgId: '*'` or looping all orgs, we introduce `infra.scheduler.disconnected` / `infra.scheduler.recovered` — a clean separation for global infra events.

**Note**: `EventEmitterModule.forRoot()` is already registered at `app.module.ts:41`, making `EventEmitter2` globally injectable. No `SchedulerModule` import changes needed.

**Admin notification for scheduler disconnect**: The `SystemHealthService` listens to `infra.scheduler.disconnected` and emits `system.degraded` ONCE PER ACTIVE ORG (iterating the orgs that have active rules) to route notifications through the existing per-org alert system. This keeps the notification pipeline unchanged while cleanly handling the global event origin.

#### 3. Track scheduler connectivity via dedicated boolean in SystemHealthService
**File**: `apps/api/src/modules/system/system-health.service.ts`
**Changes**: Add a dedicated `private schedulerConnected = true` boolean (simpler and more deterministic than inferring from event history). Listen to the new `infra.scheduler.*` events.

```typescript
private schedulerConnected = true;

@OnEvent('infra.scheduler.disconnected')
handleSchedulerDisconnected() {
  this.schedulerConnected = false;
  // Emit org-scoped alerts to all active orgs
  void this.broadcastSchedulerAlert('degraded');
}

@OnEvent('infra.scheduler.recovered')
handleSchedulerRecovered() {
  this.schedulerConnected = true;
  void this.broadcastSchedulerAlert('recovered');
}

getSchedulerConnected(): boolean {
  return this.schedulerConnected;
}

private async broadcastSchedulerAlert(type: 'degraded' | 'recovered') {
  const db = getDb();
  const activeOrgs = await db
    .select({ id: organizations.id })
    .from(organizations)
    .limit(500);

  // Note: Sequential event emission is acceptable here — EventEmitter2.emit() is synchronous
  // and in-process (no I/O). If this were to make async calls per-org in the future,
  // refactor to Promise.allSettled() for parallelism (QR-001 adjacent).
  for (const org of activeOrgs) {
    this.eventEmitter.emit(
      type === 'degraded' ? 'system.degraded' : 'system.recovered',
      {
        orgId: org.id,
        type: 'scheduler-disconnected',
        message: type === 'degraded'
          ? 'Rule scheduler lost Redis connection — scheduling paused'
          : 'Rule scheduler reconnected — scheduling resumed',
      },
    );
  }
}
```

#### 4. Expose scheduler connectivity in ops health endpoint
**File**: `apps/api/src/modules/system/system-health.controller.ts`
**Changes**: In the ops health handler, include `schedulerConnected` from the SystemHealthService boolean.

```typescript
const schedulerConnected = this.systemHealthService.getSchedulerConnected();
// Include in OpsHealthWithWorkerResponse
```

#### 5. Update shared types
**File**: `packages/shared/src/types/system-health.ts`
**Changes**: Add `schedulerConnected: boolean` to `OpsHealthWithWorkerResponse`.

#### 6. Add alert type to system-alert.listener
**File**: `apps/api/src/modules/notifications/system-alert.listener.ts`
**Changes**: Add `'scheduler-disconnected'` to the degradation title map: `'scheduler-disconnected': 'Rule scheduler lost connection'`. Add recovery title: `'scheduler-disconnected': 'Rule scheduler reconnected'`.

#### 7. Frontend: Stack scheduler disconnect warning ABOVE existing schedules card
**File**: `apps/web/src/app/(dashboard)/schedules/page.tsx`
**Changes**: Stack the scheduler disconnect card ABOVE the existing freeze/business-hours card (not replace it). When both scheduler disconnect AND a freeze window are active, the user sees both signals. The existing card remains visible for context. Use `flex flex-col gap-3` wrapper.

```tsx
// Stacked layout — scheduler warning appears above, existing card preserved below
<div className="flex flex-col gap-3">
  {!schedulerConnected && (
    <motion.div
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      className="flex items-center gap-3 rounded-xl border border-danger/20 bg-danger/[0.03] px-5 py-3"
      role="status" aria-live="polite"
    >
      <StatusPulse status="critical" size="md" />
      <div>
        <p className="text-sm font-medium text-content-primary">Scheduler Disconnected</p>
        <p className="text-xs text-content-tertiary">
          Scheduled and polled rules are not firing. This usually resolves within 2-5 minutes.
          Webhooks received during this time are queued and will process once restored.
        </p>
        <p className="text-2xs text-content-tertiary mt-1">
          If this persists more than 10 minutes,{' '}
          <a href="mailto:support@tinyops.cc?subject=Scheduler%20Disconnect%20Persistent" className="underline">
            contact support
          </a>.
        </p>
      </div>
    </motion.div>
  )}

  {/* Existing freeze/business-hours card always visible */}
  {/* ... existing status card unchanged ... */}
</div>
```

When recovering (transition from disconnected → connected), briefly show a green "Recovered" state for 30 seconds using `AnimatePresence`:

```tsx
{justRecovered && (
  <motion.div
    initial={{ opacity: 0 }}
    animate={{ opacity: 1 }}
    exit={{ opacity: 0 }}
    className="flex items-center gap-3 rounded-xl border border-success/20 bg-success/[0.03] px-5 py-3"
    role="status" aria-live="polite"
  >
    <StatusPulse status="success" size="md" />
    <div>
      <p className="text-sm font-medium text-content-primary">Scheduler Recovered</p>
      <p className="text-xs text-content-tertiary">All scheduled rules are running normally again.</p>
    </div>
  </motion.div>
)}
```

Use the same entrance animation pattern as the existing status card (`initial={{ opacity: 0, y: 12 }}`) for smooth transition.

#### 8. Frontend: Enhance DegradationBanner with role-differentiated messaging and per-source dismiss
**File**: `apps/web/src/components/dashboard/degradation-banner.tsx`
**Changes**: 
- Model each degradation source as an independent entry with its own dismiss policy. Use an array/map: `[{ type: 'worker-down', dismissible: true }, { type: 'scheduler-disconnected', dismissible: false }]`. The banner renders the highest-priority undismissed entry.
- This prevents the non-dismissible scheduler state from blocking worker-recovery dismissal (or vice versa).
- Check `schedulerConnected` from ops health context.
- Differentiate by role:
  - **Admin/Owner**: "Rule scheduling is temporarily unavailable. [View system health →](/health)"
  - **Member**: "Some scheduled rules may be delayed. This resolves automatically."
- For scheduler disconnect (`dismissible: false`): instead of hiding entirely on dismiss, collapse to a minimal "Scheduler recovering..." strip that persists until `schedulerConnected` returns true.
- For worker-down (`dismissible: true`): retain existing dismiss-to-sessionStorage behavior.
- Use `role="status"` with `aria-live="polite"` (not `role="alert"` — scheduler disconnect is degraded, not critical emergency).

```typescript
// Degradation source model
interface DegradationSource {
  type: 'worker-down' | 'scheduler-disconnected';
  dismissible: boolean;
  active: boolean;
  message: { admin: string; member: string };
}
```

#### 8. Frontend: Add inline alert on rules list page
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`
**Changes**: When `schedulerConnected === false`, show a brief inline alert at the top of the rules list: "Rule scheduling is temporarily unavailable. Rules shown as 'Stale' will resume automatically once connectivity is restored. [View details →](/schedules)"

#### 9. Frontend: Update RuleHealthIndicator to check global scheduler state
**File**: `apps/web/src/components/rules/rule-health-indicator.tsx`
**Changes**: Accept an optional `schedulerConnected` prop. When `false`, all non-webhook rules show `'stale'` health regardless of individual status.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `main.ts` bootstrap: verify process.exit(1) is called when Redis connection fails (mock IORedis to reject)
- `scheduler.service.spec.ts`: verify `isQueueConnected()` returns false initially, true after `setQueue()`, false again after Redis `close` event, true again after Redis `ready` event
- `scheduler.service.spec.ts`: verify `infra.scheduler.disconnected` event emitted on Redis `close`
- `scheduler.service.spec.ts`: verify `infra.scheduler.recovered` event emitted on Redis `ready` (only if previously disconnected)
- `system-health.service.spec.ts`: verify `getSchedulerConnected()` returns false after `infra.scheduler.disconnected` event, true after `infra.scheduler.recovered`
- `system-health.service.spec.ts`: verify `broadcastSchedulerAlert` emits `system.degraded` per active org with correct `orgId`
- `system-health.controller.spec.ts`: verify ops health includes `schedulerConnected: false` when service reports disconnected

#### Integration Tests:
- Health endpoint returns `schedulerConnected: false` when scheduler-disconnected event is unrecovered
- DegradationBanner renders with role-appropriate message when scheduler disconnected
- Schedules page status card shows disconnect state with recovery info

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass
- [ ] TypeScript compiles (shared type change propagates correctly)
- [ ] Linting passes
- [ ] No circular dependency warnings

#### Manual Verification:
- [ ] Remove REDIS_URL from env → API exits with error log (not warn), single attempt, <10s
- [ ] Simulate Redis disconnect during runtime → `system.degraded` event fires, ops health shows `schedulerConnected: false`
- [ ] Schedules page shows "Scheduler Disconnected" card stacked above the existing freeze/business-hours card
- [ ] Recovery message shows "Scheduler Recovered" briefly then returns to normal
- [ ] DegradationBanner is non-dismissible during disconnect, with role-appropriate text
- [ ] Rules list page shows inline alert when scheduler down
- [ ] Admin receives notification when scheduler disconnects

---

## Phase 3: Idempotency TTL Fix + Webhook Delivery UX

### Overview
Add a 24-hour TTL window to the idempotency check so webhook retries after 24h are accepted as new deliveries. Update the frontend to explain dedup behavior clearly (non-technical language) and add a reprocess action with proper confirmation flow.

### Implementation:

#### 1. Add TTL to idempotency query
**File**: `apps/api/src/modules/executions/executions.service.ts`
**Changes**: Modify `findByIdempotencyKey` to only match executions within the last 24 hours. This covers BOTH the `webhook.service.ts` call site (line 248) AND the worker call site in `webhook-processor.worker.ts`.

```typescript
private static readonly IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

async findByIdempotencyKey(key: string) {
  const db = getDb();
  const ttlCutoff = new Date(Date.now() - ExecutionsService.IDEMPOTENCY_TTL_MS);
  const [execution] = await db
    .select()
    .from(executions)
    .where(
      and(
        eq(executions.idempotencyKey, key),
        sql`${executions.startedAt} > ${ttlCutoff}`,
      ),
    )
    .limit(1);
  return execution ?? null;
}
```

#### 2. Update webhook duplicate response (both paths)
**File**: `apps/api/src/modules/webhooks/webhook.service.ts`
**Changes**: Update the duplicate response body at line 256.

```typescript
return {
  statusCode: 200,
  headers: {},
  body: {
    ok: true,
    processed: false,
    reason: 'Duplicate delivery',
    dedup_window_hours: 24,
    hint: 'This request ID was seen within the last 24 hours. Retries after 24h are accepted as new deliveries.',
  },
};
```

**File**: `apps/api/src/workers/webhook-processor.worker.ts`
**Changes**: Update the worker's duplicate response to also include TTL info (ensure consistency).

#### 3. Add reprocess endpoint with explicit key format
**File**: `apps/api/src/modules/webhooks/webhook.controller.ts`
**Changes**: Add a `POST /api/webhooks/deliveries/:id/reprocess` endpoint.

```typescript
@Post('deliveries/:id/reprocess')
@Roles('owner', 'admin')
async reprocessDelivery(@Param('id') deliveryId: string, @Req() req: AuthRequest) {
  return this.webhookService.reprocessDelivery(deliveryId, req.user.orgId);
}
```

#### 4. Implement reprocess in WebhookService with explicit key format
**File**: `apps/api/src/modules/webhooks/webhook.service.ts`
**Changes**: Add `reprocessDelivery` method. Key format: `{ruleId}:reprocess:{uuid}` — guaranteed unique, prevents dedup collision.

```typescript
async reprocessDelivery(deliveryId: string, orgId: string) {
  const delivery = await this.deliveriesService.findById(deliveryId);
  if (!delivery || delivery.orgId !== orgId) {
    throw new AppException({ code: 'NOT_FOUND', message: 'Delivery not found', status: 404 });
  }

  const newIdempotencyKey = `${delivery.ruleId}:reprocess:${randomUUID()}`;
  // Re-queue with the original payload and the new key
  // ... queue the webhook job with fresh idempotency key
  return { reprocessed: true, newExecutionId: /* returned from queue */ };
}
```

#### 5. Ensure test webhook button uses unique idempotency keys
**File**: `apps/api/src/modules/webhooks/webhook.service.ts`
**Changes**: When the webhook source is `test`, use key format `test:{ruleId}:{uuid}` to never hit dedup.

#### 6. Frontend: Update delivery log duplicate display with proper UX
**File**: `apps/web/src/components/webhooks/webhook-delivery-log.tsx`
**Changes**: For `duplicate` status rows:
- Use non-technical tooltip language
- Show "Reprocess" button only for admin/owner roles
- Add confirmation interaction (click → "Confirm?" for 3s → loading → "Queued")
- Track reprocessed state to prevent double-submission
- On mobile: move reprocess button into expanded detail panel

```tsx
{delivery.status === 'duplicate' && (
  <div className="flex items-center gap-2">
    <Badge variant="default" className="opacity-60">
      <LayersIcon className="h-3 w-3 mr-1" />
      Deduplicated
    </Badge>
    <Tooltip content="Your service sent this webhook again (a retry). TinyOps recognized it as a repeat and skipped re-processing. This is expected behavior — no action needed.">
      <InfoIcon className="h-3.5 w-3.5 text-content-tertiary" />
    </Tooltip>
    {isAdminOrOwner && !delivery.reprocessedAt && (
      <ReprocessButton
        deliveryId={delivery.id}
        aria-label={`Reprocess delivery from ${formatTime(delivery.receivedAt)}`}
        onSuccess={(executionId) => {
          toast.success('Webhook reprocessed. A new execution was created.', {
            action: { label: 'View', href: `/logs?execution=${executionId}` },
          });
        }}
        onError={(err) => toast.error(`Could not reprocess: ${err.message}`)}
      />
    )}
    {delivery.reprocessedAt && (
      <Badge variant="success" className="opacity-60">Reprocessed</Badge>
    )}
  </div>
)}
```

**ReprocessButton component** (inline state machine with cancel affordance):
```tsx
// States: 'idle' | 'confirming' | 'loading' | 'done'
// idle: "Reprocess" button
// confirming: Split-button ["Confirm" | "Cancel"] (3s auto-revert fallback if abandoned)
//   - "Confirm" triggers the action
//   - "Cancel" immediately reverts to idle (explicit escape hatch for mobile misclicks)
// loading: <Loader2 className="animate-spin" />
// done: <Check /> disabled "Queued"
```

**Reprocessed state persistence**: Rather than adding a `reprocessedAt` column (which would require a schema migration), track reprocessed state by checking whether an execution exists with an idempotency key matching `{ruleId}:reprocess:*` for this delivery's original request ID. The delivery list query joins against executions to determine if a reprocess was already triggered. On the frontend, if a delivery was already reprocessed, show "Reprocessed" badge (disabled) instead of the button.

#### 7. Frontend: Replace 5th KPI with conditional "Deduped" in WebhookHealthWidget
**File**: `apps/web/src/components/dashboard/webhook-health-widget.tsx`
**Changes**: Instead of adding a 5th KPI (which breaks the grid-cols-4 rhythm), replace "Avg Intake Latency" with "Deduped" count. Move latency to a tooltip on "Accepted %". When dedup count is 0, show "0" with tooltip: "No duplicate webhooks detected in this period."

#### 8. Update webhook URL info note (non-technical language)
**File**: `apps/web/src/components/webhooks/webhook-url-display.tsx`
**Changes**: Add a small info note (non-technical, doesn't assume user controls the sender):

```tsx
<p className="text-2xs text-content-tertiary mt-2">
  TinyOps uses the X-Request-Id header (if present) to detect duplicate deliveries.
  Most webhook providers include this automatically. Retries within 24 hours are
  safely deduplicated.
</p>
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `executions.service.spec.ts`: Verify `findByIdempotencyKey` returns null for execution older than 24h with same key
- `executions.service.spec.ts`: Verify `findByIdempotencyKey` returns the execution for key within 24h
- `webhook.service.spec.ts`: Verify duplicate response includes `dedup_window_hours` and `hint`
- `webhook.service.spec.ts`: Verify test webhooks use `test:{ruleId}:{uuid}` key format (never deduped)
- `webhook.service.spec.ts`: Verify `reprocessDelivery` generates key with format `{ruleId}:reprocess:{uuid}`
- `webhook.controller.spec.ts`: Verify reprocess endpoint returns 200 for admin, 403 for member

#### Integration Tests:
- Send same webhook twice within 24h → second is deduplicated
- Send same webhook, wait (mock time > 24h), send again → second is processed
- Reprocess endpoint generates new execution with unique key — not deduped

### Success Criteria:

#### Automated Verification:
- [ ] All unit tests pass
- [ ] Integration tests pass
- [ ] Linting passes (the TTL query uses `.limit(1)` — QR-002 satisfied)
- [ ] TypeScript compiles

#### Manual Verification:
- [ ] Send webhook with same X-Request-Id twice → second shows "Deduplicated" in delivery log
- [ ] Tooltip uses non-technical language ("Your service sent this webhook again...")
- [ ] "Reprocess" button only visible to admin/owner
- [ ] Reprocess flow: click → "Confirm?" (3s) → spinner → "Queued" toast with link
- [ ] After reprocess, button shows "Reprocessed" (disabled) even after page refresh
- [ ] Test webhook button in rule detail never gets blocked by dedup
- [ ] WebhookHealthWidget shows "Deduped" in place of latency (4-col grid preserved)
- [ ] Deduped KPI with 0 count shows tooltip: "No duplicates detected"

---

## Phase 4: Billing Reconciliation Deadline + Health Visibility

### Overview
Add a deadline guard to the billing reconciliation cron, surface its status in the health system (admin-only), and ensure the health card distinguishes "partial due to deadline" from "partial due to errors."

### Implementation:

#### 1. Add TIMEOUTS constant for billing reconciliation
**File**: `apps/api/src/common/queue-config.ts`
**Changes**: Add `BILLING_RECONCILIATION_MS: 120_000` to the existing `TIMEOUTS` object (for consistency with codebase patterns).

#### 2. Add deadline guard to reconciliation cron
**File**: `apps/api/src/modules/billing/billing-reconciliation.cron.ts`
**Changes**: Add a deadline check inside the loop. Emit a typed event when deadline is reached vs when actual failures occur.

```typescript
import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { getDb, organizations } from '@tinyops/db';
import { isNotNull } from 'drizzle-orm';
import { BillingService } from './billing.service';
import { logger as rootLogger } from '../../common/logger';
import { CRON_PATTERNS, TIMEOUTS } from '../../common/queue-config';

const log = rootLogger.child({ service: 'BillingReconciliationCron' });

@Injectable()
export class BillingReconciliationCron {
  constructor(
    private readonly billingService: BillingService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  @Cron(CRON_PATTERNS.BILLING_RECONCILIATION)
  async reconcile() {
    log.info('Running daily billing reconciliation');
    const start = Date.now();

    const db = getDb();
    const orgsWithSubs = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(isNotNull(organizations.stripeSubscriptionId))
      .limit(200);

    let mismatchCount = 0;
    let failedCount = 0;
    let processedCount = 0;
    let deadlineReached = false;

    for (const org of orgsWithSubs) {
      // eslint-disable-next-line tinyops/no-await-in-loop -- Sequential Stripe calls with deadline guard (QR-010 satisfied via TIMEOUTS.BILLING_RECONCILIATION_MS)
      if (Date.now() - start > TIMEOUTS.BILLING_RECONCILIATION_MS) {
        deadlineReached = true;
        log.warn(
          { processedCount, totalOrgs: orgsWithSubs.length, elapsedMs: Date.now() - start },
          'Billing reconciliation deadline reached — remaining orgs deferred to next cycle',
        );
        break;
      }

      // eslint-disable-next-line tinyops/no-await-in-loop -- Sequential Stripe calls with deadline guard
      const result = await this.billingService.getReconciliationMismatches(org.id);
      if (result.status === 'mismatch_detected') {
        mismatchCount += result.mismatches.length;
      } else if (result.status === 'check_failed') {
        failedCount++;
      }
      processedCount++;
    }

    // Emit typed event for health system consumption
    this.eventEmitter.emit('billing.reconciliation.completed', {
      status: deadlineReached ? 'partial' : (failedCount > 0 ? 'issues' : 'complete'),
      processedCount,
      totalOrgs: orgsWithSubs.length,
      mismatchCount,
      failedCount,
      elapsedMs: Date.now() - start,
    });

    if (mismatchCount > 0 || failedCount > 0) {
      log.warn({ mismatchCount, failedCount, processedCount, totalOrgs: orgsWithSubs.length }, 'Billing reconciliation found issues');
    } else {
      log.info({ processedCount, totalOrgs: orgsWithSubs.length, elapsedMs: Date.now() - start }, 'Billing reconciliation complete');
    }
  }
}
```

#### 3. Track reconciliation status in health service
**File**: `apps/api/src/modules/system/system-health.service.ts`
**Changes**: Listen to `billing.reconciliation.completed` events and track the last result.

```typescript
private lastReconciliation: {
  status: 'complete' | 'partial' | 'issues';
  processedCount: number;
  totalOrgs: number;
  mismatchCount: number;
  failedCount: number;
  completedAt: Date;
} | null = null;

@OnEvent('billing.reconciliation.completed')
handleReconciliationCompleted(payload: {
  status: 'complete' | 'partial' | 'issues';
  processedCount: number;
  totalOrgs: number;
  mismatchCount: number;
  failedCount: number;
}) {
  this.lastReconciliation = { ...payload, completedAt: new Date() };
}

getReconciliationStatus() {
  return this.lastReconciliation;
}
```

#### 4. Update billing sync health card (admin-only visibility for degraded state)
**File**: `apps/web/src/app/(dashboard)/health/page.tsx`
**Changes**: Update the "Billing Sync" card in `buildCards()`. Distinguish:
- **"Synced"** (green) — `status === 'complete'`
- **"Syncing (batched)"** (amber) — `status === 'partial'` with note: "Reconciliation is processing in batches. Remaining accounts sync next cycle (within 24h). Your billing is not affected."
- **"Sync issues"** (red) — `status === 'issues'` with `failedCount` shown

Only show the partial/degraded state to admin/owner roles. Regular users always see the last-known healthy status.

#### 5. Add proactive alert for missed rule schedules
**File**: `apps/api/src/modules/system/system-health.service.ts`
**Changes**: When computing ops health for scheduler, check if any rules have missed their expected interval by >3x. If so, emit `system.degraded` with type `rule-schedule-missed`. Include per-org scope in the event payload.

### Known Limitation (documented, not fixed):
The billing cron queries orgs with no explicit ordering. If the same orgs are always processed first and Stripe is consistently slow, orgs near the end of the list may be repeatedly deferred. This is acceptable at current scale (<200 orgs with subscriptions). A cursor-based resumption mechanism is out of scope but documented for future enhancement.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `billing-reconciliation.cron.spec.ts`: Verify loop exits after TIMEOUTS.BILLING_RECONCILIATION_MS
- `billing-reconciliation.cron.spec.ts`: Verify event emitted with status 'partial' when deadline reached
- `billing-reconciliation.cron.spec.ts`: Verify event emitted with status 'issues' when failures occur
- `billing-reconciliation.cron.spec.ts`: Verify all orgs processed when under deadline (status 'complete')
- `system-health.service.spec.ts`: Verify reconciliation status is tracked from event

#### Integration Tests:
- Mock slow billing service (>120s per call), verify cron exits after 2 minutes
- Health endpoint reports reconciliation status correctly for each state

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass
- [ ] ESLint: disable comments documented with justification
- [ ] TypeScript compiles

#### Manual Verification:
- [ ] With slow Stripe mock: cron exits after ~2 minutes, not 1000s
- [ ] Health page: admin sees "Syncing (batched)" with reassurance text for partial
- [ ] Health page: admin sees "Sync issues" with failure count for errors
- [ ] Health page: member sees "Synced" regardless (no anxiety for non-admin)
- [ ] No scheduler starvation observed (other rules fire on time during reconciliation)

---

## Phase 5: Cross-Cutting Observability UX

### Overview
Implement cross-cutting UX improvements: reliability score (as a grid card, not in the status banner), rule execution gap alerts, delayed execution badges with severity magnitude, recovery states, loading/error states for new data sources, and discoverability.

### Implementation:

#### 1. Extend system-alert.listener for new alert types
**File**: `apps/api/src/modules/notifications/system-alert.listener.ts`
**Changes**: Add `'rule-schedule-missed'` to the degradation title map (note: `'scheduler-disconnected'` was already added in Phase 2, step 6):

```typescript
'rule-schedule-missed': 'Scheduled rules delayed',
```

#### 2. Add rule execution gap detection
**File**: `apps/api/src/modules/system/system-health.service.ts`
**Changes**: When computing scheduler health status, check if any rules have missed their expected interval by >3x. Emit `system.degraded` with type `rule-schedule-missed`.

#### 3. Backend: Add reliability score to combined health endpoint (no separate endpoint)
**File**: `apps/api/src/modules/system/system-health.controller.ts`
**Changes**: Instead of a separate `/health/reliability` endpoint (which creates a waterfall fetch on the health page), include reliability data in the existing `GET /api/system/health/combined` response. This avoids an additional network request.

```typescript
// In getCombinedHealth handler, add:
const reliabilityStats = await this.executionsService.getReliabilityStats(req.user.orgId, 7);
return {
  ...existingCombinedData,
  reliability: {
    score: reliabilityStats.totalCount > 0
      ? Math.round((reliabilityStats.successCount / reliabilityStats.totalCount) * 10000) / 100
      : null, // null when no data (not 100%)
    successCount: reliabilityStats.successCount,
    totalCount: reliabilityStats.totalCount,
    periodDays: 7,
  },
};
```

When `totalCount === 0`, return `score: null` (not 100%). The frontend handles this as "Not enough data."

#### 4. Add `getReliabilityStats` to ExecutionsService
**File**: `apps/api/src/modules/executions/executions.service.ts`
**Changes**: Add aggregation method.

```typescript
async getReliabilityStats(orgId: string, days: number) {
  const db = getDb();
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const [stats] = await db
    .select({
      totalCount: sql<number>`count(*)`,
      successCount: sql<number>`count(*) filter (where ${executions.status} = 'success')`,
    })
    .from(executions)
    .where(
      and(
        eq(executions.orgId, orgId),
        sql`${executions.startedAt} > ${cutoff}`,
      ),
    );
  return { totalCount: Number(stats.totalCount), successCount: Number(stats.successCount) };
}
```

#### 5. Frontend: Add reliability as a PROMINENT CARD above the service grid
**File**: `apps/web/src/app/(dashboard)/health/page.tsx`
**Changes**: Place the reliability card ABOVE the 6-card service grid in a dedicated position (avoids creating a 7th card orphan in the 3-column grid). This visually reinforces it as the "headline metric" without disrupting the existing 2x3 grid layout.

```tsx
// Above the service grid — dedicated prominent position
<motion.div
  initial={{ opacity: 0, y: 12 }}
  animate={{ opacity: 1, y: 0 }}
  className="rounded-xl border border-edge bg-surface-secondary/30 p-5 mb-6"
  aria-label={reliability.score !== null
    ? `7-day reliability: ${reliability.score} percent. ${reliability.totalCount} total executions`
    : '7-day reliability: no data yet'}
>
  <div className="flex items-center justify-between">
    <div className="flex items-center gap-3">
      <ShieldCheck className="h-5 w-5 text-content-secondary" />
      <div>
        <p className="text-sm font-medium text-content-primary">7-Day Reliability</p>
        <p className="text-2xs text-content-tertiary">
          {reliability.score === null
            ? 'Run your first rule to start tracking'
            : `${reliability.totalCount.toLocaleString()} executions`}
        </p>
      </div>
    </div>
    <div className="text-right">
      <p className={cn("text-2xl font-bold", {
        'text-success': reliability.score !== null && reliability.score >= 99.5,
        'text-warning': reliability.score !== null && reliability.score >= 95 && reliability.score < 99.5,
        'text-danger': reliability.score !== null && reliability.score < 95,
        'text-content-tertiary': reliability.score === null,
      })}>
        {reliability.score === null ? '—' : `${reliability.score}%`}
      </p>
    </div>
  </div>
</motion.div>

{/* Existing 6-card service grid unchanged below */}
```

Color coding: green >= 99.5%, amber 95-99.5%, red < 95%. When `totalCount === 0`, shows "—" (not "100%") with "Run your first rule" subtext. Loading state: show `Skeleton` matching the card dimensions.

#### 6. Frontend: Show reliability in OpsPulse ONLY when degraded (local derivation)
**File**: `apps/web/src/components/dashboard/ops-pulse.tsx`
**Changes**: Instead of always showing a score or making a separate API call, derive a local approximation from data OpsPulse ALREADY fetches. OpsPulse fetches `apiClient.getExecutions({ status: 'failure', pageSize: 5 })` — if it finds 3+ recent failures, show a warning callout: "Reliability dipped — {failureCount} failures this week. [View health →]". When failures < 3, show nothing extra.

This avoids any new API call or endpoint change. The exact percentage is available on the health page (via the combined endpoint). OpsPulse is a quick-glance signal, not a reporting tool.

```tsx
// In OpsPulse popover — only when failures are concerning
{recentFailures.length >= 3 && (
  <div className="border-t border-edge pt-2 mt-2">
    <p className="text-2xs text-warning">
      {recentFailures.length} recent failures.{' '}
      <Link href="/health" className="underline">View health</Link>
    </p>
  </div>
)}
```

#### 7. Frontend: "Delayed" badge with severity magnitude
**File**: `apps/web/src/components/rules/evaluation-history.tsx` (or equivalent)
**Changes**: Show delayed badge ONLY when meaningful, with delay duration:
- < 5 min late: No badge (noise reduction — minor jitter is normal)
- 5-60 min late: Amber badge "Late (12m)" with `variant="warning"`
- > 60 min late: Red badge "Delayed (2h 14m)" with `variant="danger"`

Tooltip: "This rule ran {delay} later than expected. The delay was caused by temporary system load. The execution still completed successfully." Distinguish "delayed but succeeded" vs "delayed AND failed."

#### 8. Stale threshold: keep 12h fallback (not 6h)
**File**: `apps/web/src/components/rules/rule-health-indicator.tsx`
**Changes**: Change the fallback stale threshold from 24h to 12h (compromise — 6h would false-positive on daily rules). Only apply to rules where `triggerType !== 'webhook'` AND `!expectedIntervalMs`. Rules WITH an explicit interval keep the existing 3x logic.

```typescript
// The fallback threshold (for rules without an explicit interval and non-webhook)
if (props.triggerType !== 'webhook' && !props.expectedIntervalMs) {
  if (hoursSinceRun > 12) return 'stale';
}
```

This avoids the false-positive risk for daily rules (which run every 24h and would show "Stale" for 18h/day with a 6h threshold).

#### 9. Frontend: Loading and error states for all new data sources
**Changes across multiple files**:
- **Reliability card** (health page): Show a `Skeleton` matching the number width while loading. If API fails, show "Unable to load" (not stale data, not "100%").
- **Scheduler status card** (schedules page): Show loading skeleton on initial render matching existing page pattern.
- **Reprocess button**: Spinner during API call (covered in Phase 3).
- **Delayed badge**: Computed from existing execution data (no new fetch needed).
- If the `schedulerConnected` field is missing from health response (backward compat), treat as "unknown" — show nothing (don't assume disconnected).

#### 10. Frontend: "All clear" recovery state in DegradationBanner
**File**: `apps/web/src/components/dashboard/degradation-banner.tsx`
**Changes**: When all degraded events resolve within a session, briefly show a green banner "All systems recovered — everything's running smoothly" for 30 seconds, then auto-dismiss. Send a "Systems recovered" notification to admins (already handled by `system.recovered` event in backend).

#### 11. Frontend: Discoverability — one-time "What's new" notification
**File**: `apps/api/src/modules/notifications/` (backend trigger)
**Changes**: After deployment, emit a one-time notification per org: "New: Improved reliability monitoring. View your system health score, webhook dedup stats, and scheduler status. [View health dashboard →]". Use the existing `FeatureCallout` component pattern on first visit to the health page.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `executions.service.spec.ts`: Verify `getReliabilityStats` returns correct counts with mixed execution statuses
- `executions.service.spec.ts`: Verify `getReliabilityStats` returns {0, 0} for empty org
- `system-health.service.spec.ts`: Verify stale rule detection emits degraded event with correct payload
- `system-health.controller.spec.ts`: Verify combined health includes reliability data

#### Integration Tests:
- Combined health endpoint returns reliability score correctly
- Combined health returns `score: null` for org with no executions
- OpsPulse only shows reliability warning when score < 99%

### Success Criteria:

#### Automated Verification:
- [ ] All unit tests pass
- [ ] TypeScript compiles
- [ ] Linting passes (reliability query is an aggregation — QR-002 compliant)
- [ ] No new API endpoints (reliability included in existing combined health)

#### Manual Verification:
- [ ] Health page shows "Reliability" as first grid card with percentage and execution count
- [ ] New org (no executions) sees "No data — Run your first rule to start tracking"
- [ ] Reliability < 99% shows amber card; < 95% shows red
- [ ] OpsPulse: shows nothing extra when reliability >= 99%; shows warning callout when < 99%
- [ ] Execution history: no badge for < 5min delay; amber "Late (Xm)" for 5-60min; red "Delayed (Xh)" for > 60min
- [ ] Rules without explicit interval show "Stale" after 12h (not 6h, not 24h)
- [ ] All new components show loading skeletons while data loads
- [ ] Error state: if combined health fails, reliability card shows "Unable to load"
- [ ] DegradationBanner shows green "All systems recovered" for 30s after resolution
- [ ] One-time "What's new" notification fires after deployment

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Unit Tests | Integration Tests |
|-------|-----------|-------------------|
| Phase 1 (TOCTOU) | 4 tests: atomic disable, metadata, flag, notification timing | 1 test: concurrent compliance |
| Phase 2 (Redis) | 5 tests: exit, connected states, events | 3 tests: health endpoint, banner, schedules card |
| Phase 3 (Idempotency) | 6 tests: TTL null, TTL match, response, test key, reprocess format, role guard | 3 tests: dedup flow, TTL expiry, reprocess |
| Phase 4 (Billing) | 5 tests: deadline exit, event types, full run, health tracking | 2 tests: slow mock exit, health status |
| Phase 5 (Cross-cutting) | 4 tests: reliability stats, empty org, stale detection, combined endpoint | 3 tests: reliability score, OpsPulse, null score |

Use the `manage-tests` skill when implementing each phase's tests.

## Performance Considerations

1. **Idempotency TTL query**: Uses the existing unique index on `idempotency_key` for equality filter, with `started_at` as a secondary filter. At current scale, the index scan + filter is negligible. If query plans show degradation at scale, add composite index `(idempotency_key, started_at)`.
2. **Reliability score**: Aggregation query (COUNT with filter) on `(org_id, started_at)` indexed columns. Included in the existing combined health endpoint (no waterfall fetch). At >100k executions/week, consider caching the aggregation result with 5-minute TTL.
3. **Billing cron deadline**: Prevents scheduler starvation. Partial reconciliation means some orgs may have stale billing state for up to 24h. Acceptable per business review.
4. **FOR UPDATE lock scope**: Locks all active rules for one org during compliance check. Given the brevity of the transaction (<100ms) and rarity of concurrent compliance checks for the same org, contention is negligible.
5. **OpsPulse**: No additional API calls — derives reliability insight from existing ops health context data (already polling every 60s for admins).

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | Billing cron iterates sequentially — INTENTIONAL (Stripe rate limits). Justified by deadline guard. ESLint disable with comment. |
| QR-002: All queries must have limits | Yes | All new queries use `.limit(1)`, `.limit(200)`, or are aggregations (COUNT). Reliability stats is a COUNT — no unbounded SELECT. |
| QR-003: No raw parseInt | No | No parseInt usage in this change. |
| QR-004: JSONB columns must have typed access | No | No new JSONB access. |
| QR-005: Rate limiting must fail closed | No | No new rate limiting. |
| QR-006: Dedup/idempotency must respect TTL | Yes | **PRIMARY FIX**: Adding 24h TTL to idempotency check. Directly satisfies this rule. |
| QR-007: Token validation | No | No token handling. |
| QR-008: Public endpoints must have rate limiting | Yes | Reprocess endpoint requires auth (`@Roles('owner', 'admin')`). Not public. |
| QR-009: Fire-and-forget must have error-level logging | Yes | All notification sends use `.catch((err) => log.error(...))`. Compliant. |
| QR-010: Loops/waits must have timeouts | Yes | **PRIMARY FIX**: Billing cron has `TIMEOUTS.BILLING_RECONCILIATION_MS` deadline. Directly satisfies. |
| QR-011: DB commit must not precede fallible side-effects | Yes | TOCTOU fix: notification sent via `setImmediate()` AFTER transaction returns — cannot block or roll back. Redis fail-fast exits before any DB state is written. |
| QR-012: No hardcoded string literals for enum values | Yes | Using `RULE_MODES.DISABLED`, `QUEUE_NAMES.RULES`, etc. throughout. |
| QR-013: Use centralized config | Yes | `TIMEOUTS.BILLING_RECONCILIATION_MS` in `queue-config.ts` (centralized). Redis `connectTimeout` is infrastructure config, acceptable inline. |
| QR-014: Never conflate distinct states | Yes | Distinguishing `disabledByDowngrade` (system) vs user-disabled. Separate health states: scheduler disconnected vs rule-level failure. Billing: 'partial' vs 'issues' vs 'complete'. |
| QR-015: Bulk-load before loop | No | No loop that loads by ID. Billing cron calls external API per org (can't batch Stripe). |

## ESLint Rules Compliance (REQUIRED)

| ESLint Rule | Impact | Resolution |
|-------------|--------|------------|
| `tinyops/no-await-in-loop` | Billing cron has `await` in for loop | Legitimate exception: sequential Stripe API calls with deadline guard. Add `// eslint-disable-next-line tinyops/no-await-in-loop -- Sequential Stripe calls with deadline guard (QR-010 satisfied)` |
| `tinyops/no-unbounded-query` | All new queries | All have `.limit()` or are aggregations. Compliant. |
| `tinyops/no-new-map-without-bounded` | No new Maps | N/A. Existing `orgPlanCache` is already bounded with eviction. |
| `no-restricted-syntax` (process.env) | No new process.env | Using `appConfig.redisUrl`. Compliant. |
| `no-restricted-syntax` (empty catch) | No empty catches | All catches have error-level logging. Compliant. |

## Accessibility Compliance

| Component | Requirement | How Satisfied |
|-----------|-------------|---------------|
| Scheduler status card | Live region for state changes | `role="status" aria-live="polite"` on the card container |
| DegradationBanner (scheduler) | Non-critical alert semantics | `role="status"` (not `role="alert"`) with `aria-live="polite"` |
| Reliability card | Semantic meaning for screen readers | `aria-label="7-day reliability: {score} percent. {count} total executions"` |
| Reprocess button | Context for screen readers | `aria-label="Reprocess delivery from {timestamp}"` |
| Recovery state | Announce recovery | `aria-live="polite"` on recovery banner |

## Changelog

**Include entry:** Yes
**Reason:** These are reliability fixes that users would notice (rules incorrectly disabled, webhooks permanently rejected, scheduling failures). Plus new observability UX features.
**Category:** fix
**Draft title:** "Reliability fixes: atomic rule enforcement, idempotency TTL, scheduler resilience"
**Draft summary:** "Fixed 4 concurrency bugs that could cause rules to be incorrectly disabled, webhooks permanently rejected, scheduling permanently broken after Redis blip, and scheduler starvation from slow billing checks. Added observability UI: scheduler status, webhook dedup visibility, reliability score, and proactive failure notifications."

## Migration Notes

- **No schema migrations required.** All changes use existing columns (`startedAt`, `disabledByDowngrade`, `idempotencyKey`). Reprocessed state is derived from execution key patterns (no new column).
- The idempotency TTL change means previously-rejected webhook request IDs older than 24h will now be accepted. This is the desired behavior — no data migration needed. **Release notes**: Document this behavioral change explicitly — integrators who relied on permanent dedup (sending the same request-id indefinitely) must be made aware that retries after 24h will now be processed as new deliveries.
- The Redis fail-fast change means Railway containers will restart on Redis failure instead of running in a degraded state. Ensure Railway's restart policy has exponential backoff (default behavior).
- Add `TIMEOUTS.BILLING_RECONCILIATION_MS` to `queue-config.ts` (no env var needed).
- New `infra.scheduler.disconnected` / `infra.scheduler.recovered` event channel introduced — no impact on existing `system.degraded`/`system.recovered` consumers.

## References

- Original issue: GitHub #429
- TOCTOU pattern reference (raw SQL FOR UPDATE): `apps/api/src/modules/deletion/deletion-purge.processor.ts:132`
- CAS pattern reference: `apps/api/src/modules/approvals/approvals.service.ts:166-177`
- Event pattern reference: `apps/api/src/modules/notifications/system-alert.listener.ts`
- Health polling pattern: `apps/web/src/contexts/system-health-context.tsx`
- Quality rules: `docs/context/quality-rules.md` (QR-006, QR-010, QR-011)
- Audit baseline: `docs/context/audit-baseline.md` (issue #429)
