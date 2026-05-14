## AI Context Summary

- **Purpose**: Fix all 23 functional bugs, missing guards, config gaps, race conditions, deprecated APIs, and validation issues found in deep backend audit
- **Use When**: Implementing fixes for GitHub issue #371
- **Key Components**: export, webhooks, billing, scheduler, notifications, deletion, system-health, policies, integrations, auth, schedules, rules, resend-webhook, slack-provider
- **Critical Dependencies**: appConfig pattern (common/app-config.ts), AuditWriterService, WebhookRateLimiter, Drizzle ORM transactions, BullMQ
- **Common Patterns**: appConfig getters for env vars, `void auditWriter.write({...}).catch(logger.error)`, `db.transaction(async (tx) => {...})`, `rateLimiter.checkLimit()`
- **Related Files**: docs/context/quality-rules.md, docs/context/audit-baseline.md

# Audit Gap Fixes (#371) — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files for each phase

## Overview

Fix all 23 items from the deep backend audit (issue #371). These span security (credential leaks, missing rate limits), reliability (race conditions, silent failures, unhandled errors), correctness (wrong categories, broken parsing, stub implementations), and hygiene (env var centralization, deprecated APIs, validation gaps).

No items are deferred — all 23 are scheduled across 6 phases ordered by severity.

## Current State Analysis

### Key Discoveries:
- `apps/api/src/modules/export/export.processor.ts:425-449` — `collectIntegrations` exports `config` JSONB verbatim including secrets
- `apps/api/src/modules/webhooks/webhook.controller.ts:21-49` — `@Public()` controller calls `webhookService.receiveWebhook()` which hits DB before any rate limit check
- `apps/api/src/modules/billing/billing.controller.ts:144-167` — Stripe webhook is `@Public()` with signature verification but no rate limiter (CPU abuse via HMAC verification)
- `apps/api/src/modules/scheduler/scheduler.service.ts:22-58` — Queue operations (`rulesQueue.add()`, `removeRepeatable()`) have no try/catch; `if (!this.rulesQueue) return` silently no-ops
- `apps/api/src/modules/schedules/business-hours.service.ts:30-44` — Already uses `onConflictDoUpdate` (issue may be stale or refers to a different path)
- `apps/api/src/modules/resend-webhook/resend-webhook.service.ts:85-175` — 5 sequential DB ops across `users`, `notificationPreferences`, `orgMembers` without transaction
- `apps/api/src/common/app-config.ts` — Centralized config with lazy getters; Stripe vars NOT yet included
- `apps/api/src/common/services/audit-writer.service.ts` — Injectable service with retry logic; correct fire-and-forget pattern is `void this.auditWriter.write({...}).catch((err) => logger.error(...))`
- `apps/api/src/modules/policies/enforcement-gap-tracker.ts` — `recordFailure`/`recordSuccess` exist but are never called from `enforcement.service.ts`

## What We're NOT Doing

- No schema/migration changes (all fixes are application-level)
- No new modules or services (only modifying existing ones)
- No frontend changes
- No changes to the rules engine core logic
- No refactoring beyond what's needed for each fix

## Implementation Approach

Six phases ordered by business impact:
1. **P0 — Security** (credential leak, rate limiting)
2. **P1 — Reliability** (scheduler crashes, race conditions, error handling)
3. **P2 — Correctness** (broken features, stubs, dead code paths)
4. **P3 — Observability** (fire-and-forget logging, audit trail gaps)
5. **P4 — Configuration** (env var centralization)
6. **P5 — Hygiene** (deprecated APIs, validation consistency)

---

## Phase 1: Security Fixes (P0)

### Overview
Strip sensitive data from exports, add rate limiting to public endpoints before DB queries.

### Implementation:

#### 1.1 Strip sensitive config from data export
**File**: `apps/api/src/modules/export/export.processor.ts`
**Changes**: Remove `config` field from the select query or redact sensitive values before serialization.

```typescript
// Replace the select to exclude config entirely:
const rows = await db
  .select({
    id: integrations.id,
    provider: integrations.provider,
    status: integrations.status,
    createdAt: integrations.createdAt,
    updatedAt: integrations.updatedAt,
  })
  .from(integrations)
  .where(eq(integrations.orgId, orgId))
  .orderBy(integrations.createdAt)
  .limit(EXPORT_INTEGRATIONS_LIMIT);
```

Simply drop the `config` column from the select. The export manifest already claims "credentials are excluded" — make it true.

#### 1.2 Add rate limiting to webhook controller before DB query
**File**: `apps/api/src/modules/webhooks/webhook.controller.ts`
**Changes**: Inject `WebhookRateLimiter` and check limit by IP before calling service. Note: `checkLimit` first param is named `ruleId` but accepts any string key — this is a known naming quirk in the existing codebase.

```typescript
@Public()
@Controller('api/webhooks')
export class WebhookController {
  constructor(
    private readonly webhookService: WebhookService,
    private readonly rateLimiter: WebhookRateLimiter,
  ) {}

  @Post('rules/:ruleId')
  async receiveWebhook(
    @Param('ruleId', ParseUUIDPipe) ruleId: string,
    @Req() req: RawBodyRequest<Request>,
    @Headers() headers: Record<string, string>,
    @Ip() ip: string,
    @Res() res: Response,
  ) {
    // Rate limit by IP BEFORE any DB query
    const limit = await this.rateLimiter.checkLimit(`ip:${ip}`, 120);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSeconds));
      res.setHeader('X-RateLimit-Limit', '120');
      res.setHeader('X-RateLimit-Remaining', '0');
      return res.status(429).json({
        error: 'rate_limit_exceeded',
        message: 'Too many requests to this endpoint. Please wait before retrying.',
        retryAfterSeconds: limit.retryAfterSeconds,
      });
    }

    // Existing logic continues...
    const secret = headers['x-webhook-secret'] ?? '';
    // ...
  }
}
```

#### 1.3 Add rate limiting to Stripe webhook endpoint
**File**: `apps/api/src/modules/billing/billing.controller.ts`
**Changes**: Add IP-based rate limiting before signature verification to prevent CPU abuse.

**Module dependency**: `billing.module.ts` does NOT currently import `WebhookModule`. Add `WebhookModule` to the `imports` array in `apps/api/src/modules/billing/billing.module.ts` to make `WebhookRateLimiter` injectable.

```typescript
// billing.module.ts — add import:
imports: [
  BullModule.registerQueue(...),
  NotificationsModule,
  WebhookModule,  // NEW — provides WebhookRateLimiter
],
```

```typescript
// billing.controller.ts — inject and use:
constructor(
  private readonly billingService: BillingService,
  private readonly webhookService: StripeWebhookService,
  private readonly rateLimiter: WebhookRateLimiter,  // NEW
) {}

@Public()
@Post('webhooks/stripe')
async handleWebhook(
  @Req() req: RawBodyRequest<Request>,
  @Headers('stripe-signature') signature: string,
  @Ip() ip: string,
) {
  // Rate limit by IP before expensive HMAC verification
  const limit = await this.rateLimiter.checkLimit(`stripe-wh:${ip}`, 30);
  if (!limit.allowed) {
    throw new AppException({
      code: 'RATE_LIMITED',
      message: 'Too many requests',
      status: HttpStatus.TOO_MANY_REQUESTS,
    });
  }

  if (!signature) throw new AppException({...});
  // ... existing verification logic
}
```

#### 1.4 Restrict system health endpoint to admin/owner
**File**: `apps/api/src/modules/system/system-health.controller.ts`
**Changes**: Change `@Roles('owner', 'admin', 'member')` to `@Roles('owner', 'admin')`.

```typescript
@Get('health')
@UseGuards(JwtGuard, OrgGuard, RolesGuard)
@Roles('owner', 'admin')
async getHealth(): Promise<SystemHealthResponse> {
```

**Breaking change note**: Members who currently access this endpoint will receive a 403. The `RolesGuard` already returns a structured error via `AppException`, so members will see a clear "insufficient permissions" response. No additional UX work needed since this is an internal API endpoint consumed by the dashboard — the frontend should gracefully hide the health panel for non-admin users.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `export.processor.spec.ts`: Verify `collectIntegrations` output does NOT contain a `config` field
- `webhook.controller.spec.ts`: Verify 429 returned when rate limit exceeded; verify normal flow when allowed
- `billing.controller.spec.ts`: Verify 429 returned when Stripe webhook rate limited
- `system-health.controller.spec.ts`: Verify 403 for member role on health endpoint

#### Integration Tests:
- Webhook endpoint with rapid-fire requests confirms rate limiting engages
- Export flow confirms no sensitive data in output zip

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test` passes
- [ ] `pnpm --filter @tinyops/api lint` passes
- [ ] No TypeScript errors

#### Manual Verification:
- [ ] Data export JSON file contains no `config` field for integrations
- [ ] Rapid webhook POSTs return 429 after threshold
- [ ] Member-role user gets 403 on `/api/system/health`

---

## Phase 2: Reliability Fixes (P1)

### Overview
Add error handling to scheduler queue operations, wrap resend-webhook in transaction, make webhook delivery recording fault-tolerant.

### Implementation:

#### 2.1 Scheduler queue error handling + missing queue guard
**File**: `apps/api/src/modules/scheduler/scheduler.service.ts`
**Changes**: Wrap queue operations in try/catch with **error-level logging** for observability; re-throw so existing retry infrastructure (`SchedulerRetryProcessor`) can handle it. All callers in `rules.service.ts` already catch scheduler errors and schedule retries — this fix adds **visibility into failures**, not crash prevention. The silent `if (!this.rulesQueue) return` gets a warning log so ops can detect misconfigured deployments.

```typescript
async registerRule(rule: SchedulableRule, oldRule?: SchedulableRule | null): Promise<void> {
  if (!this.rulesQueue) {
    logger.error({ ruleId: rule.id }, 'Rules queue not initialized — schedule registration skipped');
    return;
  }

  try {
    if (oldRule) {
      await this.removeRuleJob(oldRule);
    }

    if (rule.trigger.type === 'schedule' && rule.trigger.cron) {
      await this.rulesQueue.add(
        'execute',
        { ruleId: rule.id },
        { repeat: { pattern: rule.trigger.cron, key: `rule_${rule.id}` } },
      );
    } else if (rule.trigger.type === 'poll' && rule.trigger.interval) {
      const intervalMs = parseIntervalMs(rule.trigger.interval);
      await this.rulesQueue.add(
        'execute',
        { ruleId: rule.id },
        { repeat: { every: intervalMs, key: `rule_${rule.id}` } },
      );
    }
  } catch (error) {
    logger.error({ error: String(error), ruleId: rule.id }, 'Failed to register rule schedule in queue');
    throw error;
  }
}

async removeRuleJob(rule: SchedulableRule): Promise<void> {
  if (!this.rulesQueue) {
    logger.warn({ ruleId: rule.id }, 'Rules queue not initialized — cannot remove job');
    return;
  }

  try {
    if (rule.trigger.type === 'schedule' && rule.trigger.cron) {
      await this.rulesQueue.removeRepeatable('execute', {
        pattern: rule.trigger.cron,
        key: `rule_${rule.id}`,
      });
    } else if (rule.trigger.type === 'poll' && rule.trigger.interval) {
      await this.rulesQueue.removeRepeatable('execute', {
        every: parseIntervalMs(rule.trigger.interval),
        key: `rule_${rule.id}`,
      });
    }
  } catch (error) {
    logger.error({ error: String(error), ruleId: rule.id }, 'Failed to remove rule job from queue');
    throw error;
  }
}
```

#### 2.2 Resend webhook transaction wrapping
**File**: `apps/api/src/modules/resend-webhook/resend-webhook.service.ts`
**Changes**: Wrap `handleComplained()` in `db.transaction()`. Only this method needs wrapping — `handleBounced()` is a single UPDATE (no transaction needed), and `handleDelivered()`/`handleFailed()` are logging-only.

```typescript
private async handleComplained(payload: ResendWebhookPayload): Promise<void> {
  const db = getDb();
  const email = payload.data?.email_address ?? payload.data?.to?.[0];
  if (!email) return;

  await db.transaction(async (tx) => {
    const [user] = await tx.select(...).from(users).where(eq(users.email, email)).limit(1);
    if (!user) return;

    await tx.update(users).set({
      emailBouncedAt: new Date(),
      emailSuppressionReason: 'complaint',
    }).where(eq(users.id, user.id));

    await tx.update(notificationPreferences).set({
      emailEnabled: false,
    }).where(
      and(eq(notificationPreferences.userId, user.id), not(inArray(notificationPreferences.category, MANDATORY_CATEGORIES)))
    );

    // ... remaining operations use tx instead of db
  });
}
```

#### 2.3 Webhook delivery recording fault tolerance
**File**: `apps/api/src/modules/webhooks/webhook.service.ts`
**Changes**: Wrap delivery recording in try/catch so DB failure doesn't return 500 to the webhook sender after successful processing.

```typescript
// Around line 289:
let delivery;
try {
  delivery = await this.deliveriesService.create({
    ...baseDelivery,
    status: 'accepted',
    statusCode: 200,
    rejectReason: null,
  });
} catch (error) {
  logger.error({ error: String(error), ruleId: baseDelivery.ruleId }, 'Failed to record webhook delivery — processing succeeded');
}

return {
  statusCode: 200,
  // ...
};
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `scheduler.service.spec.ts`: Verify error logged and thrown when queue.add() fails; verify warning logged when queue is null
- `resend-webhook.service.spec.ts`: Verify partial failure rolls back all operations; verify complete success commits all
- `webhook.service.spec.ts`: Verify 200 returned even when delivery recording fails

#### Integration Tests:
- Scheduler with mocked Redis failure doesn't crash rule creation
- Resend webhook with simulated mid-transaction failure leaves no partial state

### Success Criteria:

#### Automated Verification:
- [ ] All unit tests pass
- [ ] No TypeScript errors
- [ ] Lint passes

#### Manual Verification:
- [ ] Rule creation with Redis down logs error but doesn't crash the request
- [ ] Webhook delivery DB failure doesn't return 500 to sender

---

## Phase 3: Correctness Fixes (P2)

### Overview
Fix broken notification categories, fragile digest parsing, misleading deletion errors, stub implementations, and dead enforcement wiring.

### Implementation:

#### 3.1 Notification category fix
**File**: `apps/api/src/modules/engine/executor.service.ts` (NOT notification-trigger.processor.ts — that file already uses `'rule_alerts'` correctly in all 11 paths)
**Changes**: Fix the grace period notification at line 164 which uses the undeclared `'rule'` category. This causes the recipient resolver to fall through to its default case (line 102-104 of `recipient-resolver.ts`), returning only the org owner — excluding admins and the rule creator.

```typescript
// Before (executor.service.ts:162-172):
void this.notificationsService.notify({
  orgId: actualRule.orgId,
  category: 'rule',  // BUG: falls through to default in recipient resolver
  title: `Rule "${actualRule.name}" delayed (first run after fix)`,
  body: `...`,
  actionUrl: `/rules/${actualRule.id}`,
  resourceType: 'rule',
  resourceId: actualRule.id,
  severity: 'warning',
  recipients: await this.recipientResolver.resolve(actualRule.orgId, 'rule'),  // BUG: resolves only owner
}).catch((err) => log.error({ err, ruleId: actualRule.id }, 'Failed to send grace period notification'));

// After:
void this.notificationsService.notify({
  orgId: actualRule.orgId,
  category: 'rule_alerts',
  title: `Rule "${actualRule.name}" delayed (first run after fix)`,
  body: `...`,
  actionUrl: `/rules/${actualRule.id}`,
  resourceType: 'rule',
  resourceId: actualRule.id,
  severity: 'warning',
  recipients: await this.recipientResolver.resolve(actualRule.orgId, 'rule_alerts', { ruleCreatorId: actualRule.createdBy }),
}).catch((err) => log.error({ err, ruleId: actualRule.id }, 'Failed to send grace period notification'));
```

**Verification**: Grep entire codebase for `category: 'rule'` (not 'rule_alerts') — only this one location in executor.service.ts should match.

#### 3.2 Replace fragile digest regex with structured count
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: At line 857, replace regex body parsing with a structured metadata field.

```typescript
// Before (line 857):
itemCount: parseInt(row.body.match(/^(\d+)/)?.[1] ?? '0', 10),

// After — use metadata.itemCount if available, fall back to regex:
itemCount: (row.metadata as { itemCount?: number })?.itemCount ?? parseInt(row.body.match(/^(\d+)/)?.[1] ?? '0', 10),
```

Also update the digest creation path to store `itemCount` in metadata when creating digest notifications.

#### 3.3 Verify deletion email failure handling (may already be correct)
**File**: `apps/api/src/modules/deletion/deletion-purge.processor.ts`
**Changes**: The org deletion path (lines 55-59) already catches email errors separately with `log.error` and does NOT propagate them to the purge result — `results.orgsDeleted++` happens before the email try/catch.

**Verification needed**: Check if there's a separate USER deletion path (not org deletion) that conflates the states. The issue references lines 128-136 which may be in a different method. If the user deletion path has the same pattern (email caught separately), mark as verified/no-change.

If a conflated path IS found:
```typescript
// Ensure email failure is caught separately from the deletion result:
try {
  await this.sendDeletionConfirmation(user.email);
} catch (emailErr) {
  logger.warn({ err: emailErr, userId: user.id }, 'Deletion confirmation email failed — user IS deleted');
}
// Continue with status: 'completed' regardless of email outcome
```

**User-facing note**: If email fails, the user won't receive a deletion confirmation. The deletion still succeeded — the UI should show a success message before the session ends.

#### 3.4 Implement recentEvents (remove stub)
**File**: `apps/api/src/modules/system/system-health.service.ts`
**Changes**: Replace empty array with actual recent health events. 

**Data source issue**: The `SystemHealthResponse` type in `packages/shared/src/types/system-health.ts` does NOT include a `recentEvents` field — it's only used internally by the service. Additionally, very few audit events use `resourceType: 'system'` so a DB query would likely return empty. 

**Approach**: Use in-memory health state transitions (rate limiter mode changes, Redis connection state, integration health transitions) rather than querying audit events. The system-health service already has access to rate limiter mode and Redis status.

```typescript
// Inject EventEmitter2 in constructor (globally available via EventEmitterModule.forRoot() in app.module.ts):
constructor(
  private readonly policiesService: PoliciesService,
  private readonly rateLimiter: WebhookRateLimiter,
  private readonly eventEmitter: EventEmitter2,
) {}

// Use EventEmitter to collect recent health transitions in-memory:
private recentEvents: Array<{ type: string; timestamp: string; details: Record<string, unknown> | null }> = [];
private readonly MAX_EVENTS = 20;

// Subscribe to actual events emitted by WebhookRateLimiter in onModuleInit:
// Event shapes: system.degraded emits { orgId, type, message }, system.recovered emits { orgId, type }
onModuleInit() {
  this.eventEmitter.on('system.degraded', (data: { orgId: string; type: string; message: string }) => {
    this.addEvent('system_degraded', { type: data.type, orgId: data.orgId, message: data.message });
  });
  this.eventEmitter.on('system.recovered', (data: { orgId: string; type: string }) => {
    this.addEvent('system_recovered', { type: data.type, orgId: data.orgId });
  });
}

private addEvent(type: string, details: Record<string, unknown> | null) {
  this.recentEvents.unshift({ type, timestamp: new Date().toISOString(), details });
  if (this.recentEvents.length > this.MAX_EVENTS) this.recentEvents.pop();
}

// In the health response:
return { overall, services, recentEvents: this.recentEvents.slice(0, 10) };
```

**Note**: This is in-memory and lost on restart — acceptable for a "recent events" display. If persistence is needed later, migrate to Redis list with TTL.

#### 3.5 Wire enforcement gap tracker into pipeline
**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: Inject `EnforcementGapTracker` (already exported from `policies.module.ts`) and call `recordSuccess`/`recordFailure` at the correct points. `EnforcementGapTracker` is already provided and exported by the module — only the service constructor needs updating.

**Consumer note**: If any frontend dashboard displays enforcement gap metrics, those metrics will go from always-zero to real values after this fix. This is correct behavior — the data was always supposed to be there.

```typescript
// In constructor:
constructor(
  // ... existing deps
  private readonly gapTracker: EnforcementGapTracker,
) {}

// After successful evaluation (around line 267):
this.gapTracker.recordSuccess(orgId, policy.id);

// After error evaluation (around line 355-368):
this.gapTracker.recordFailure(orgId, policy.id, policy.name, 'error');

// After timeout (around line 156-170):
this.gapTracker.recordFailure(orgId, policy.id, policy.name, 'timeout');

// After circuit breaker skip (around line 188-200):
this.gapTracker.recordFailure(orgId, policy.id, policy.name, 'circuit_breaker_skip');
```

#### 3.6 Fix forceCheckHealth cache/notification logic
**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Changes**: Store `previousHealth` before clearing cache, then pass it correctly to checkHealth.

```typescript
async forceCheckHealth(orgId: string, providerName: string) {
  const cacheKey = `${orgId}:${providerName}`;
  
  // Capture previous state BEFORE clearing cache
  const previousHealth = await this.getCachedHealth(cacheKey);
  const wasHealthy = previousHealth?.healthy;

  // Clear cache
  if (this.redis) {
    try { await this.redis.del(`health:${cacheKey}`); } catch { /* best-effort */ }
  }
  this.healthFallback.delete(cacheKey);

  // Check with previous state for transition detection
  const result = await this.checkHealth(orgId, providerName, wasHealthy);
  const transitionDetected = wasHealthy !== undefined && wasHealthy !== result.healthy;

  return {
    ...result,
    transitionDetected,
    previousStatus: wasHealthy,
  };
}
```

Based on research, the current code already follows this pattern. Verify that `getCachedHealth` returns the stored value correctly and that `checkHealth` receives `wasHealthy` as its third parameter.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `notification-trigger.processor.spec.ts`: Verify all notification paths use `'rule_alerts'` category
- `notifications.service.spec.ts`: Verify digest status returns correct count from metadata; verify fallback regex still works
- `deletion-purge.processor.spec.ts`: Verify email failure doesn't change purge status to error
- `system-health.service.spec.ts`: Verify recentEvents returns actual events (not empty array)
- `enforcement.service.spec.ts`: Verify gap tracker called on success, error, timeout, and circuit breaker paths
- `integrations.service.spec.ts`: Verify forceCheckHealth correctly detects transitions

#### Integration Tests:
- Full policy evaluation flow → gap tracker records failure → event emitted after threshold

### Success Criteria:

#### Automated Verification:
- [ ] All tests pass
- [ ] TypeScript compiles cleanly
- [ ] Lint passes

#### Manual Verification:
- [ ] Digest notifications show correct item count
- [ ] System health endpoint returns recent events
- [ ] Deleting a user with invalid email still reports success

---

## Phase 4: Observability Fixes (P3)

### Overview
Add `.catch(logger.error)` to all fire-and-forget audit writes; make delivery recording fault-tolerant.

### Implementation:

#### 4.1 JWT guard audit writes
**File**: `apps/api/src/modules/auth/guards/jwt.guard.ts`
**Changes**: Add `.catch()` to all three audit write calls (lines 75, 90, 126).

```typescript
// Line 75 — token invalidated:
void this.auditWriter.write({
  orgId: decoded.orgId ?? 'system',
  actorId: decoded.userId,
  action: 'security.token_invalidated',
  resourceType: 'auth',
  resourceId: decoded.userId,
  resourceName: null,
  metadata: { reason: 'token_issued_before_invalidation' },
}).catch((err) => logger.error({ err, userId: decoded.userId }, 'Failed to write token_invalidated audit event'));

// Line 90 — session revoked:
void this.auditWriter.write({
  orgId: decoded.orgId,
  actorId: decoded.userId,
  action: 'security.session_revoked',
  resourceType: 'auth',
  resourceId: decoded.sid,
  resourceName: null,
  metadata: { reason: 'session_revoked_by_user' },
}).catch((err) => logger.error({ err, userId: decoded.userId }, 'Failed to write session_revoked audit event'));

// Line 126 — token rejected:
void this.auditWriter.write({
  orgId: claimedPayload?.orgId ?? 'system',
  actorId: claimedPayload?.userId ?? 'anonymous',
  action: 'security.token_rejected',
  resourceType: 'auth',
  resourceId: null,
  resourceName: null,
  metadata,
}).catch((err) => logger.error({ err }, 'Failed to write token_rejected audit event'));
```

#### 4.2 Freeze window service audit write
**File**: `apps/api/src/modules/schedules/freeze-window.service.ts`
**Changes**: Add `.catch()` to line 145.

```typescript
void this.auditWriter.write({
  orgId,
  actorId: userId,
  action: 'freeze.ended_early',
  resourceType: 'freeze',
  resourceId: id,
  resourceName: existing.name,
  metadata: reason ? { reason } : null,
}).catch((err) => logger.error({ err, orgId, freezeId: id }, 'Failed to write freeze audit event'));
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `jwt.guard.spec.ts`: Verify audit write rejection doesn't throw or affect guard flow
- `freeze-window.service.spec.ts`: Verify audit write rejection doesn't affect freeze operation

### Success Criteria:

#### Automated Verification:
- [ ] All tests pass
- [ ] Lint passes (no floating promises)

#### Manual Verification:
- [ ] Auth flow works normally even when audit DB is slow/failing

---

## Phase 5: Configuration Centralization (P4)

### Overview
Move Stripe env vars and NEXTAUTH_SECRET into `appConfig`.

### Implementation:

#### 5.1 Add Stripe config to appConfig
**File**: `apps/api/src/common/app-config.ts`
**Changes**: Add Stripe-related getters.

```typescript
export const appConfig = {
  // ... existing getters

  get stripeSecretKey(): string | undefined {
    return process.env.STRIPE_SECRET_KEY;
  },
  get stripeWebhookSecret(): string | undefined {
    return process.env.STRIPE_WEBHOOK_SECRET;
  },
  get stripeProMonthlyPriceId(): string | undefined {
    return process.env.STRIPE_PRO_MONTHLY_PRICE_ID;
  },
  get stripeProAnnualPriceId(): string | undefined {
    return process.env.STRIPE_PRO_ANNUAL_PRICE_ID;
  },
  get stripeTeamMonthlyPriceId(): string | undefined {
    return process.env.STRIPE_TEAM_MONTHLY_PRICE_ID;
  },
  get stripeTeamAnnualPriceId(): string | undefined {
    return process.env.STRIPE_TEAM_ANNUAL_PRICE_ID;
  },
  get stripeBusinessMonthlyPriceId(): string | undefined {
    return process.env.STRIPE_BUSINESS_MONTHLY_PRICE_ID;
  },
  get stripeBusinessAnnualPriceId(): string | undefined {
    return process.env.STRIPE_BUSINESS_ANNUAL_PRICE_ID;
  },
  get isStripeConfigured(): boolean {
    return !!process.env.STRIPE_SECRET_KEY && !!process.env.STRIPE_WEBHOOK_SECRET;
  },

  get nextAuthSecret(): string | undefined {
    return process.env.NEXTAUTH_SECRET;
  },
};
```

#### 5.2 Update billing.service.ts to use appConfig
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Replace all `process.env.STRIPE_*` references with `appConfig.*`.

```typescript
import { appConfig } from '../../common/app-config';

// Line 23: Replace
const key = appConfig.stripeSecretKey;

// Lines 34-39: Replace
const entries: Array<[string | undefined, PlanType]> = [
  [appConfig.stripeProMonthlyPriceId, 'pro'],
  [appConfig.stripeProAnnualPriceId, 'pro'],
  [appConfig.stripeTeamMonthlyPriceId, 'team'],
  [appConfig.stripeTeamAnnualPriceId, 'team'],
  [appConfig.stripeBusinessMonthlyPriceId, 'business'],
  [appConfig.stripeBusinessAnnualPriceId, 'business'],
];

// Line 51: Replace
return !!appConfig.stripeSecretKey && Object.keys(PRICE_MAP).length > 0;
```

#### 5.3 Update stripe-webhook.service.ts to use appConfig
**File**: `apps/api/src/modules/billing/stripe-webhook.service.ts`
**Changes**: Replace `process.env.STRIPE_WEBHOOK_SECRET` with `appConfig.stripeWebhookSecret`.

```typescript
import { appConfig } from '../../common/app-config';

verifyAndConstruct(payload: Buffer | string, signature: string): Stripe.Event {
  const stripe = getStripe();
  const secret = appConfig.stripeWebhookSecret;
  if (!secret) throw new BadRequestException('Webhook secret not configured');
  return stripe.webhooks.constructEvent(payload, signature, secret);
}
```

#### 5.4 Update jwt.guard.ts to use appConfig
**File**: `apps/api/src/modules/auth/guards/jwt.guard.ts`
**Changes**: Replace `process.env.NEXTAUTH_SECRET` with `appConfig.nextAuthSecret`.

```typescript
import { appConfig } from '../../../common/app-config';

// Line 60: Replace
const secret = appConfig.nextAuthSecret;
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `billing.service.spec.ts`: Verify service uses appConfig (mock appConfig getters)
- `stripe-webhook.service.spec.ts`: Verify webhook secret read from appConfig
- `jwt.guard.spec.ts`: Verify secret read from appConfig

### Success Criteria:

#### Automated Verification:
- [ ] All tests pass
- [ ] No remaining `process.env.STRIPE` or `process.env.NEXTAUTH_SECRET` references in affected files
- [ ] TypeScript compiles

#### Manual Verification:
- [ ] Billing flow works end-to-end (Stripe checkout, webhook handling)
- [ ] Auth flow works with appConfig-sourced secret

---

## Phase 6: Hygiene Fixes (P5)

### Overview
Migrate deprecated Slack API, add parseInt validation, fix business hours race condition (if not already using ON CONFLICT).

### Implementation:

#### 6.1 Migrate Slack files.upload to files.getUploadURLExternal
**File**: `apps/api/src/modules/integrations/providers/slack.provider.ts`
**Changes**: Replace deprecated `files.upload` with the three-step `files.getUploadURLExternal` flow.

**Critical implementation note**: `BaseProvider.httpPost()` (in `base.provider.ts:38-58`) ALWAYS calls `JSON.stringify(body)` and sets `Content-Type: application/json`. Step 2 (uploading raw file content) CANNOT use `this.httpPost()` — it requires a direct `fetch()` call with raw body. Add a `httpUploadRaw()` helper or use `fetch()` directly for Step 2.

```typescript
case 'upload_file': {
  // Step 1: Get upload URL (JSON request — httpPost is fine)
  const urlRes = await this.httpPost('https://slack.com/api/files.getUploadURLExternal', {
    filename: params.filename,
    length: Buffer.byteLength(params.content, 'utf8'),
  }, h) as { ok: boolean; upload_url?: string; file_id?: string; error?: string };

  if (!urlRes.ok || !urlRes.upload_url || !urlRes.file_id) {
    return { success: false, error: urlRes.error ?? 'Failed to get upload URL' };
  }

  // Step 2: Upload raw file content — CANNOT use this.httpPost() (it JSON-serializes)
  // Must include AbortController timeout (consistent with BaseProvider.httpPost pattern)
  const uploadController = new AbortController();
  const uploadTimeout = setTimeout(() => uploadController.abort(), 30_000);
  try {
    const uploadRes = await fetch(urlRes.upload_url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: Buffer.from(params.content, 'utf8'),
      signal: uploadController.signal,
    });
    if (!uploadRes.ok) {
      return { success: false, error: `Upload failed: HTTP ${uploadRes.status}` };
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return { success: false, error: 'Upload timed out after 30s' };
    }
    throw err;
  } finally {
    clearTimeout(uploadTimeout);
  }

  // Step 3: Complete the upload and share to channel (JSON request — httpPost is fine)
  const completeRes = await this.httpPost('https://slack.com/api/files.completeUploadExternal', {
    files: [{ id: urlRes.file_id }],
    channel_id: params.channel,
  }, h) as { ok: boolean; error?: string };

  return completeRes.ok
    ? { success: true, data: { uploaded: true, fileId: urlRes.file_id } }
    : { success: false, error: completeRes.error ?? 'Failed to complete upload' };
}
```

**Pre-deployment**: Verify Slack app OAuth scopes include `files:write` (covers both old and new upload APIs). The new API does not require additional scopes beyond what `files.upload` needed.

#### 6.2 Replace parseInt with Zod in rules controller
**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Changes**: Replace raw `parseInt` with proper Zod validation. Place the schema as a file-level constant (consistent with other controllers that define validation schemas at module scope).

```typescript
import { z } from 'zod';
import { validate } from '../../../common/validate';

// File-level schema (consistent with other controller validation patterns)
const evaluationsLimitSchema = z.coerce.number().int().min(1).max(100).default(30);

@Get(':id/evaluations')
async getEvaluations(
  @Req() req: AuthenticatedRequest,
  @Param('id') id: string,
  @Query('limit') limitParam?: string,
) {
  const rule = await this.rulesService.findByIdAndOrg(id, req.user.orgId);
  if (!rule) return { evaluations: [] };
  // Use safeParse + validate() (codebase convention) — returns 400, not 500
  const limit = validate(evaluationsLimitSchema, limitParam ?? 30);
  const evaluations = await this.executionsService.findByRule(rule.id, req.user.orgId, limit);
  return { evaluations };
}
```

**Note**: The `validate()` helper at `apps/api/src/common/validate.ts` uses `safeParse()` internally and throws `AppException` with status 400 on invalid input. Raw `.parse()` throws `ZodError` which the global exception filter catches as a generic 500 — always use `validate()` instead.

#### 6.3 Add NaN check for quiet hours parseInt
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: Add validation for quiet hours parsing (lines 1006-1007).

```typescript
// Before:
const start = parseInt(qh.start ?? '21', 10);
const end = parseInt(qh.end ?? '8', 10);

// After:
const rawStart = parseInt(qh.start ?? '21', 10);
const rawEnd = parseInt(qh.end ?? '8', 10);
const start = Number.isNaN(rawStart) ? 21 : Math.min(Math.max(rawStart, 0), 23);
const end = Number.isNaN(rawEnd) ? 8 : Math.min(Math.max(rawEnd, 0), 23);
```

#### 6.4 Business hours upsert — VERIFIED, NO CHANGE NEEDED
**File**: `apps/api/src/modules/schedules/business-hours.service.ts`
**Status**: The code already uses `INSERT...ON CONFLICT DO UPDATE` via Drizzle's `onConflictDoUpdate()`. The issue description's claim of "read-then-write upsert without INSERT...ON CONFLICT" is stale — this was likely fixed in a prior commit. Cache invalidation after write is the correct pattern (invalidate-on-write, not TTL-based).

**No code changes required.** Item closed.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `slack.provider.spec.ts`: Verify upload uses `files.getUploadURLExternal` flow; verify error handling at each step
- `rules.controller.spec.ts`: Verify invalid limit params (NaN, negative, >100) are safely handled
- `notifications.service.spec.ts`: Verify NaN quiet hours default to 21/8; verify clamping to 0-23 range

#### Integration Tests:
- Slack file upload with mocked API responses completes three-step flow

### Success Criteria:

#### Automated Verification:
- [ ] All tests pass
- [ ] No `files.upload` references in slack provider
- [ ] No raw `parseInt` without validation in affected files
- [ ] Lint/type checking passes

#### Manual Verification:
- [ ] Slack file upload works with new API flow
- [ ] Rules evaluations endpoint handles malformed `limit` param gracefully

---

## Testing Strategy

Tests are written TDD-style alongside each phase. Each phase's tests must pass before moving to the next phase.

**Test runner**: `pnpm --filter @tinyops/api test`
**Lint**: `pnpm --filter @tinyops/api lint`
**Type check**: `pnpm --filter @tinyops/api build` (or `tsc --noEmit`)

Use the `manage-tests` skill when writing test files to ensure they follow established patterns.

## Performance Considerations

- Rate limiting checks (Phase 1) add one Redis call per webhook request — acceptable for the security benefit
- Transaction wrapping (Phase 2) adds negligible overhead vs. the partial-state corruption risk
- `recentEvents` (Phase 3) is in-memory (no DB query) — negligible overhead, just array slice
- Slack three-step upload (Phase 6) adds 2 HTTP calls vs. 1 — acceptable for API compliance

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No loops introduced |
| QR-002: All queries must have limits | Yes | recentEvents is in-memory (capped at 20 entries); all DB queries in plan have explicit limits |
| QR-003: No raw parseInt | Yes | Phase 6 replaces all raw parseInt with Zod or NaN-safe fallbacks |
| QR-004: JSONB columns must have typed access | Yes | Export removes JSONB config from output; digest uses typed metadata |
| QR-005: Rate limiting must fail closed | Yes | New rate limits return 429 (deny), not skip |
| QR-006: Dedup/idempotency must respect TTL | No | Not applicable |
| QR-007: Token validation must check format | No | Not applicable |
| QR-008: Public endpoints must have rate limiting | Yes | Phase 1 adds rate limiting to webhook + Stripe endpoints |
| QR-009: Fire-and-forget must have error logging | Yes | Phase 4 adds `.catch(logger.error)` to all audit writes |
| QR-010: Loops/waits must have timeouts | No | Not applicable |
| QR-011: DB commit must not precede fallible side-effects | Yes | Phase 2.3 catches delivery recording failure after successful processing |
| QR-012: No hardcoded string literals for enum-like values | Yes | Notification category uses correct constant |
| QR-013: Use centralized config, not process.env | Yes | Phase 5 moves all Stripe + auth env vars to appConfig |
| QR-014: Never conflate distinct states | Yes | Phase 3.3 separates email failure from purge failure |
| QR-015: Bulk-load before loop | No | Not applicable |

## Migration Notes

- No database migrations required
- No breaking API changes (rate limiting is additive)
- Slack API migration may require updated OAuth scopes if `files:write` scope was previously only for `files.upload` — verify Slack app permissions include upload URL access
- appConfig changes are backwards-compatible (getters read same env vars)

## References

- Original issue: GitHub #371
- Quality rules: `docs/context/quality-rules.md`
- Audit baseline: `docs/context/audit-baseline.md`
- App config pattern: `apps/api/src/common/app-config.ts`
- Audit writer pattern: `apps/api/src/common/services/audit-writer.service.ts`
- Rate limiter: `apps/api/src/modules/webhooks/webhook-rate-limiter.ts`
- Transaction pattern: `apps/api/src/modules/team/team.service.ts:446+`
- Enforcement pipeline: `apps/api/src/modules/policies/enforcement.service.ts`
