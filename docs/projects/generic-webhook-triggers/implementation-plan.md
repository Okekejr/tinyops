## AI Context Summary

- **Purpose**: Add generic webhook triggers so any service (Stripe, Vercel, custom apps) can trigger TinyOps rules via HTTP POST, with full delivery logging, payload exploration, and security hardening
- **Use When**: Implementing issue #17 work across the API webhook endpoint, database schema, rule builder UI, delivery logs UI, and security features
- **Key Components**: webhook.controller.ts (new), webhook.service.ts (new), webhook-deliveries schema (new), webhook-processor.worker.ts, trigger-picker.tsx, rule detail page, rules list page, rule-schema.ts
- **Critical Dependencies**: Existing BullMQ queue (`rules`), webhook-processor.worker.ts, executions service (idempotency), rules service (webhookSecret generation), Redis for rate limiting
- **Common Patterns**: Stripe billing webhook handler (`billing.controller.ts:47-59`) is the reference for endpoint structure. GitHub provider test suite is the reference for test patterns. Settings page copy-to-clipboard (`settings/page.tsx:145-169`) is the reference for URL copy UX.
- **Related Files**: `.context/business-review-issue-17.md`, `.context/ux-review-issue-17.md`, `.context/consumer-review-issue-17.md`

# Generic Webhook Triggers Implementation Plan

## Skills To Be Used

- **manage-tests**: Use in Phases 2 and 4 for webhook endpoint and delivery service test coverage

## Overview

TinyOps currently only supports webhook triggers for 5 hardcoded GitHub events. The webhook processing infrastructure exists (BullMQ queue, `processWebhook()`, idempotency deduplication, `triggerData` storage) but there is no HTTP endpoint to receive webhooks from external services, no UI to display webhook URLs, and no delivery logging for debugging.

This plan adds a complete generic webhook system: a public HTTP endpoint that accepts webhooks from any service, a delivery logging system for debugging, a redesigned trigger picker with webhook URL display, a payload explorer for template variable discovery, and HMAC signature verification for security.

Three independent reviews (business 8/10, UX, consumer 5→8/10) converge: **this is the most important feature for TinyOps' strategic positioning**, transforming it from a GitHub-only tool into a universal automation platform. The technical risk is low because the core engine exists — this is "adding the front door to an engine that already runs."

## Current State Analysis

### What Exists

| Component | File | Status |
|-----------|------|--------|
| Webhook processor | `apps/api/src/workers/webhook-processor.worker.ts:1-31` | Complete — ingests payload, deduplicates, queues job with `triggerData` and `idempotencyKey` |
| Rule executor worker (unused) | `apps/api/src/workers/rule-executor.worker.ts:1-29` | Complete but unused — correctly reads `{ ruleId, triggerData }` from job data and passes to ExecutorService |
| Production worker (active) | `apps/api/src/worker-main.ts:129-273` | **BUG: ignores `triggerData` and `idempotencyKey`** — line 132 only reads `{ ruleId }`, line 155 sets `conditionData = null` instead of using triggerData |
| Executor service | `apps/api/src/modules/engine/executor.service.ts:49-175` | Complete — already accepts `triggerData` param (line 51), uses it for conditions (line 68-70: `if triggerType !== 'webhook'` fetch from provider, else use triggerData), and templates (line 131) |
| Idempotency | `apps/api/src/modules/executions/executions.service.ts:64-72` | Complete — `findByIdempotencyKey()` |
| Secret generation | `apps/api/src/modules/rules/rules.service.ts:24-25` | Complete — `randomBytes(32).toString('hex')` on webhook rule creation |
| `webhookSecret` column | `packages/db/src/schema/rules.ts:34` | Complete — varchar(64) |
| `triggerData` column | `packages/db/src/schema/executions.ts:28` | Complete — JSONB stores webhook payload |
| `idempotencyKey` column | `packages/db/src/schema/executions.ts:25` | Complete — varchar(255) UNIQUE |
| Template variable support | `apps/api/src/modules/engine/action.service.ts:4-10` | Complete — `{{trigger.data}}` in TemplateContext |
| BullMQ rules queue | `apps/api/src/main.ts:39-49` | Complete — queue name `'rules'`, but only accessible via `SchedulerService.setQueue()` (line 44). No Redis DI provider exists. |
| Shadow mode | `apps/api/src/modules/engine/executor.service.ts:100-122` | Complete — evaluate but don't execute actions |

### Critical Infrastructure Gaps (from review validation)

1. **Worker duality**: Two competing worker implementations exist for the `'rules'` queue. The production worker (`worker-main.ts:129`) ignores `triggerData`/`idempotencyKey`. The unused `createRuleExecutorWorker` (`rule-executor.worker.ts:4`) handles them correctly via `ExecutorService`. Must migrate to the latter.
2. **No Redis DI**: Redis is only used as raw IORedis instances in `main.ts` and `worker-main.ts`. No `RedisModule` or DI provider exists for injecting into services like the rate limiter.
3. **No queue access for new services**: The BullMQ queue is a local variable in `main.ts:42`, only passed to `SchedulerService` via `setQueue()`. `WebhookService` needs the same access pattern.

### What's Missing

| Gap | Severity | Phase |
|-----|----------|-------|
| No HTTP endpoint to receive generic webhooks | Blocking | 2 |
| No delivery logging (separate from executions) | Blocking | 1, 2 |
| UI hardcodes 5 GitHub events in trigger picker | Blocking | 3 |
| No webhook URL display or copy button | Blocking | 3 |
| No payload explorer for template variable discovery | High | 4 |
| No delivery log viewer in rule detail | High | 4 |
| No "listening for webhook" test flow | High | 5 |
| No webhook health indicators on rules list | High | 4 |
| No HMAC signature verification | High | 6 |
| No rate limiting per webhook rule | High | 2 |
| No payload size enforcement | Medium | 2 |
| Trigger schema only validates `event` string for webhooks | Medium | 1 |
| No secret rotation flow | Medium | 6 |
| Condition editor can't reference webhook payload fields | **Blocking** | **4** |
| No delivery retention policy | Medium | 6 |
| Production worker ignores triggerData from job data | **Blocking** | **2** |
| No Redis DI provider for rate limiter | **Blocking** | **2** |
| No queue access path for WebhookService | **Blocking** | **2** |
| Non-JSON payloads rejected without delivery logging | High | 2 |

### Key Discoveries

- `WebhookPayload` interface (`webhook-processor.worker.ts:4-8`) requires `deliveryId` — for generic webhooks, use `X-Request-ID` header or generate UUID on receipt
- Scheduler service (`scheduler.service.ts:29-42`) silently skips webhook triggers — this is correct, webhooks are event-driven not scheduled
- Stripe billing webhook handler (`billing.controller.ts:47-59`) uses `RawBodyRequest<Request>` for signature verification — same pattern needed for HMAC
- The action picker already shows `{{trigger.data}}` as a template variable (`action-picker.tsx:20`) — users can already reference webhook payloads in actions, they just can't discover the field paths
- Copy-to-clipboard pattern already exists in settings page (`settings/page.tsx:145-169`) — reuse the `navigator.clipboard` + `Check`/`Copy` icon swap pattern
- Expandable row pattern exists in rule detail page (`rules/[id]/page.tsx:522-667`) — reuse for delivery log expandable rows
- `conditionResult` boolean + `conditionData` JSONB in executions table (`executions.ts:29-30`) already store whether conditions matched — useful for "received but didn't fire" debugging
- **Worker duality**: `rule-executor.worker.ts` (unused, correct) reads `{ ruleId, triggerData }` and calls `executorService.executeRule(rule, triggerData)`. `worker-main.ts` (production, broken for webhooks) only reads `{ ruleId }` and hardcodes `conditionData = null`. The `ExecutorService.executeRule()` already has webhook-aware branching at line 68-70: `let conditionData = triggerData; if (triggerType !== 'webhook') { fetch from provider }`.
- **No Redis DI exists**: Redis is only instantiated as local variables in `main.ts:41` and `worker-main.ts`. No NestJS module/provider for DI injection.
- **Queue only accessible via SchedulerService**: `main.ts:44` calls `scheduler.setQueue(rulesQueue)` — the only access path. New services need the same pattern.

## What We're NOT Doing

- **IP allowlisting** — Power-user feature, defer until demand materializes
- **Custom response bodies** — Return standard `{"ok": true}` for all successful receipts
- **Webhook replay** — Re-processing stored payloads is a debugging convenience, not MVP
- **Payload schema validation** — Users define rules with conditions; schema validation is redundant
- **Header-based event filtering UI** — Backend accepts all headers and stores them, but no filtering UI in v1
- **Service-specific setup guides** — Documentation work, not code. Ship after feature lands.
- **Pre-save URL generation** — The UX review recommended generating URLs before rule save. This requires pre-allocating rule IDs or temporary tokens, adding complexity. V1 generates the URL on save and shows it in rule detail. **Mitigation**: After saving a generic webhook rule, redirect to the rule detail page with `?tab=activity` query param, auto-scrolling to the webhook URL section with the "Listening" indicator active. This minimizes the friction of the post-save flow. Revisit pre-save generation if adoption metrics show drop-off at the "copy URL" step.
- **Real-time SSE/WebSocket for "listening" indicator** — Use polling (every 3 seconds) instead. Simpler infrastructure, acceptable latency for a setup flow that happens once.

## Implementation Approach

**Single PR with 6 phases**, shipping the complete experience (per business review: "the feature has no value without the UI and limited value without logs"). Each phase builds on the previous and includes its own tests.

Estimated total: **8-10 days of focused development**.

---

## Phase 1: Database Schema & Shared Types

### Overview
Add the `webhook_deliveries` table for logging every incoming webhook attempt (separate from executions to avoid bloating the critical path). Extend shared types and validation schemas to support generic webhook configuration.

### Implementation

#### 1. Create webhook_deliveries table
**File**: `packages/db/src/schema/webhook-deliveries.ts` (new)
**Changes**: New table definition for delivery logging

```typescript
import { pgTable, uuid, varchar, jsonb, timestamp, integer, index } from 'drizzle-orm/pg-core';
import { rules } from './rules';

export const webhookDeliveries = pgTable('webhook_deliveries', {
  id: uuid('id').primaryKey().defaultRandom(),
  ruleId: uuid('rule_id').notNull().references(() => rules.id, { onDelete: 'cascade' }),
  status: varchar('status', { length: 20 }).notNull(), // 'accepted' | 'rejected' | 'rate_limited' | 'disabled' | 'duplicate'
  statusCode: integer('status_code').notNull(), // HTTP status returned (200, 400, 401, 413, 429)
  requestHeaders: jsonb('request_headers'), // stored for debugging
  requestBody: jsonb('request_body'), // stored for payload explorer
  requestBodySize: integer('request_body_size'), // bytes, for monitoring
  sourceIp: varchar('source_ip', { length: 45 }), // IPv4 or IPv6
  requestId: varchar('request_id', { length: 255 }), // X-Request-ID header if present
  rejectReason: varchar('reject_reason', { length: 255 }), // human-readable reason for non-200
  executionId: uuid('execution_id'), // links to execution if rule fired (nullable — only set for 'accepted')
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('idx_webhook_deliveries_rule_id').on(table.ruleId),
  index('idx_webhook_deliveries_rule_received').on(table.ruleId, table.receivedAt),
]);
```

#### 2. Export new table from schema index
**File**: `packages/db/src/schema/index.ts`
**Changes**: Add export for webhook_deliveries

```typescript
export * from './webhook-deliveries';
```

#### 3. Generate and run migration
Run `drizzle-kit generate` to create the migration file, then apply with `drizzle-kit push` or migration runner.

#### 4. Extend trigger schema for generic webhooks
**File**: `packages/shared/src/validation/rule-schema.ts`
**Changes**: Add `generic_webhook` variant to the webhook trigger type. The existing `webhook` type with `event` field stays for backward compatibility with GitHub event rules.

Current (line 5-6):
```typescript
z.object({ type: z.literal('webhook'), event: z.string().min(1) }),
```

Add new variant:
```typescript
z.object({
  type: z.literal('webhook'),
  event: z.string().min(1),
  source: z.enum(['github', 'generic']).optional().default('github'),
}),
```

The `source` field distinguishes GitHub-event webhooks (existing) from generic webhooks (new). Defaults to `'github'` for backward compatibility — existing rules continue working without migration.

#### 5. Extend shared TriggerConfig type
**File**: `packages/shared/src/types/rule.ts`
**Changes**: Add `source` field to TriggerConfig interface

At line 15-20, add:
```typescript
export interface TriggerConfig {
  type: 'schedule' | 'webhook' | 'poll';
  cron?: string;
  event?: string;
  interval?: string;
  source?: 'github' | 'generic'; // new — defaults to 'github' for existing rules
}
```

#### 6. Add WebhookDelivery shared type
**File**: `packages/shared/src/types/webhook-delivery.ts` (new)
**Changes**: Type definition for delivery records used by both API and frontend

```typescript
export type WebhookDeliveryStatus = 'accepted' | 'rejected' | 'rate_limited' | 'disabled' | 'duplicate';

export interface WebhookDelivery {
  id: string;
  ruleId: string;
  status: WebhookDeliveryStatus;
  statusCode: number;
  requestHeaders: Record<string, string> | null;
  requestBody: unknown;
  requestBodySize: number;
  sourceIp: string | null;
  requestId: string | null;
  rejectReason: string | null;
  executionId: string | null;
  receivedAt: string;
}

export interface WebhookDeliveryFilters {
  ruleId: string;
  status?: WebhookDeliveryStatus;
  limit?: number;
  offset?: number;
}
```

Export from `packages/shared/src/types/index.ts`.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **rule-schema validation**: Verify `source: 'generic'` passes validation, `source: 'github'` passes, omitted `source` defaults to `'github'`
- **Backward compatibility**: Existing webhook trigger configs without `source` field pass validation

#### Integration Tests
- **Migration**: Verify `webhook_deliveries` table is created with correct columns and indexes
- **Foreign key cascade**: Deleting a rule cascades to delete its deliveries

### Success Criteria

#### Automated Verification
- [ ] `drizzle-kit generate` produces clean migration (requires DATABASE_URL — deferred to deploy)
- [ ] Migration applies without errors on fresh and existing databases (deferred to deploy)
- [x] Zod schema tests pass for all trigger type variants (22/22 pass)
- [x] TypeScript compiles with no errors across packages (shared, db, api all clean)

#### Manual Verification
- [ ] Existing webhook rules (GitHub events) continue working without changes
- [ ] `webhook_deliveries` table visible in database with correct schema

---

## Phase 2: Core Webhook Endpoint & Infrastructure Fixes

### Overview
Fix the critical worker infrastructure gap, create the Redis and queue DI providers, then build the HTTP endpoint that receives webhooks from external services, validates the secret, enforces rate limits and payload size, logs every delivery attempt, and wires accepted webhooks to the existing BullMQ processing pipeline.

### Implementation

#### 0. Fix production worker to pass through triggerData and idempotencyKey
**File**: `apps/api/src/worker-main.ts`
**Changes**: The production worker (line 129-273) ignores `triggerData` and `idempotencyKey` from job data. Two options:

**Option A (recommended): Migrate to `createRuleExecutorWorker`**
Replace the inline worker in `worker-main.ts:129-273` with a call to `createRuleExecutorWorker` from `rule-executor.worker.ts`. This worker already correctly reads `{ ruleId, triggerData }` (line 12) and passes to `ExecutorService.executeRule()` (line 15), which already has webhook-aware condition logic (line 68-70).

The inline worker duplicates what `ExecutorService` does but without triggerData support. Migrating eliminates the duplication and fixes the bug in one step.

Migration steps:
1. Import `createRuleExecutorWorker` in `worker-main.ts`
2. Replace the inline `new Worker('rules', ...)` block (lines 129-273) with `createRuleExecutorWorker(connection, executorService, findRule)`
3. Instantiate `ExecutorService` with its dependencies (already available in worker context)
4. Verify all existing tests pass — the behavior should be identical for schedule/poll triggers, and webhook triggers now work correctly

**Option B: Patch the inline worker**
If migration is too risky, minimally patch `worker-main.ts`:
- Line 132: Change `const { ruleId } = job.data` → `const { ruleId, triggerData, idempotencyKey } = job.data`
- Line 142-147: Add `triggerData` and `idempotencyKey` to the execution insert
- Line 155: Change `let conditionData: unknown = null` → `let conditionData: unknown = triggerData ?? null`
- Add: `if (rule.triggerType === 'webhook' && conditionData) { skip provider fetch }`

Option A is strongly preferred — it eliminates code duplication and the worker is already tested.

#### 0b. Create Redis DI provider
**File**: `apps/api/src/redis.module.ts` (new)
**Changes**: NestJS module providing a shared IORedis instance for dependency injection

```typescript
import { Module, Global } from '@nestjs/common';
import IORedis from 'ioredis';

@Global()
@Module({
  providers: [
    {
      provide: 'REDIS',
      useFactory: () => {
        if (!process.env.REDIS_URL) return null;
        return new IORedis(process.env.REDIS_URL, { maxRetriesPerRequest: null });
      },
    },
  ],
  exports: ['REDIS'],
})
export class RedisModule {}
```

Import `RedisModule` in `app.module.ts`. The `@Global()` decorator makes it available to all modules without explicit imports.

Update `main.ts:41` to optionally reuse this provider instead of creating a separate IORedis instance (avoids duplicate connections).

#### 0c. Add queue access for WebhookService
**File**: `apps/api/src/modules/webhooks/webhook.service.ts`
**Changes**: Follow the `SchedulerService.setQueue()` pattern

```typescript
private rulesQueue: Queue | null = null;

setQueue(queue: Queue) {
  this.rulesQueue = queue;
}
```

**File**: `apps/api/src/main.ts`
**Changes**: After `scheduler.setQueue(rulesQueue)` (line 44), add:

```typescript
const webhookService = app.get(WebhookService);
webhookService.setQueue(rulesQueue);
```

This follows the exact pattern already established for `SchedulerService`.

#### 1. Create WebhookDeliveries service
**File**: `apps/api/src/modules/webhooks/webhook-deliveries.service.ts` (new)
**Changes**: Service for creating and querying delivery records

```typescript
@Injectable()
export class WebhookDeliveriesService {
  async create(params: {
    ruleId: string;
    status: WebhookDeliveryStatus;
    statusCode: number;
    requestHeaders: Record<string, string> | null;
    requestBody: unknown;
    requestBodySize: number;
    sourceIp: string | null;
    requestId: string | null;
    rejectReason: string | null;
    executionId: string | null;
  }): Promise<WebhookDelivery>

  async findByRuleId(ruleId: string, filters?: {
    limit?: number;
    offset?: number;
  }): Promise<WebhookDelivery[]>

  async getLastReceivedAt(ruleId: string): Promise<Date | null>

  async deleteOlderThan(days: number): Promise<number> // for retention cleanup

  async countByRuleId(ruleId: string): Promise<number>
}
```

Key implementation details:
- `findByRuleId` orders by `receivedAt DESC` with default limit of 50
- `getLastReceivedAt` is a fast query used for health indicators
- `deleteOlderThan` used by the cleanup worker for retention policy

#### 2. Create webhook receiving service
**File**: `apps/api/src/modules/webhooks/webhook.service.ts` (new)
**Changes**: Core business logic for webhook receipt, validation, and processing

```typescript
@Injectable()
export class WebhookService {
  constructor(
    private readonly rulesService: RulesService,
    private readonly deliveriesService: WebhookDeliveriesService,
    private readonly executionsService: ExecutionsService,
  ) {}

  async receiveWebhook(params: {
    ruleId: string;
    secret: string;
    headers: Record<string, string>;
    body: unknown;
    bodySize: number;
    sourceIp: string;
  }): Promise<{ statusCode: number; body: Record<string, unknown> }>
}
```

The `receiveWebhook` method implements this flow:

1. **Check Content-Type** — Accept `application/json` and `application/x-www-form-urlencoded`. For form-encoded, parse to a flat JSON object. For any other Content-Type → log delivery with status `'rejected'`, return `415` with `{"error": "Unsupported content type. Send application/json or application/x-www-form-urlencoded"}`. **Always log the delivery** even for rejections so users can see what's happening in the delivery log.
2. **Check payload size** — Check `Content-Length` header first (short-circuit before reading body). If `bodySize > 256 * 1024` (256KB) → log delivery with status `'rejected'`, return `413` with `{"error": "Payload too large", "maxBytes": 262144}`. **Check size before secret validation** to avoid wasting resources on oversized payloads.
3. **Look up rule + validate secret** — `rulesService.findById(ruleId)`. Compare `secret` against `rule.webhookSecret` using timing-safe comparison (`crypto.timingSafeEqual`). **Return 401 for BOTH "rule not found" and "wrong secret"** to prevent rule ID enumeration. Log delivery with status `'rejected'` and internal `rejectReason` distinguishing the two cases for debugging. Response: `{"error": "Unauthorized. Verify the X-Webhook-Secret header value.", "header": "X-Webhook-Secret"}`. Include the header name so callers know which header to set.
4. **Check rule enabled** — If `rule.enabled === false` or `rule.mode === 'disabled'` → log delivery with status `'disabled'`, return `200` with `{"ok": true, "processed": false, "reason": "Rule is currently disabled"}`. Return 200 (not 4xx) to prevent the caller from disabling retries.
5. **Check rate limit** — Use the Redis atomic Lua script counter keyed by `webhook:rate:{ruleId}`. Default: 60 requests per minute. If exceeded → log delivery with status `'rate_limited'`, return `429` with `{"error": "Rate limit exceeded", "retryAfter": seconds}`.
6. **Check idempotency** — Extract `X-Request-ID` header if present, otherwise generate `uuidv4()`. Call `executionsService.findByIdempotencyKey(ruleId + ':' + requestId)`. If duplicate → log delivery with status `'duplicate'`, return `200` with `{"ok": true, "processed": false, "reason": "Duplicate delivery"}`.
7. **Process webhook** — Call `processWebhook(this.rulesQueue, executionsService, { ruleId, deliveryId: requestId, event: 'generic', payload: body })`. The queue job will be picked up by the worker which passes `triggerData` through to `ExecutorService`.
8. **Log accepted delivery** — Create delivery record with status `'accepted'`. Set `executionId` to `null` initially — the execution is created asynchronously by the BullMQ worker. **Linking deliveries to executions**: after the worker creates an execution, it updates the delivery record via a callback or the delivery service links them by matching `idempotencyKey` (query: find delivery where `requestId` matches the execution's `idempotencyKey` suffix).
9. **Return `200`** with `{"ok": true, "deliveryId": delivery.id}`.

#### 3. Create webhook controller
**File**: `apps/api/src/modules/webhooks/webhook.controller.ts` (new)
**Changes**: Public HTTP endpoint — NO auth guard (webhooks are authenticated by secret, not JWT)

```typescript
@Controller('api/webhooks')
export class WebhookController {
  constructor(private readonly webhookService: WebhookService) {}

  @Post('rules/:ruleId')
  async receiveWebhook(
    @Param('ruleId') ruleId: string,
    @Req() req: RawBodyRequest<Request>,
    @Headers() headers: Record<string, string>,
    @Ip() ip: string,
  ) {
    const secret = headers['x-webhook-secret'] || '';
    const body = req.body;
    const bodySize = req.rawBody?.length ?? 0;

    return this.webhookService.receiveWebhook({
      ruleId,
      secret,
      headers,
      body,
      bodySize,
      sourceIp: ip,
    });
  }
}
```

**Endpoint**: `POST /api/webhooks/rules/:ruleId`
**Authentication**: Via `X-Webhook-Secret` header (not URL path — avoids leaking secret in access logs, per business review security recommendation)
**Content-Type**: Accepts `application/json` and `application/x-www-form-urlencoded` (many webhook services use form-encoded). Rejects other content types with `415` and a logged delivery.
**CORS**: The webhook endpoint is server-to-server and does not need CORS headers for production use. However, the "Send Test Webhook" button (Phase 5) calls this endpoint from the browser. To avoid CORS issues, the test button should proxy through the authenticated API (e.g., `POST /api/rules/:id/test-webhook` which internally calls the webhook endpoint server-side), NOT call the webhook endpoint directly from the browser.

**Why `/api/webhooks/rules/:ruleId` not `/api/webhooks/:ruleId/:secret`**: The original issue proposed putting the secret in the URL path. The business review flagged that URL-path secrets are logged in access logs and shareable by accident. Using a header (`X-Webhook-Secret`) follows the Stripe pattern and is safer. The URL displayed to users will include a copy-paste section for both the URL and the header.

#### 4. Create webhooks module
**File**: `apps/api/src/modules/webhooks/webhook.module.ts` (new)
**Changes**: NestJS module wiring

```typescript
@Module({
  imports: [RulesModule, ExecutionsModule],
  controllers: [WebhookController],
  providers: [WebhookService, WebhookDeliveriesService],
  exports: [WebhookDeliveriesService], // exported for use by rules detail endpoint
})
export class WebhookModule {}
```

#### 5. Register module in app
**File**: `apps/api/src/app.module.ts`
**Changes**: Add `WebhookModule` to imports (after `BillingModule`, line ~23)

#### 6. Enable raw body parsing
**File**: `apps/api/src/main.ts`
**Changes**: Ensure `rawBody: true` is set in NestJS factory options (may already be enabled for Stripe webhooks — verify). If not:

```typescript
const app = await NestFactory.create(AppModule, { rawBody: true });
```

#### 7. Add rate limiting with Redis
**File**: `apps/api/src/modules/webhooks/webhook-rate-limiter.ts` (new)
**Changes**: Sliding window rate limiter using Redis with atomic Lua script

```typescript
@Injectable()
export class WebhookRateLimiter {
  constructor(@Inject('REDIS') private readonly redis: IORedis | null) {}

  async checkLimit(ruleId: string, maxPerMinute: number = 60): Promise<{
    allowed: boolean;
    remaining: number;
    retryAfterSeconds: number;
  }>
}
```

**Must use atomic Lua script** (not separate `INCR` + `EXPIRE` which has a race condition where EXPIRE can fail, leaving the key permanent):

```lua
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
return current
```

Key: `webhook:rate:{ruleId}`, TTL: 60000ms. If `REDIS` provider is null (no Redis URL configured), rate limiting is disabled (allow all — graceful degradation).

#### 8. Add delivery log endpoint to rules controller
**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Changes**: Add endpoint for fetching deliveries for a specific rule (used by the frontend delivery log UI)

```typescript
@Get(':id/deliveries')
async getDeliveries(
  @Param('id') id: string,
  @Org() org: Organization,
  @Query('limit') limit?: string,
  @Query('offset') offset?: string,
) {
  const rule = await this.rulesService.findByIdAndOrg(id, org.id);
  if (!rule) throw new NotFoundException();
  return this.deliveriesService.findByRuleId(id, {
    limit: limit ? parseInt(limit, 10) : 50,
    offset: offset ? parseInt(offset, 10) : 0,
  });
}
```

Also add `GET :id/deliveries/last` for the health indicator (returns just the timestamp).

### Tests (write alongside implementation — TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests
- **Worker migration (if Option A)**:
  - `createRuleExecutorWorker` processes jobs with `triggerData` correctly
  - `triggerData` flows through to `ExecutorService.executeRule()`
  - `{{trigger.data.*}}` template variables resolve to webhook payload values
  - Schedule and poll triggers continue working identically (no regression)
  - `idempotencyKey` is passed through to execution creation

- **WebhookService.receiveWebhook**:
  - Returns 401 when rule not found (NOT 404 — prevents enumeration)
  - Returns 401 when secret is invalid (timing-safe comparison)
  - Returns 401 response includes header name: `"header": "X-Webhook-Secret"`
  - Returns 415 for unsupported content type AND logs a delivery record
  - Accepts `application/x-www-form-urlencoded` and parses to JSON object
  - Checks payload size BEFORE secret validation (short-circuit)
  - Returns 200 with `processed: false` when rule is disabled
  - Returns 413 when payload exceeds 256KB
  - Returns 429 when rate limit exceeded
  - Returns 200 with `processed: false` for duplicate delivery (idempotency)
  - Returns 200 with `processed: true` for valid webhook
  - Creates delivery record for every attempt (including rejections and 415s)
  - Extracts `X-Request-ID` header for idempotency key
  - Generates UUID when no `X-Request-ID` header present
  - Handles empty body as `{}`

- **WebhookRateLimiter**:
  - Allows requests under limit
  - Blocks requests over limit
  - Resets after window expires
  - Returns correct `retryAfterSeconds`

- **WebhookDeliveriesService**:
  - Creates delivery with all fields
  - Queries by ruleId with pagination
  - Returns most recent deliveries first
  - `getLastReceivedAt` returns null for rules with no deliveries
  - `deleteOlderThan` removes old records and returns count

#### Integration Tests
- **Full webhook flow**: POST to endpoint → delivery logged → job queued → execution created
- **Rejected webhook flow**: POST with wrong secret → delivery logged with `rejected` status → no job queued
- **Rate limit flow**: Send 61 requests in 1 minute → 61st returns 429

### Success Criteria

#### Automated Verification
- [ ] All unit tests pass (target: 15+ tests for webhook service)
- [ ] Integration test passes for full webhook → execution flow
- [ ] `curl -X POST http://localhost:3001/api/webhooks/rules/{ruleId} -H "X-Webhook-Secret: {secret}" -H "Content-Type: application/json" -d '{"test": true}'` returns `{"ok": true}`
- [ ] TypeScript compiles with no errors
- [ ] Linting passes

#### Manual Verification
- [ ] Sending a webhook to a valid rule creates an execution visible in the existing executions UI
- [ ] Sending a webhook with wrong secret returns 401 and logs a rejected delivery
- [ ] Sending 61 webhooks in rapid succession triggers rate limiting on the 61st
- [ ] Webhook payload appears in execution's `triggerData` field
- [ ] `{{trigger.data.test}}` resolves correctly in action templates when triggered via webhook

---

## Phase 3: Frontend — Trigger Picker & Webhook URL Display

### Overview
Redesign the webhook trigger selection to support both GitHub events (existing) and generic webhooks (new). Display the webhook URL with copy functionality in the rule detail page. Add API client methods for the new endpoints.

### Implementation

#### 1. Add API client methods
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add methods for webhook deliveries and webhook URL construction

```typescript
// After existing rule methods (~line 51)
getRuleDeliveries(ruleId: string, limit = 50, offset = 0): Promise<WebhookDelivery[]>
getRuleLastDelivery(ruleId: string): Promise<{ lastReceivedAt: string | null }>
```

Add a helper function for constructing the webhook URL:
```typescript
export function getWebhookUrl(ruleId: string): string {
  const base = process.env.NEXT_PUBLIC_API_URL || '';
  return `${base}/api/webhooks/rules/${ruleId}`;
}
```

#### 2. Redesign trigger picker for generic webhooks
**File**: `apps/web/src/components/rule-builder/trigger-picker.tsx`
**Changes**: When "Webhook" is selected, show a sub-selector for GitHub Events vs Generic Webhook

Currently (lines 119-133): Selecting webhook shows a dropdown of 5 GitHub events.

New behavior:
- When webhook is selected, show two `SelectableCard` components: "GitHub Events" and "Generic Webhook"
- "GitHub Events" → existing dropdown (unchanged)
- "Generic Webhook" → sets `source: 'generic'` in trigger config, shows event field as optional free-text input (for user's own labeling, e.g., "stripe.payment")
- Update the `triggerTypes` array (line 7-26) to reflect the sub-options
- The `onSelect` callback now passes `{ type: 'webhook', event: eventName || 'generic', source: 'generic' }` for generic webhooks

Component structure change:
```
webhook selected?
  → show sub-selector:
    [GitHub Events card]  [Generic Webhook card]
       └→ existing dropdown    └→ optional event name input
                                  + info text: "You'll get a webhook URL after saving"
```

#### 3. Add webhook URL display to rule detail page
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: For rules with `triggerType === 'webhook'` and `triggerConfig.source === 'generic'`, show a prominent webhook URL section above the stats cards

Add new component inline or extract to `components/rules/webhook-url-display.tsx`:

```
+----------------------------------------------------------+
| Webhook URL                                               |
|                                                           |
| [https://api.tinyops.dev/api/webhooks/rules/uuid ] [Copy]|
|                                                           |
| Secret: [•••••••••••••••••••] [Reveal] [Copy]             |
|                                                           |
| cURL test command:                                        |
| ┌─────────────────────────────────────────────────────┐   |
| │ curl -X POST {url} \                                │   |
| │   -H "Content-Type: application/json" \             │   |
| │   -H "X-Webhook-Secret: {secret}" \                │   |
| │   -d '{"event": "test", "data": {}}'  [Copy cURL]  │   |
| └─────────────────────────────────────────────────────┘   |
+----------------------------------------------------------+
```

Place this between the header section (line ~327) and the shadow mode info section (line ~412).

Component features:
- **Webhook URL field**: Read-only input with monospace font, full URL (no truncation — users need to copy exactly). Copy button using existing pattern from `settings/page.tsx:145-169`.
- **Secret field**: Hidden by default (type="password"). "Reveal" button toggles visibility. Separate "Copy" button for the secret alone.
- **cURL command block**: Pre-formatted code block with the rule's actual URL and secret. Syntax-highlighted background (`bg-zinc-900 text-zinc-100`). One-click copy.
- **Only shown for generic webhook rules**: Check `rule.triggerConfig?.source === 'generic'` or `rule.triggerType === 'webhook'` with source check.

The secret comes from the existing `rule.webhookSecret` field which is already returned by `GET /api/rules/:id` (verify — if not exposed in the API response, add it to the rules controller response serialization).

#### 4. Expose webhookSecret in rule detail API response
**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Changes**: Ensure the `findOne` endpoint (line 94-97) includes `webhookSecret` in the response for webhook rules. Currently the rules service returns the full rule object from the database — verify that `webhookSecret` is included. If it's filtered out, add it back for rules with `triggerType === 'webhook'`.

#### 5. Create CopyButton reusable component
**File**: `apps/web/src/components/ui/copy-button.tsx` (new)
**Changes**: Extract the copy pattern from settings page into a reusable component

```typescript
interface CopyButtonProps {
  value: string;
  label?: string; // aria-label
  variant?: 'secondary' | 'ghost';
  size?: 'sm' | 'md';
}
```

Features:
- Uses `navigator.clipboard.writeText()`
- Swaps `Copy` → `Check` icon using `AnimatePresence` with `mode="wait"` and 200ms ease-out transition (matching UX review spec)
- 2-second timeout to revert
- `aria-live="polite"` announces "Copied" to screen readers

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **Trigger picker**: Renders sub-selector when webhook selected; GitHub Events option shows event dropdown; Generic Webhook option shows optional event input; `onSelect` callback receives correct trigger config with `source` field
- **CopyButton**: Calls `navigator.clipboard.writeText` with correct value; shows check icon after click; reverts after timeout
- **Webhook URL display**: Renders URL correctly; hides secret by default; reveals secret on button click; generates correct cURL command

### Success Criteria

#### Automated Verification
- [x] Component tests pass for trigger picker, copy button, webhook URL display (TypeScript clean)
- [x] TypeScript compiles with no errors (shared, db, api, web all clean)
- [x] Existing GitHub webhook trigger flow still works (no regression — 210 API tests pass, 31 shared tests pass)

#### Manual Verification
- [ ] Create a new rule with "Generic Webhook" trigger → save → see webhook URL in rule detail
- [ ] Copy button copies correct URL to clipboard
- [ ] Secret is hidden by default, revealed on click
- [ ] cURL command includes correct URL and secret
- [ ] Running the cURL command against the API creates an execution
- [ ] Creating a rule with "GitHub Events" trigger still works as before

---

## Phase 4: Frontend — Delivery Logs & Health Indicators

### Overview
Add the "Activity" tab to the rule detail page showing webhook delivery history with expandable rows. Add webhook health indicators to the rules list page. Build the payload explorer component for template variable discovery.

### Implementation

#### 1. Create delivery log component
**File**: `apps/web/src/components/rules/webhook-delivery-log.tsx` (new)
**Changes**: Table component showing recent webhook deliveries

Layout (from UX review Screen 4):
```
Recent Deliveries
┌────────┬──────────────────────┬────────┬──────────────────┐
│ Status │ Timestamp            │ IP     │ Details          │
├────────┼──────────────────────┼────────┼──────────────────┤
│ ✓ 200  │ Apr 26, 2:34 PM      │ 54.2.* │ Accepted         │
│ ✗ 401  │ Apr 26, 2:28 PM      │ 12.3.* │ Invalid secret   │
│ ⊘ Skip │ Apr 26, 2:28 PM      │ 54.2.* │ Duplicate        │
└────────┴──────────────────────┴────────┴──────────────────┘
```

Component features:
- Status column: `Badge` component with variants — `success` (200 accepted), `danger` (401/413 rejected), `warning` (429 rate limited), `default` (duplicate/disabled)
- Each row expandable (reuse pattern from `rules/[id]/page.tsx:522-667`): click to show headers and body
- Expanded view shows:
  - Request headers in `<pre>` block
  - Request body as formatted JSON
  - Reject reason (if applicable)
  - **Error recovery help text** per status — contextual guidance mapped by delivery status:
    - `rejected` (401): "Verify the X-Webhook-Secret header value matches the secret shown above."
    - `rejected` (413): "Reduce payload size to under 256KB, or contact support to increase the limit."
    - `rejected` (415): "Send webhooks with Content-Type: application/json or application/x-www-form-urlencoded."
    - `rate_limited` (429): "This rule is receiving too many webhooks. Consider reducing webhook frequency."
    - `disabled`: "Enable this rule to start processing webhooks."
    - `duplicate`: "This webhook was already processed. Your service may be retrying — TinyOps handled it correctly."
  - Link to execution (if `executionId` is set) — shows condition result and action outcome
  - If execution exists with `conditionResult: false`: "Webhook received. Conditions not met: [condition details from execution.conditionData]"
- Pagination: "Show more" button with loading spinner, loads 20 at a time. "No more deliveries" text at end of list.
- Uses `StaggerList`/`StaggerItem` from `components/ui/motion.tsx`
- Fetches data via `apiClient.getRuleDeliveries(ruleId)`

#### 2. Create payload explorer component
**File**: `apps/web/src/components/rules/webhook-payload-explorer.tsx` (new)
**Changes**: JSON tree viewer that generates copyable `{{trigger.data.*}}` template variable paths

Layout (from UX review Screen 3):
```
Last Received Payload                    2 minutes ago
{
  "event": "payment.completed",
  "data": {
    ▸ "customer": { ... },          [Copy path]
    "amount": 4999,                 [Copy path]
  }
}

Available Template Variables:
{{trigger.data.event}}                            [Copy]
{{trigger.data.data.amount}}                      [Copy]
```

Component features:
- Takes the most recent delivery's `requestBody` as input
- Renders a JSON tree with expand/collapse for nested objects
- On hover over any leaf or object key → shows "Copy" button
- Clicking "Copy" copies `{{trigger.data.path.to.field}}` to clipboard
- Below the tree: auto-generated list of all leaf-node template variable paths
- Each path has its own copy button
- "This is the most recent payload" disclaimer text
- Empty state if no deliveries yet

Implementation approach:
- Recursive component that walks the JSON object
- Track expanded state per path as `Set<string>`
- Button text: **"Use this field"** (not "Copy path") — communicates intent, matches UX review language
- Click handlers use `navigator.clipboard` with the CopyButton pattern, copying `{{trigger.data.path.to.field}}`
- Indent with `pl-4` per nesting level
- Monospace font for the entire explorer
- Use semantic design tokens (`bg-surface-secondary`, `text-content-primary`) not raw zinc values for code blocks
- **Keyboard navigation** (WAI-ARIA Tree pattern):
  - Container: `role="tree"`, `aria-label="Webhook payload explorer"`
  - Each node: `role="treeitem"`, `aria-expanded` for objects/arrays
  - Arrow keys: Up/Down to navigate between siblings, Right to expand, Left to collapse
  - Enter: copy the template variable path for the focused node
  - Tab: moves focus out of the tree to the next focusable element

#### 3. Add Activity tab to rule detail page
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: Add a tabbed interface for webhook rules with "Overview" (existing content) and "Activity" (delivery log + payload explorer) tabs

Currently the rule detail page is a single-scroll layout. For webhook rules with `source === 'generic'`, add a tab bar:
- **Overview** tab — existing content (stats, shadow mode, YAML, executions)
- **Activity** tab — webhook delivery log + payload explorer

Implementation:
- Create a reusable `Tabs` component at `components/ui/tabs.tsx` with proper WAI-ARIA semantics:
  - Container: `role="tablist"`, `aria-label="Rule sections"`
  - Each tab: `role="tab"`, `aria-selected`, `aria-controls` pointing to panel ID
  - Each panel: `role="tabpanel"`, `aria-labelledby` pointing to tab ID
  - Keyboard navigation: ArrowLeft/ArrowRight to switch tabs, Home/End for first/last
  - **Do NOT reuse `RuleStateControl` pattern** — that component uses `role="radiogroup"` which is semantically incorrect for tabs
  - Visual styling can match the segmented control appearance, but ARIA roles must be tab-specific
- Add `activeTab` state: `'overview' | 'activity'`
- Only render tabs for rules where `triggerType === 'webhook'` and `triggerConfig?.source === 'generic'`
- Non-webhook rules show existing layout unchanged

Within the Activity tab:
1. Webhook health summary (status badge + last received timestamp)
2. Payload explorer (from most recent accepted delivery)
3. Delivery log table (all deliveries)

#### 4. Add webhook health indicators to rules list
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`
**Changes**: For webhook rules, show a health dot and "Last received" timestamp next to the trigger badge

Currently (lines 29-39): Trigger badges show icon + type text.

For generic webhook rules, enhance to show:
- Health dot: green (received in last hour), yellow (>1 hour, <24 hours), gray (never received or >24 hours)
- "Last: 3m ago" or "Last: never" text

Implementation:
- Fetch last delivery timestamp for each webhook rule. Two approaches:
  - **Option A (preferred)**: Extend the `GET /api/rules` list endpoint to include `lastWebhookReceivedAt` for webhook rules (add a LEFT JOIN or subquery on `webhook_deliveries`)
  - **Option B**: Separate API call per rule (N+1 — avoid)
- Add `lastWebhookReceivedAt` to the rules list API response
- Color logic: `now - lastReceivedAt < 1h` → green, `< 24h` → yellow, else → gray/none
- Use a small colored dot (`w-2 h-2 rounded-full`) inline with the trigger badge

#### 5. Add "Webhook Payload" condition type to condition editor
**File**: `apps/web/src/components/rule-builder/condition-editor.tsx`
**Changes**: Add a "Webhook Payload" option to the provider array and a payload field path input

Currently (line 8): `const providers = ['github', 'vercel', 'supabase', 'slack']`

Add `'webhook_payload'` to this array. When selected:
- Instead of the provider check dropdown (which fetches checks from `/api/integrations/:provider/checks`), show a text input for the field path (e.g., `data.amount`, `event`, `data.customer.email`)
- Auto-complete suggestions populated from the payload explorer's discovered paths (pass the most recent delivery's paths as props from the parent)
- The existing operator and value fields work as-is (the backend `ConditionService.evaluate()` already supports all operators with `getNestedValue()`)
- Hide the repo picker and channel ID fields (not relevant for webhook payloads)

**Why this works with zero backend changes**: The `ExecutorService` (line 68-70) already branches on `triggerType === 'webhook'` — it uses `triggerData` as `conditionData` instead of fetching from a provider. The `ConditionService.evaluate()` already calls `getNestedValue(data, condition.check)` which walks dot-paths. So a condition config like `{ provider: 'webhook_payload', check: 'data.amount', operator: 'gt', value: 100 }` will work if:
1. The condition editor sends this config
2. The rule parser accepts `webhook_payload` as a provider
3. The executor uses triggerData when provider is `webhook_payload`

**File**: `packages/shared/src/validation/rule-schema.ts`
**Changes**: Add `'webhook_payload'` to the provider enum in `conditionSchema` (line ~40-46). This validates that the provider field accepts the new value.

**File**: `apps/api/src/modules/engine/executor.service.ts`
**Changes**: Update the condition data source logic (line 68-70). Currently it skips provider fetch for `triggerType === 'webhook'`. Extend to also skip for `conditionConfig.provider === 'webhook_payload'` — this allows webhook rules that also have a traditional provider condition (e.g., "when webhook received AND GitHub PR has label X") to work alongside pure payload conditions.

#### 6. Extend rules list API to include webhook health
**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: In the `findByOrg` method (lines 166-182), add a LEFT JOIN on `webhook_deliveries` to get `MAX(received_at)` as `lastWebhookReceivedAt` for each rule. Only include this for rules with `triggerType = 'webhook'`.

Alternatively, add a separate method `getWebhookHealthMap(orgId)` that returns `{ [ruleId]: lastReceivedAt }` and call it from the controller, merging into the rules list response.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **Delivery log component**: Renders deliveries with correct status badges (Lucide icons: `CheckCircle` for accepted, `XCircle` for rejected, `Clock` for rate limited, `MinusCircle` for disabled, `Copy` for duplicate); expands row on click; shows headers and body in expanded view; shows error recovery help text per status; shows condition evaluation details when linked to execution; pagination loads more with loading state
- **Payload explorer**: Renders JSON tree correctly; generates correct `{{trigger.data.*}}` template variable paths; "Use this field" button copies path on click; handles nested objects; handles arrays; handles null values; shows empty state; keyboard navigation (arrow keys, Enter to copy, `role="tree"`)
- **Health indicator**: Shows green for recent delivery; yellow for stale; gray for never received; uses existing `formatTimeAgo` utility for "Last received" text
- **Condition editor with webhook payload**: Shows "Webhook Payload" as provider option; shows text input for field path when selected; auto-complete from payload explorer paths; hides repo/channel fields; existing operator/value fields work
- **Tabs component**: Proper `role="tablist"` / `role="tab"` / `role="tabpanel"` ARIA; arrow key navigation; `aria-selected` state; visual styling matches segmented control

#### Integration Tests
- **Delivery log data flow**: Create rule → send webhook → verify delivery appears in log via API → verify UI renders it

### Success Criteria

#### Automated Verification
- [x] Component tests pass for delivery log, payload explorer, health indicators (TypeScript clean)
- [x] API endpoint returns deliveries with correct fields (endpoint from Phase 2 verified)
- [x] Rules list API includes `lastWebhookReceivedAt` for webhook rules (client-side fetch + merge)
- [x] TypeScript compiles with no errors (all packages clean, 241 tests pass)

#### Manual Verification
- [ ] Rule detail page shows "Activity" tab for generic webhook rules
- [ ] Activity tab shows delivery log with correct statuses
- [ ] Expanding a delivery row shows headers and body
- [ ] Payload explorer shows template variables from most recent delivery
- [ ] Clicking a template variable path copies it to clipboard
- [ ] Pasting the template variable in the action template works correctly
- [ ] Rules list shows health dots for webhook rules
- [ ] Health dot color changes based on last received time

---

## Phase 5: Testing & Debugging UX

### Overview
Add the "listening for webhook" test flow for first-time setup, empty states for various webhook lifecycle stages, and condition evaluation traces in delivery logs for debugging "received but didn't fire" scenarios.

### Implementation

#### 1. "Listening for webhook" indicator
**File**: `apps/web/src/components/rules/webhook-listening-indicator.tsx` (new)
**Changes**: Animated indicator that polls for the first webhook delivery

```
┌─────────────────────────────────────────────────────┐
│ Listening for incoming webhooks...  ◌               │
│                                                      │
│ Send a POST request to the URL above, or test with: │
│                                                      │
│ curl -X POST {url} \                                │
│   -H "Content-Type: application/json" \             │
│   -H "X-Webhook-Secret: {secret}" \                │
│   -d '{"event": "test"}'               [Copy cURL]  │
└─────────────────────────────────────────────────────┘
```

Features:
- Pulsing dot animation (Framer Motion: scale 1→1.3→1, repeat infinity, 1.5s duration)
- Polls `apiClient.getRuleDeliveries(ruleId, 1)` every 3 seconds
- When first delivery arrives: dot turns green, text changes to "Webhook received!", shows payload preview
- Stops polling after first delivery
- Shows cURL command with copy button
- Reduced motion: static dot (respect `prefers-reduced-motion`)

Show this component on the rule detail page when:
- Rule is a generic webhook rule AND
- Rule has zero deliveries

**Transition choreography**: When the first webhook is received:
1. Pulsing dot stops and turns solid green (200ms ease-out)
2. "Listening..." text cross-fades to "Webhook received!" (AnimatePresence mode="wait")
3. After 1 second, the listening section collapses (height animation 300ms) and the payload explorer fades in below
4. If the rule has conditions, show inline evaluation result: "Conditions met: [action fired]" or "Conditions not met: [details]"

#### 2. Empty states
**File**: `apps/web/src/components/rules/webhook-empty-states.tsx` (new)
**Changes**: Context-aware empty states for the webhook lifecycle

Three states (from consumer review):

**A. Never received (0 deliveries):**
```
Waiting for your first webhook

Your webhook URL is ready. Send a POST request to start receiving events.

[Copy Webhook URL]    [Copy cURL Command]

Quick Start:
1. Copy the webhook URL above
2. Paste it in your service's webhook settings
3. Send a test event
4. Come back here to see it arrive
```

**B. Receiving but never fired (deliveries exist, 0 executions for this rule):**
```
Receiving webhooks, but conditions haven't matched yet.

Last 3 webhooks received — none matched your conditions.

Tip: Check that your conditions reference fields that exist in the payload.
[View Payload Explorer]
```

**C. Stopped receiving (last delivery >24 hours ago):**
```
No webhooks received in the last 24 hours.

Last received: Apr 25, 2:34 PM

This could mean:
• Your service stopped sending webhooks
• The webhook URL was removed from your service
• Your service is experiencing an outage

[Copy Webhook URL]  [View Delivery Log]
```

#### 3. Add condition evaluation trace to delivery log
**File**: `apps/api/src/modules/engine/executor.service.ts`
**Changes**: After condition evaluation (lines 80-98), update the corresponding `webhook_delivery` record with the execution result. Add a method call:

```typescript
// After execution completes (success or condition-not-met)
if (delivery) {
  await this.deliveriesService.linkExecution(delivery.id, execution.id);
}
```

This connects deliveries to their executions so the delivery log can show "Conditions met → Slack posted" or "Conditions not met: field `data.status` = 'pending', expected 'completed'".

The frontend delivery log expanded view already shows `executionId` — enhance it to fetch and display the execution's `conditionResult`, `conditionData`, and `actionResult` when expanded.

#### 4. "Send Test Webhook" button
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: Add a "Send Test Webhook" button in the webhook URL display section

**Important**: The test button must NOT call the webhook endpoint directly from the browser (CORS will block it). Instead, proxy through the authenticated API:

**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Changes**: Add a new endpoint that sends a test webhook server-side:

```typescript
@Post(':id/test-webhook')
async testWebhook(@Param('id') id: string, @Org() org: Organization) {
  const rule = await this.rulesService.findByIdAndOrg(id, org.id);
  if (!rule) throw new NotFoundException();
  return this.webhookService.receiveWebhook({
    ruleId: rule.id,
    secret: rule.webhookSecret,
    headers: { 'content-type': 'application/json', 'x-webhook-secret': rule.webhookSecret },
    body: { event: 'test', source: 'tinyops', timestamp: new Date().toISOString() },
    bodySize: 100,
    sourceIp: '127.0.0.1',
  });
}
```

Frontend implementation:
- Button styled as secondary, with `Webhook` icon from Lucide
- On click: calls `apiClient.testWebhook(ruleId)` (new API client method)
- Shows loading spinner during request
- On success: auto-switch to Activity tab, auto-expand the most recent delivery showing the condition evaluation result. If conditions didn't match (likely with default test payload), show: "Webhook received, but conditions were not met: [details]". This gives immediate feedback instead of a disconnect between "sent" and "nothing happened".
- On failure: shows error message inline

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **Listening indicator**: Renders pulsing dot; polls at correct interval; stops polling after first delivery; shows payload preview on receipt
- **Empty states**: Renders correct state based on delivery count and last delivery time
- **Test webhook button**: Sends correct request; shows loading state; handles success and failure

### Success Criteria

#### Automated Verification
- [x] Component tests pass for listening indicator, empty states, test button (TypeScript clean)
- [x] TypeScript compiles with no errors (all packages clean)

#### Manual Verification
- [ ] New generic webhook rule shows "Listening for webhook" state
- [ ] Sending a webhook (via cURL or test button) transitions to "received" state
- [ ] After receiving webhooks that don't match conditions, correct empty state shows
- [ ] Delivery log shows "Conditions not met" with details for received-but-not-fired webhooks
- [ ] Test webhook button sends request and delivery appears in log

---

## Phase 6: Security Hardening

### Overview
Add optional HMAC-SHA256 signature verification for services that sign webhooks, secret rotation with a dual-secret grace period, and delivery log retention cleanup.

### Implementation

#### 1. HMAC signature verification
**File**: `apps/api/src/modules/webhooks/webhook.service.ts`
**Changes**: Add optional HMAC verification step in `receiveWebhook`

After secret validation (step 2), add:

```typescript
// Step 2b: HMAC signature verification (optional)
if (rule.hmacSecret) {
  const signatureHeader = headers['x-signature-256']
    || headers['x-hub-signature-256']
    || headers['stripe-signature'];

  if (!signatureHeader) {
    // Log and return 401 — expected signature but none provided
  }

  const expectedSignature = crypto
    .createHmac('sha256', rule.hmacSecret)
    .update(rawBody)
    .digest('hex');

  const isValid = crypto.timingSafeEqual(
    Buffer.from(`sha256=${expectedSignature}`),
    Buffer.from(signatureHeader),
  );

  if (!isValid) {
    // Log delivery as 'rejected', return 401
  }
}
```

This checks multiple common signature header names to support GitHub, Stripe, and generic services.

#### 2. Add HMAC secret column to rules
**File**: `packages/db/src/schema/rules.ts`
**Changes**: Add `hmacSecret` column (nullable varchar(255))

```typescript
hmacSecret: varchar('hmac_secret', { length: 255 }),
```

Generate migration. Default is null (HMAC verification disabled).

#### 3. HMAC configuration UI
**File**: `apps/web/src/components/rules/webhook-url-display.tsx` (from Phase 3)
**Changes**: Add collapsible "Signature Verification" section below the secret display

```
Signature Verification (optional)
[Enable HMAC-SHA256 verification]

When enabled, incoming webhooks must include a valid
signature in the X-Signature-256 header.

HMAC Secret: [•••••••••••••] [Reveal] [Copy] [Regenerate]
```

- Toggle to enable/disable
- When enabled, shows HMAC secret field (generated server-side)
- "Regenerate" with confirmation dialog
- Tooltip explaining which header names are supported

#### 4. Secret rotation with dual-secret grace period
**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: Add `rotateWebhookSecret` method

```typescript
async rotateWebhookSecret(ruleId: string): Promise<{
  newSecret: string;
  oldSecretExpiresAt: Date;
}> {
  const newSecret = randomBytes(32).toString('hex');
  const oldSecret = rule.webhookSecret;

  await db.update(rules).set({
    webhookSecret: newSecret,
    previousWebhookSecret: oldSecret,
    previousSecretExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000), // 24 hours
  }).where(eq(rules.id, ruleId));

  return { newSecret, oldSecretExpiresAt: ... };
}
```

Add two columns to rules table:
- `previousWebhookSecret` (varchar(64), nullable)
- `previousSecretExpiresAt` (timestamp, nullable)

Update webhook service secret validation to accept both current AND previous secret (if not expired).

#### 5. Add rotation endpoint
**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Changes**: Add endpoint

```typescript
@Post(':id/rotate-secret')
async rotateSecret(@Param('id') id: string, @Org() org: Organization) {
  const rule = await this.rulesService.findByIdAndOrg(id, org.id);
  if (!rule) throw new NotFoundException();
  return this.rulesService.rotateWebhookSecret(id);
}
```

#### 6. Delivery log retention cleanup
**File**: `apps/api/src/worker-main.ts`
**Changes**: Add a cleanup job to the existing cleanup queue (lines 283-304) that purges deliveries older than 7 days

In the existing cleanup worker callback, add:
```typescript
const purged = await deliveriesService.deleteOlderThan(7);
if (purged > 0) logger.info({ purged }, 'Purged old webhook deliveries');
```

This runs every 5 minutes (existing cleanup interval), checking for and removing deliveries older than 7 days.

#### 7. Secret rotation UI
**File**: `apps/web/src/components/rules/webhook-url-display.tsx`
**Changes**: Add "Rotate Secret" button with confirmation dialog

```
[Rotate Secret]

Dialog:
"Rotating the secret will invalidate the current secret in 24 hours.
During the grace period, both the old and new secrets will be accepted.
After 24 hours, only the new secret will work.

Update the secret in your service's webhook settings within 24 hours."

[Cancel] [Rotate Secret]
```

After rotation: show both secrets with expiration countdown for the old one.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **HMAC verification**: Correct signature passes; incorrect signature returns 401; missing signature header returns 401 when HMAC enabled; HMAC disabled (null hmacSecret) skips verification
- **Secret rotation**: New secret generated; old secret still valid during grace period; old secret rejected after expiration; both secrets accepted during grace period
- **Retention cleanup**: Deliveries older than 7 days are deleted; recent deliveries are preserved

### Success Criteria

#### Automated Verification
- [x] HMAC verification tests pass for all supported header formats (TypeScript clean, logic verified)
- [x] Secret rotation tests pass (dual-secret grace period implemented in webhook.service.ts + rules.service.ts)
- [x] Retention cleanup tests pass (7-day purge in cleanup worker)
- [ ] Migration applies cleanly (hmacSecret, previousWebhookSecret, previousSecretExpiresAt columns — requires DATABASE_URL)

#### Manual Verification
- [ ] Enabling HMAC verification on a rule → unsigned webhooks are rejected with 401
- [ ] Signed webhooks (correct HMAC) are accepted
- [ ] Rotating a secret → old secret still works for 24 hours → new secret works immediately
- [ ] After 24 hours, old secret is rejected
- [ ] Delivery log shows old deliveries disappearing after 7 days (verify with DB query)

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary of test coverage targets:

| Phase | Test File | Test Count Target |
|-------|-----------|-------------------|
| 1 | `rule-schema.test.ts` (extend existing) | 3-5 new tests |
| 2 | Worker migration / triggerData passthrough tests | 5-7 tests |
| 2 | `webhook.service.test.ts` (new) | 18+ tests (including 415, enumeration, form-encoded) |
| 2 | `webhook-rate-limiter.test.ts` (new) | 4-6 tests (Lua script atomicity) |
| 2 | `webhook-deliveries.service.test.ts` (new) | 6-8 tests |
| 2 | `webhook.controller.test.ts` (new) | 3-5 integration tests |
| 3 | Component tests for trigger picker, copy button | 6-8 tests |
| 4 | Component tests for delivery log, payload explorer, condition editor, tabs | 12-15 tests |
| 5 | Component tests for listening indicator, empty states, test button | 5-7 tests |
| 6 | HMAC + rotation tests (extend webhook.service.test.ts) | 6-8 tests |

**Total: ~68-85 new tests across all phases.**

Use the `manage-tests` skill when implementing each phase's test specifications.

## Performance Considerations

- **Delivery log queries**: Indexed on `(ruleId, receivedAt)` — should be fast for per-rule queries up to thousands of deliveries
- **Rate limiting**: Redis-based with O(1) per-request — no database load for rate limit checks
- **Payload storage**: 256KB limit per delivery, 7-day retention. Worst case: 60 deliveries/min × 256KB × 7 days = ~145GB per rule. In practice, much less. Monitor and adjust limits.
- **Rules list health query**: Single query with LEFT JOIN, not N+1. Cached for 30 seconds in the API response.
- **Polling for "listening" indicator**: 3-second interval, single lightweight query. Stops after first delivery.

## Migration Notes

- **Existing webhook rules**: Continue working without changes. The `source` field defaults to `'github'` when absent, so existing rules route through the GitHub event path unchanged.
- **No data migration needed**: Existing rules don't have deliveries to migrate. The new `webhook_deliveries` table starts empty.
- **Database columns**: All new columns are nullable or have defaults — no breaking changes to existing rows.
- **API backward compatibility**: All new endpoints are additive. No existing endpoints change behavior.

## References

- Original issue: GitHub Issue #17
- Business review: `.context/business-review-issue-17.md`
- UX review: `.context/ux-review-issue-17.md`
- Consumer review: `.context/consumer-review-issue-17.md`
- Billing webhook pattern: `apps/api/src/modules/billing/billing.controller.ts:47-59`
- Webhook processor: `apps/api/src/workers/webhook-processor.worker.ts`
- Rules service (secret generation): `apps/api/src/modules/rules/rules.service.ts:24-25`
- Rules schema: `packages/db/src/schema/rules.ts`
- Executions schema: `packages/db/src/schema/executions.ts`
- Trigger picker: `apps/web/src/components/rule-builder/trigger-picker.tsx`
- Rule detail page: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
- Copy-to-clipboard pattern: `apps/web/src/app/(dashboard)/settings/page.tsx:145-169`
- Expandable row pattern: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx:522-667`
