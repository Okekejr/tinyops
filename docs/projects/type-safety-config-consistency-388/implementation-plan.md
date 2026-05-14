## AI Context Summary

- **Purpose**: Fix cross-cutting consistency issues: JSONB type safety, hardcoded strings, centralized config, and standardized error responses
- **Use When**: Implementing issue #388 tech debt cleanup
- **Key Components**: worker-main.ts, webhook.service.ts, vercel.provider.ts, app-config.ts, throttle guards, @tinyops/shared constants
- **Critical Dependencies**: AppException, appConfig, ErrorCode, WEBHOOK_DELIVERY_STATUS, GlobalExceptionFilter
- **Common Patterns**: Zod safeParse for JSONB, appConfig typed getters, AppException with structured error codes
- **Related Files**: docs/context/quality-rules.md (QR-004, QR-012, QR-013), apps/api/src/common/app-exception.ts, packages/shared/src/constants/

# [TECH-DEBT] Type Safety, Hardcoded Strings & Config Consistency

## Skills To Be Used

- **manage-tests**: Use when updating webhook.service.test.ts to reference constants instead of raw strings

## Overview

Fix 5 categories of consistency debt identified in issue #388. All required infrastructure already exists (AppException, appConfig, ErrorCode, WEBHOOK_DELIVERY_STATUS). This is pure consolidation — no new architecture.

## Current State Analysis

### Key Discoveries:
- `apps/api/src/worker-main.ts:126,175,179,189,225,226,278` — 7 JSONB column casts using `as T` without runtime validation (QR-004 violations)
- `apps/api/src/worker-main.ts:430` — unsafe double-cast `(purgeResult as unknown as { rowCount: number }).rowCount`
- `apps/api/src/modules/integrations/providers/vercel.provider.ts:43-96` — 8 external API response casts without Zod validation
- `apps/api/src/modules/webhooks/webhook.service.ts` — 11 raw string status literals (`'rejected'`, `'disabled'`, `'duplicate'`, `'accepted'`) not using `WEBHOOK_DELIVERY_STATUS`
- `apps/api/src/main.ts:44,60` — direct `process.env.REDIS_URL` and `process.env.PORT`
- `apps/api/src/worker-main.ts:33` — direct `process.env.REDIS_URL`
- `apps/api/src/modules/integrations/base.provider.ts:26,42` — hardcoded `10_000` timeout default
- `apps/api/src/modules/integrations/integrations.service.ts:291` — hardcoded `3000` health check timeout
- `apps/api/src/modules/integrations/providers/slack.provider.ts:86` — hardcoded `30_000` upload timeout
- 4 throttle guards use `HttpException` instead of `AppException`: simple-throttle, account-deletion-throttle, unsubscribe-throttle, resend-webhook-throttle
- 6 throttle guards use `response: any` instead of typed `Response`
- `WEBHOOK_DELIVERY_STATUS` exists but is missing `REJECTED`, `DISABLED`, and `DUPLICATE` values
- `WEBHOOK_DELIVERY_STATUS` is exported from `@tinyops/shared` but **never imported** in the API

## What We're NOT Doing

- Adding user-facing notifications for worker validation failures (tracked separately in #389)
- Adding "last successful run" indicator to UI (separate feature)
- Building a frontend `useErrorHandler` hook (frontend concern, separate PR)
- Changing the worker architecture or job processing logic
- Refactoring provider method signatures or the BaseProvider class beyond timeouts

## Implementation Approach

One PR with 5 atomic commits, ordered by risk (highest-risk fixes first):

1. **JSONB validation** — Add Zod schemas, replace unsafe casts with safeParse
2. **Vercel provider validation** — Add Zod schemas for external API responses
3. **Webhook string constants** — Complete WEBHOOK_DELIVERY_STATUS, replace all raw strings
4. **appConfig consolidation** — Add port, redisUrl, http timeout getters; replace all direct process.env
5. **Guard standardization** — Type `response: any` → `Response`, HttpException → AppException

---

## Phase 1: JSONB Column Validation in Worker

### Overview
Replace 7 unsafe `as T` JSONB casts in worker-main.ts with Zod schemas that validate at runtime. On validation failure, log a structured error and mark the execution as failed with a user-friendly message.

### Implementation:

#### 1. Create Zod schemas for JSONB columns
**File**: `apps/api/src/worker-main.ts` (add at top, after imports)

```typescript
import { z } from 'zod';

const TriggerConfigSchema = z.object({
  type: z.string(),
  cron: z.string().optional(),
  interval: z.string().optional(),
});

const ConditionConfigSchema = z.object({
  provider: z.string(),
  check: z.string(),
  operator: z.string(),
  value: z.unknown(),
  repo: z.string().optional(),
  channel: z.string().optional(),
}).nullable();

const ActionConfigSchema = z.object({
  provider: z.string(),
  method: z.string(),
  params: z.record(z.unknown()),
  repo: z.string().optional(),
});

const RecurrenceRuleSchema = z.object({
  daysOfWeek: z.array(z.number()),
  startTime: z.string(),
  endTime: z.string(),
});
```

#### 2. Replace casts in `registerAllRulesFromDb` (line 126)
**File**: `apps/api/src/worker-main.ts`

Replace:
```typescript
const triggerConfig = rule.triggerConfig as { type: string; cron?: string; interval?: string };
```

With:
```typescript
const parsed = TriggerConfigSchema.safeParse(rule.triggerConfig);
if (!parsed.success) {
  logger.error({ ruleId: rule.id, error: parsed.error.message }, 'Invalid triggerConfig in DB — skipping rule registration');
  continue;
}
const triggerConfig = parsed.data;
```

#### 3. Replace casts in rule execution processor (lines 175, 179, 189, 225, 226, 278)
**File**: `apps/api/src/worker-main.ts`

**Line 175** — `rule.scheduleGuard as ScheduleGuard | null`:
This cast is acceptable because `ScheduleGuard` is already a typed interface from `@tinyops/shared` and the column uses `.$type<ScheduleGuard>()`. Keep as-is (no raw `any` cast).

**Line 179** — `bh.schedule as BusinessHoursSchedule | null`:
Same — typed via Drizzle schema. Keep as-is.

**Line 189** — `w.recurrenceRule as { daysOfWeek: number[]; startTime: string; endTime: string }`:
Replace with:
```typescript
const recParsed = RecurrenceRuleSchema.safeParse(w.recurrenceRule);
if (!recParsed.success) {
  logger.warn({ freezeWindowId: w.id, error: recParsed.error.message }, 'Invalid recurrenceRule — skipping window');
  continue;
}
const recRule = recParsed.data;
```

**Line 225** — `rule.conditionConfig as { provider: string; check: string; operator: string; value: unknown } | null`:
Replace with:
```typescript
const condParsed = ConditionConfigSchema.safeParse(rule.conditionConfig);
if (!condParsed.success && rule.conditionConfig != null) {
  throw new Error(`Invalid conditionConfig: ${condParsed.error.message}`);
}
const conditionConfig = condParsed.success ? condParsed.data : null;
```

**Line 226** — `rule.actionConfig as { provider: string; method: string; params: Record<string, unknown> }`:
Replace with:
```typescript
const actParsed = ActionConfigSchema.safeParse(rule.actionConfig);
if (!actParsed.success) {
  throw new Error(`Invalid actionConfig: ${actParsed.error.message}`);
}
const actionConfig = actParsed.data;
```

**Line 278** — `rule.actionConfig as { provider: string; method: string }` (shadow mode):
Replace with:
```typescript
const actionCfg = actParsed.data;
```
(Reuse the already-parsed `actParsed` from line 226 above — it's in the same scope.)

#### 4. Fix unsafe double-cast for purge result (line 430)
**File**: `apps/api/src/worker-main.ts`

Replace:
```typescript
const purged = (purgeResult as unknown as { rowCount: number }).rowCount ?? 0;
```

With:
```typescript
const purged = (purgeResult as { count: number }).count ?? 0;
```

(With `drizzle-orm/postgres-js`, `db.delete().where()` without `.returning()` returns a `postgres.RowList<never[]>` where `.count` holds the affected row count.)

#### 5. Add JSONB validation error pattern to `sanitizeExecutionError`
**File**: `apps/api/src/worker-main.ts` (in the `sanitizeExecutionError` function, before the final fallback)

Add:
```typescript
if (raw.includes('Invalid') && (raw.includes('Config') || raw.includes('validation failed'))) return 'Rule configuration is corrupted. Edit and re-save the rule to fix it.';
```

This ensures users get an actionable message when JSONB validation fails, instead of the generic "Unexpected error during execution. Contact support."

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Each Zod schema validates correct input and rejects malformed input
- `registerAllRulesFromDb` skips rules with invalid triggerConfig (doesn't throw)
- Rule execution fails gracefully when conditionConfig is malformed
- Rule execution fails gracefully when actionConfig is malformed

#### Integration Tests:
- Worker processes a rule with valid JSONB configs end-to-end
- Worker marks execution as FAILURE when JSONB validation fails

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm tsc --noEmit` passes with no errors
- [ ] All existing worker tests pass
- [ ] New schema validation tests pass

#### Manual Verification:
- [ ] Worker starts successfully with existing DB data
- [ ] Rules with valid configs execute normally
- [ ] A rule with corrupted triggerConfig is skipped with error log (not crash)

---

## Phase 2: Vercel Provider Response Validation

### Overview
Add Zod schemas for Vercel API responses. On validation failure, return a structured error instead of silently accessing undefined properties.

### Implementation:

#### 1. Create response schemas
**File**: `apps/api/src/modules/integrations/providers/vercel.provider.ts` (add after imports)

```typescript
import { z } from 'zod';

const VercelBillingResponseSchema = z.object({
  totalAmount: z.number().optional(),
  projectedAmount: z.number().optional(),
});

const VercelDeploymentSchema = z.object({
  uid: z.string(),
  url: z.string().optional(),
  state: z.string().optional(),
  createdAt: z.union([z.number(), z.string()]).optional(),
  created: z.union([z.number(), z.string()]).optional(),
  meta: z.record(z.unknown()).optional(),
});

const VercelDeploymentsResponseSchema = z.object({
  deployments: z.array(VercelDeploymentSchema).default([]),
});

const VercelUsageResponseSchema = z.object({
  bandwidth: z.object({ total: z.number() }).optional(),
  serverlessFunctionExecution: z.object({ total: z.number() }).optional(),
});
```

#### 2. Add a helper for safe parsing with readable errors
**File**: `apps/api/src/modules/integrations/providers/vercel.provider.ts` (add after schemas)

```typescript
function parseResponse<T>(schema: z.ZodType<T>, raw: unknown, context: string): T {
  const result = schema.safeParse(raw);
  if (!result.success) {
    throw new Error(`Vercel API response validation failed (${context}): ${result.error.issues.map(i => i.message).join(', ')}`);
  }
  return result.data;
}
```

This produces a readable single-line error that `sanitizeExecutionError` can pattern-match, rather than an unformatted ZodError stack trace.

#### 3. Replace casts in `fetchData`
**File**: `apps/api/src/modules/integrations/providers/vercel.provider.ts`

**billing.mtd / billing.projected (lines 43-44)**:
```typescript
const raw = await this.httpGet(url, h);
const data = parseResponse(VercelBillingResponseSchema, raw, 'billing');
return check === 'billing.mtd' ? (data.totalAmount ?? 0) : (data.projectedAmount ?? 0);
```

**deployment.status (line 48)**:
```typescript
const raw = await this.httpGet(url, h);
const data = parseResponse(VercelDeploymentsResponseSchema, raw, 'deployments');
return data.deployments[0]?.state ?? 'unknown';
```

**deployment.domain (line 53)**:
```typescript
const raw = await this.httpGet(url, h);
const data = parseResponse(VercelDeploymentsResponseSchema, raw, 'deployments');
return data.deployments[0]?.url ?? '';
```

**deployment.latest (lines 58-70)**:
```typescript
const raw = await this.httpGet(url, h);
const data = parseResponse(VercelDeploymentsResponseSchema, raw, 'deployments');
const d = data.deployments[0];
if (!d) return null;
return {
  uid: d.uid,
  url: d.url,
  state: d.state,
  createdAt: d.createdAt ?? d.created,
  commitSha: d.meta?.githubCommitSha ?? null,
  commitMessage: d.meta?.githubCommitMessage ?? 'Manual deployment',
  commitAuthor: d.meta?.githubCommitAuthorName ?? 'Unknown',
};
```

**deployment.list (lines 73-86)**:
```typescript
const raw = await this.httpGet(url, h);
const data = parseResponse(VercelDeploymentsResponseSchema, raw, 'deployments');
return data.deployments.map((d) => ({
  uid: d.uid,
  url: d.url,
  state: d.state,
  createdAt: d.createdAt ?? d.created,
  commitSha: d.meta?.githubCommitSha ?? null,
  commitMessage: d.meta?.githubCommitMessage ?? 'Manual deployment',
  commitAuthor: d.meta?.githubCommitAuthorName ?? 'Unknown',
}));
```

**usage.bandwidth (line 91)**:
```typescript
const raw = await this.httpGet(url, h);
const data = parseResponse(VercelUsageResponseSchema, raw, 'usage');
return (data.bandwidth?.total ?? 0) / (1024 * 1024 * 1024);
```

**usage.serverless_invocations (line 96)**:
```typescript
const raw = await this.httpGet(url, h);
const data = parseResponse(VercelUsageResponseSchema, raw, 'usage');
return data.serverlessFunctionExecution?.total ?? 0;
```

#### 4. Replace casts in `executeAction` (lines 111, 127, 134)
Apply same `parseResponse(VercelDeploymentsResponseSchema, raw, 'deployments')` pattern for the redeploy and rollback methods.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- VercelBillingResponseSchema accepts valid billing response
- VercelDeploymentsResponseSchema rejects non-object responses
- Provider throws ZodError (caught by BaseProvider) when API returns unexpected shape

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] Existing integration tests pass
- [ ] New schema tests pass

#### Manual Verification:
- [ ] Vercel check executes successfully with live credentials
- [ ] A mocked malformed response produces a clear error (not `undefined is not a function`)

---

## Phase 3: Webhook Delivery Status Constants

### Overview
Complete `WEBHOOK_DELIVERY_STATUS` in `@tinyops/shared` with missing values and replace all 11 raw string instances in webhook.service.ts.

### Implementation:

#### 1. Add missing constants
**File**: `packages/shared/src/constants/webhook-delivery-status.ts`

```typescript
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
```

#### 2. Replace all raw strings in webhook.service.ts
**File**: `apps/api/src/modules/webhooks/webhook.service.ts`

Add import:
```typescript
import { RULE_MODES, WEBHOOK_DELIVERY_STATUS } from '@tinyops/shared';
```

Replace each instance:
- Lines 67, 84, 99, 124, 147, 173, 266: `status: 'rejected'` → `status: WEBHOOK_DELIVERY_STATUS.REJECTED`
- Line 188: `status: 'disabled'` → `status: WEBHOOK_DELIVERY_STATUS.DISABLED`
- Line 220: `status: rateCheck.mode === 'memory-fallback' ? 'throttled_degraded' : 'rate_limited'` → `status: rateCheck.mode === 'memory-fallback' ? WEBHOOK_DELIVERY_STATUS.THROTTLED_DEGRADED : WEBHOOK_DELIVERY_STATUS.RATE_LIMITED`
- Line 252: `status: 'duplicate'` → `status: WEBHOOK_DELIVERY_STATUS.DUPLICATE`
- Line 294: `status: 'accepted'` → `status: WEBHOOK_DELIVERY_STATUS.ACCEPTED`

#### 3. Update test file to use constants
**File**: `apps/api/src/modules/webhooks/webhook.service.test.ts`

Import `WEBHOOK_DELIVERY_STATUS` and replace all raw string assertions with constant references.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- All existing webhook.service.test.ts tests pass with constants
- WEBHOOK_DELIVERY_STATUS has all expected keys

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles
- [ ] All webhook service tests pass
- [ ] No raw delivery status strings remain in webhook.service.ts (grep verification)

#### Manual Verification:
- [ ] Webhook delivery creates records with correct status values

---

## Phase 4: Centralized Configuration

### Overview
Add `port`, `redisUrl`, and HTTP timeout config to appConfig. Replace all direct `process.env.REDIS_URL` and `process.env.PORT` access. Centralize hardcoded timeout values.

### Implementation:

#### 1. Extend appConfig
**File**: `apps/api/src/common/app-config.ts`

Add these getters:
```typescript
get port(): number {
  const raw = process.env.PORT;
  if (!raw) return 3001;
  const parsed = parseInt(raw, 10);
  return Number.isNaN(parsed) ? 3001 : parsed;
},
get redisUrl(): string | undefined {
  return process.env.REDIS_URL;
},
http: Object.freeze({
  defaultTimeoutMs: 10_000,
  healthCheckTimeoutMs: 3_000,
  fileUploadTimeoutMs: 30_000,
}),
```

#### 2. Replace direct env access in main.ts
**File**: `apps/api/src/main.ts`

**Line 44** — Replace `if (process.env.REDIS_URL)` with:
```typescript
if (appConfig.redisUrl) {
```

**Line 46** — Replace `new IORedis(process.env.REDIS_URL, ...)` with:
```typescript
const redis = new IORedis(appConfig.redisUrl, { maxRetriesPerRequest: null });
```

**Line 60** — Replace `const port = process.env.PORT ?? 3001` with:
```typescript
const port = appConfig.port;
```

#### 3. Replace direct env access in worker-main.ts
**File**: `apps/api/src/worker-main.ts`

Add import at the top of the file (with other imports, e.g. after the `logger` import on line 4):
```typescript
import { appConfig } from './common/app-config';
```

**Line 33** — Replace:
```typescript
const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
```

With:
```typescript
const redisUrl = appConfig.redisUrl ?? 'redis://localhost:6379';
```

#### 4. Replace hardcoded timeouts in base.provider.ts
**File**: `apps/api/src/modules/integrations/base.provider.ts`

**Lines 26, 42** — Replace default parameter `timeoutMs = 10_000` with:
```typescript
import { appConfig } from '../../common/app-config';
// In method signatures:
timeoutMs = appConfig.http.defaultTimeoutMs
```

#### 5. Replace hardcoded timeout in integrations.service.ts
**File**: `apps/api/src/modules/integrations/integrations.service.ts`

**Line 291** — Replace `3000` with:
```typescript
appConfig.http.healthCheckTimeoutMs
```

#### 6. Replace hardcoded timeout in slack.provider.ts
**File**: `apps/api/src/modules/integrations/providers/slack.provider.ts`

**Line 86** — Replace `30_000` with:
```typescript
appConfig.http.fileUploadTimeoutMs
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `appConfig.port` returns 3001 when PORT is unset
- `appConfig.port` returns parsed integer when PORT is set
- `appConfig.redisUrl` returns undefined when REDIS_URL is unset
- `appConfig.http.defaultTimeoutMs` returns 10000

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles
- [ ] No direct `process.env.PORT` or `process.env.REDIS_URL` in main.ts or worker-main.ts (grep verification)
- [ ] All existing tests pass

#### Manual Verification:
- [ ] API starts on configured port
- [ ] Worker connects to Redis using appConfig value
- [ ] Integration health checks respect the configured timeout

---

## Phase 5: Throttle Guard Standardization

### Overview
Replace `response: any` with typed `Response` from express. Replace `HttpException` with `AppException` using `ErrorCode.RATE_LIMITED` in the 4 inconsistent guards.

### Implementation:

#### 1. Fix simple-throttle.guard.ts
**File**: `apps/api/src/common/guards/simple-throttle.guard.ts`

Add imports:
```typescript
import { Response } from 'express';
import { AppException } from '../app-exception';
import { ErrorCode } from '@tinyops/shared';
```

**Line 45 (Redis path)** — Replace `throw new HttpException(...)` with:
```typescript
const ttl = await this.redis!.ttl(redisKey);
throw new AppException({
  code: ErrorCode.RATE_LIMITED,
  message: 'Rate limit reached. Try again in a moment.',
  status: HttpStatus.TOO_MANY_REQUESTS,
  recoverable: true,
  recoveryHint: 'This limit resets automatically.',
  details: { retryAfter: Math.max(ttl, 1), retryAt: new Date(Date.now() + Math.max(ttl, 1) * 1000).toISOString() },
});
```

**Line 68 (fallback path)** — Replace `throw new HttpException(...)` with:
```typescript
const retryAfter = Math.ceil((entry.resetAt - Date.now()) / 1000);
throw new AppException({
  code: ErrorCode.RATE_LIMITED,
  message: 'Rate limit reached. Try again in a moment.',
  status: HttpStatus.TOO_MANY_REQUESTS,
  recoverable: true,
  recoveryHint: 'This limit resets automatically.',
  details: { retryAfter: Math.max(retryAfter, 1), retryAt: new Date(Date.now() + Math.max(retryAfter, 1) * 1000).toISOString() },
});
```

Note: All guards include both `retryAfter` (actual seconds remaining, not window size) and `retryAt` (ISO timestamp) so the frontend can display either a countdown or a clock time.

#### 2. Fix account-deletion-throttle.guard.ts
**File**: `apps/api/src/common/guards/account-deletion-throttle.guard.ts`

Add imports:
```typescript
import { Response } from 'express';
import { AppException } from '../app-exception';
import { ErrorCode } from '@tinyops/shared';
```

**Lines 50, 73** — Change `response: any` → `response: Response`

**Lines 57-63 (Redis path)** — Replace the entire `if (count > MAX_HITS) { ... }` block (which includes `response.setHeader` + `throw HttpException`) with just the throw (header now set centrally by GlobalExceptionFilter):
```typescript
if (count > MAX_HITS) {
  const ttl = await this.redis!.ttl(redisKey);
  throw new AppException({
    code: ErrorCode.RATE_LIMITED,
    message: 'Too many attempts. Please try again later.',
    status: HttpStatus.TOO_MANY_REQUESTS,
    recoverable: true,
    recoveryHint: 'You can only attempt this a few times per hour. Come back shortly.',
    details: { retryAfter: Math.max(ttl, 1), retryAt: new Date(Date.now() + Math.max(ttl, 1) * 1000).toISOString() },
  });
}
```

**Lines 86-92 (fallback path)** — Replace the entire `if (entry.count >= MAX_HITS) { ... }` block (remove `response.setHeader`) with:
```typescript
if (entry.count >= MAX_HITS) {
  const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
  throw new AppException({
    code: ErrorCode.RATE_LIMITED,
    message: 'Too many attempts. Please try again later.',
    status: HttpStatus.TOO_MANY_REQUESTS,
    recoverable: true,
    recoveryHint: 'You can only attempt this a few times per hour. Come back shortly.',
    details: { retryAfter: Math.max(retryAfter, 1), retryAt: new Date(Date.now() + Math.max(retryAfter, 1) * 1000).toISOString() },
  });
}
```

Note: All guards include both `retryAfter` (seconds remaining) and `retryAt` (ISO timestamp) so the frontend can display either a countdown or a clock time.

#### 3. Fix unsubscribe-throttle.guard.ts
**File**: `apps/api/src/common/guards/unsubscribe-throttle.guard.ts`

Same pattern: add imports, change `response: any` → `response: Response`, replace `HttpException` with `AppException`.

**Lines 53, 77** — `response: any` → `response: Response`

**Line 64 (Redis path)** — Replace with:
```typescript
const ttl = await this.redis!.ttl(redisKey);
throw new AppException({
  code: ErrorCode.RATE_LIMITED,
  message: 'Too many requests. Please try again shortly.',
  status: HttpStatus.TOO_MANY_REQUESTS,
  recoverable: true,
  recoveryHint: 'Wait a moment before trying again.',
  details: { retryAfter: Math.max(ttl, 1), retryAt: new Date(Date.now() + Math.max(ttl, 1) * 1000).toISOString() },
});
```

**Line 93 (fallback path)** — Replace with:
```typescript
const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
throw new AppException({
  code: ErrorCode.RATE_LIMITED,
  message: 'Too many requests. Please try again shortly.',
  status: HttpStatus.TOO_MANY_REQUESTS,
  recoverable: true,
  recoveryHint: 'Wait a moment before trying again.',
  details: { retryAfter: Math.max(retryAfter, 1), retryAt: new Date(Date.now() + Math.max(retryAfter, 1) * 1000).toISOString() },
});
```

#### 4. Fix resend-webhook-throttle.guard.ts
**File**: `apps/api/src/common/guards/resend-webhook-throttle.guard.ts`

Same pattern.

**Lines 58, 79** — `response: any` → `response: Response`

**Line 66 (Redis path)** — Replace with:
```typescript
const ttl = await this.redis!.ttl(redisKey);
throw new AppException({
  code: ErrorCode.RATE_LIMITED,
  message: 'Too many requests. Please try again shortly.',
  status: HttpStatus.TOO_MANY_REQUESTS,
  recoverable: true,
  recoveryHint: 'Webhook processing is rate-limited. Retry shortly.',
  details: { retryAfter: Math.max(ttl, 1), retryAt: new Date(Date.now() + Math.max(ttl, 1) * 1000).toISOString() },
});
```

**Line 96 (fallback path)** — Replace with:
```typescript
const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
throw new AppException({
  code: ErrorCode.RATE_LIMITED,
  message: 'Too many requests. Please try again shortly.',
  status: HttpStatus.TOO_MANY_REQUESTS,
  recoverable: true,
  recoveryHint: 'Webhook processing is rate-limited. Retry shortly.',
  details: { retryAfter: Math.max(retryAfter, 1), retryAt: new Date(Date.now() + Math.max(retryAfter, 1) * 1000).toISOString() },
});
```

#### 5. Fix `response: any` in remaining guards (already using AppException)
**Files**: integrations-public-throttle.guard.ts, transfer-undo-throttle.guard.ts, preview-check-throttle.guard.ts

Only change: `response: any` → `response: Response` (add `import { Response } from 'express'`).

#### 6. Preserve HTTP `Retry-After` header via GlobalExceptionFilter
**File**: `apps/api/src/common/exception-filter.ts`

The existing guards set `response.setHeader('Retry-After', ...)` before throwing. After switching to AppException (which puts `retryAfter` in `details`), the HTTP header would be lost. RFC 6585 requires `Retry-After` on 429 responses for standards-compliant clients.

Add after `recoveryUrl` extraction (line 84), before constructing the response body:
```typescript
if (exception instanceof AppException && exception.errorDetails?.retryAfter) {
  response.setHeader('Retry-After', String(exception.errorDetails.retryAfter));
}
```

This ensures the HTTP header is always set when `details.retryAfter` is present, without requiring individual guards to manually set it. Existing guards that currently call `response.setHeader` before throwing can remove that call — the filter handles it centrally.

**Important**: Remove `response.setHeader('Retry-After', ...)` from account-deletion-throttle, unsubscribe-throttle, and resend-webhook guards (they currently set it before throwing). The filter now handles this centrally.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Each guard throws AppException with code `RATE_LIMITED`
- AppException includes `retryAfter` in details
- AppException includes `recoveryHint`
- Response type accepts express Response object

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles with no `any` in guard method signatures
- [ ] Grep confirms zero `HttpException` in throttle guards
- [ ] All existing guard tests pass (may need assertion updates for structured error shape)

#### Manual Verification:
- [ ] Hitting a rate limit returns structured JSON with `code`, `recoveryHint`, `details.retryAfter`
- [ ] Frontend can parse the error response consistently

---

## Testing Strategy

Tests are integrated into each phase above (TDD). Key testing approach:

- **Phase 1**: Zod schema unit tests + worker integration test with malformed data
- **Phase 2**: Schema validation tests + mocked API response tests
- **Phase 3**: Update existing webhook.service.test.ts to use constants (no new test file)
- **Phase 4**: appConfig getter tests (environment variable parsing)
- **Phase 5**: Guard response shape assertions

## Performance Considerations

- Zod validation adds ~0.1ms per parse — negligible for background worker processing
- No additional DB queries introduced
- No additional network calls
- appConfig getters are synchronous property access (no performance change)

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No loop updates introduced |
| QR-002: All queries must have limits | No | No new queries |
| QR-003: No raw parseInt | Yes | `appConfig.port` uses parseInt with explicit `Number.isNaN()` check, falls back to 3001 |
| QR-004: JSONB columns must have typed access | **Yes** | Phase 1 adds Zod safeParse for all JSONB casts in worker-main |
| QR-005: Rate limiting must fail closed | No | Guards already have fallback (not changing behavior) |
| QR-009: Fire-and-forget must have error logging | No | Not adding fire-and-forget |
| QR-012: No hardcoded string literals | **Yes** | Phase 3 replaces all webhook status strings with WEBHOOK_DELIVERY_STATUS constants |
| QR-013: Use centralized config | **Yes** | Phase 4 moves all process.env access to appConfig |

## Migration Notes

- No database migrations required
- No breaking API changes (error response shape is additive — adds `code`, `recoveryHint`, `details` fields)
- Frontend can progressively adopt structured error fields
- `WEBHOOK_DELIVERY_STATUS` additions are backwards-compatible (existing values unchanged)

## Commit Strategy

```
git commit 1: "fix(worker): add Zod validation for JSONB column casts (QR-004)"
git commit 2: "fix(integrations): add Zod schemas for Vercel API responses"
git commit 3: "fix(webhooks): replace hardcoded status strings with WEBHOOK_DELIVERY_STATUS constants (QR-012)"
git commit 4: "fix(config): centralize process.env access via appConfig (QR-013)"
git commit 5: "fix(guards): standardize throttle guards on typed Response and AppException"
```

## References

- Original ticket: GitHub issue #388
- Quality rules: `docs/context/quality-rules.md` (QR-004, QR-012, QR-013)
- AppException: `apps/api/src/common/app-exception.ts`
- appConfig: `apps/api/src/common/app-config.ts`
- ErrorCode: `packages/shared/src/constants/error-codes.ts`
- WEBHOOK_DELIVERY_STATUS: `packages/shared/src/constants/webhook-delivery-status.ts`
- GlobalExceptionFilter: `apps/api/src/common/exception-filter.ts`
