## AI Context Summary

- **Purpose**: Fix N+1 query and unbounded org iteration in digest processor, change suppression to fail-closed, add full test coverage for the notifications module, and address all UX/consumer findings from the three-lens review
- **Use When**: Implementing issues #187 and #188, or working on any notification module improvement
- **Key Components**: digest.processor.ts, suppression.service.ts, notifications.service.ts, email.processor.ts, payment-failure.processor.ts, recipient-resolver.ts, notification-trigger.processor.ts, resend-webhook.service.ts, notification-center.tsx, notifications-tab.tsx, daily-digest.tsx
- **Critical Dependencies**: PostgreSQL (Drizzle ORM), Redis (BullMQ + suppression), Resend (email delivery), Svix (webhook verification)
- **Common Patterns**: Drizzle chainable query builder, BullMQ `@Processor` with `WorkerHost`, Vitest with `vi.mock('@tinyops/db')` chain mocking, React Email templates
- **Related Files**: `.context/reviews/business-review-187-188.md`, `.context/reviews/ux-review-187-188.md`, `.context/reviews/consumer-review-187-188.md`

# Notification Reliability, Testing, and UX Improvements

**Issues**: #187 (N+1 query + unbounded org iteration), #188 (zero test coverage)
**Scope**: All findings from business, UX, and consumer reviews — nothing deferred

## Skills To Be Used

- **manage-tests**: Phases 1-11 — test planning and implementation for all notification module files (TDD throughout)

## Overview

The notifications module is architecturally sound (clean queue/processor separation, CAN-SPAM compliance, preference system) but has compounding reliability issues: an N+1 query that will exhaust the DB connection pool at scale, and zero test coverage across most critical files. **Note**: The fail-open suppression bug was fixed in PR #193 (merged to main) with an in-memory fallback. Suppression and email-queue tests (17 total: 14 suppression + 3 email-queue) were also shipped in that PR. The consumer and UX reviews also identified missing features (quiet hours UI, notification grouping, bounce recovery, PR Health recipient targeting) and broken user journeys that need fixing alongside the reliability work.

This plan addresses everything in 11 phases, ordered by blast radius and user impact.

## Current State Analysis

### Key Discoveries

**Performance:**
- `digest.processor.ts:116-133` — N+1 query: one `SELECT` per notification item to check user preference category
- `digest.processor.ts:45-51` — Unbounded `SELECT` on organizations table, no LIMIT/OFFSET
- `digest.processor.ts:32` — `concurrency: 1` with no job timeout configured
- `recipient-resolver.ts` — `resolve()` makes 3 DB queries per call (org lookup + getUser for owner + getAdmins), compounding when called in loops

**Reliability (partially addressed by PR #193):**
- ~~`suppression.service.ts` — Fail-open behavior~~ **FIXED in PR #193**: Now uses in-memory fallback with 10k cap, 60s eviction, log throttling
- ~~`email-queue.service.ts` — No failure visibility~~ **FIXED in PR #193**: Now returns `boolean` and logs with `notificationId`
- `email.processor.ts:45` — Dynamic `import('@tinyops/email')` on every job execution (still open)

**Correctness:**
- `payment-failure.processor.ts:77` — Hardcoded `amount: '$19'` instead of pulling from billing
- `recipient-resolver.ts:52-53` — PR Health only resolves to org owner, not PR author or team
- `notifications.service.ts:283` — Quiet hours category filtered from display, but never enforced in delivery
- `notification-preferences.ts:19-22` — Schema has `quietHoursEnabled`, `quietHoursStart`, `quietHoursEnd`, `quietHoursTimezone` columns, all unused

**UX Gaps:**
- No "read in-app = skip email" logic
- No notification grouping by resource
- No delivery status visibility (emailSentAt/emailMessageId never shown to user)
- No bounce recovery path for users
- Unsubscribe tokens never expire
- `team_updates` defaults to `immediate` (noisy for new users)
- No date separators in notification center
- No notification reason/context labels ("you received this because...")
- No snooze/remind-later feature
- No notification archive with retention policy
- No suppression transparency ("2 similar suppressed in last hour")
- `inAppEnabled` schema field exists but is never used
- Notification bell polls every 30s (stale badge)
- Test notification uses `welcome` template instead of dedicated test template
- No re-subscribe confirmation UI feedback
- No digest delivery time configuration
- No category description tooltips in settings

**Observability:**
- No metrics/counters for digest success/failure rates
- No dead-letter queue for failed digest jobs

**Minor Optimizations:**
- `recipient-resolver.ts:98-117` — `getAdmins()` makes 2-3 DB queries per resolve call, compounding in loops
- `resend-webhook.service.ts:112-118` — `handleComplained` updates preferences one-by-one instead of batch
- `email.processor.ts:45` — Dynamic `import('@tinyops/email')` re-evaluated on every job execution

**Testing:**
- Zero `.test.ts` files for any notification module file
- Existing test pattern: Vitest + `vi.mock('@tinyops/db')` with chainable query builder mock
- Test files co-located with implementation files

## What We're NOT Doing

- Slack notification channel integration (already shows "Coming soon" — needs Slack app setup, separate project)

## Implementation Approach

13 phases (Phase 8 split into 8a-8d), each independently shippable. Phases 1-3 are the P0/P1 reliability fixes. Phases 4-7 are the test suite + correctness fixes. Phases 8a-8d are the UX improvements (split for manageable PRs). Phase 9 covers advanced UX patterns. Phase 10 adds observability. Phase 11 addresses optimizations and cleanup.

**Phase ordering constraint**: Phase 8a (notification grouping) MUST ship before or alongside Phase 7 (expanded recipients). Otherwise users experience more volume without organizational improvements.

---

## Phase 1: Digest Processor Performance Fix

### Overview
Fix the N+1 query, add cursor-based org pagination, and configure job timeout. This is the highest-blast-radius fix with the simplest implementation.

### Implementation

#### 0. Register the digest cron job (CRITICAL — the processor is dead code today)
**File**: `apps/api/src/modules/notifications/notifications.module.ts` or a bootstrap hook

The `DigestProcessor` exists and handles jobs, but there is **zero code registering a repeating job** on the `digest` queue anywhere in the codebase. The old `pr-health-digest.worker.ts` registered a cron on a different queue. The NestJS migration comment in `worker-main.ts:388-389` says it was migrated, but the cron step was never ported. This means the digest processor has never executed in production.

Add cron registration in the module's `onModuleInit` or via a dedicated service:

```typescript
@Injectable()
export class DigestScheduler implements OnModuleInit {
  constructor(@InjectQueue('digest') private readonly digestQueue: Queue) {}

  async onModuleInit() {
    // Clean up stale cron jobs from previous deploys (prevents duplicates if pattern changes)
    const existing = await this.digestQueue.getRepeatableJobs();
    for (const job of existing) {
      await this.digestQueue.removeRepeatableByKey(job.key);
    }

    await this.digestQueue.add(
      'daily-digest',
      {},
      {
        repeat: { pattern: '0 * * * *' }, // Every hour, processor checks timezone eligibility
        removeOnComplete: { count: 24 },
        removeOnFail: { count: 48 },
      },
    );
  }
}
```

Register `DigestScheduler` as a provider in `notifications.module.ts`. Without this, all Phase 1 fixes operate on dead code.

**Rolling deploy note**: If two instances start simultaneously during a rolling deploy, both call `removeRepeatableByKey` then `add`. This is safe — BullMQ's `repeat` deduplicates by jobName + repeat pattern, so the last `add()` wins and only one cron runs. The brief window where both delete is harmless since `add()` immediately re-registers.

#### 1. Batch-fetch user preferences
**File**: `apps/api/src/modules/notifications/digest.processor.ts`
**Lines**: 116-133

Replace the per-item preference lookup loop with a single batch query before the loop:

```typescript
// BEFORE (N+1): one query per pendingItem
for (const item of pendingItems) {
  const [pref] = await db.select(...)
    .from(notificationPreferences)
    .where(and(
      eq(notificationPreferences.userId, member.userId),
      eq(notificationPreferences.orgId, org.id),
      eq(notificationPreferences.category, item.category),
    ))
    .limit(1);
  // ...
}

// AFTER: one query for all categories, then in-memory lookup
const userPrefs = await db
  .select({
    category: notificationPreferences.category,
    emailFrequency: notificationPreferences.emailFrequency,
  })
  .from(notificationPreferences)
  .where(and(
    eq(notificationPreferences.userId, member.userId),
    eq(notificationPreferences.orgId, org.id),
  ));

const prefMap = new Map(userPrefs.map(p => [p.category, p]));

for (const item of pendingItems) {
  const pref = prefMap.get(item.category);
  const frequency = pref?.emailFrequency ?? DEFAULT_PREFERENCES[item.category]?.emailFrequency ?? 'immediate';
  if (frequency !== 'daily_digest') continue;
  // ... rest of digest logic
}
```

#### 2. Cursor-based org pagination
**File**: `apps/api/src/modules/notifications/digest.processor.ts`
**Lines**: 45-51

Replace unbounded org SELECT with batched iteration. **Note**: Add `asc` and `gt` to the drizzle-orm imports at line 11 (currently imports `eq, and, isNull, desc, inArray, sql`).

```typescript
const BATCH_SIZE = 100;
let cursor: string | null = null;

while (true) {
  const query = db
    .select({
      id: organizations.id,
      timezone: organizations.timezone,
      ownerId: organizations.ownerId,
    })
    .from(organizations)
    .orderBy(asc(organizations.id))
    .limit(BATCH_SIZE);

  const orgs = cursor
    ? await query.where(gt(organizations.id, cursor))
    : await query;

  if (orgs.length === 0) break;

  for (const org of orgs) {
    await this.processOrg(org);
  }

  cursor = orgs[orgs.length - 1].id;
  if (orgs.length < BATCH_SIZE) break;
}
```

To prevent starvation of orgs that consistently sort last by ID (timeout hits before reaching them), persist the cursor in Redis between runs so the next cron picks up where this one left off:

```typescript
// At start of process():
const lastCursor = await this.redis?.get('digest:cursor');
// Pass lastCursor to the pagination loop as initial cursor

// After each batch:
await this.redis?.set('digest:cursor', cursor);

// After completing all orgs (or on timeout):
await this.redis?.del('digest:cursor'); // Reset for next full cycle
```

Do NOT use `orderBy(sql\`random()\`)` — random ordering is incompatible with cursor-based pagination and produces unpredictable results.
```

#### 3. Add job timeout
**File**: `apps/api/src/modules/notifications/digest.processor.ts`
**Line**: 32

BullMQ job-level timeout prevents a stuck digest from blocking the queue indefinitely. Add via the cron job registration or a `@OnWorkerEvent` handler. The simplest approach is to configure the worker options:

```typescript
@Processor('digest', {
  concurrency: 1,
  lockDuration: 300_000,      // 5 min lock
  stalledInterval: 60_000,    // Check stall every 60s
})
```

Also add a per-job timeout check inside the main loop:

```typescript
private readonly JOB_TIMEOUT_MS = 240_000; // 4 minutes

async process(job: Job): Promise<void> {
  const startTime = Date.now();
  // ... in the org loop:
  if (Date.now() - startTime > this.JOB_TIMEOUT_MS) {
    logger.warn('Digest job approaching timeout — stopping after current org');
    break;
  }
}
```

#### 4. Strengthen idempotency against double-sends
**File**: `apps/api/src/modules/notifications/digest.processor.ts`

The existing `_digest_sent` marker record (lines 138-151) is the correct idempotency mechanism — it inserts a notification with `category: '_digest_sent'` after sending each user's digest, and checks for its existence before processing. This already prevents double-sends.

**Do NOT use `job.data` to track state across cron runs** — BullMQ cron jobs get fresh `job.data` from the repeating template each invocation. State does not accumulate.

Strengthen the existing idempotency by adding an index for faster lookup:

```typescript
// In packages/db/src/schema/notifications.ts:
index('idx_notifications_user_org_cat_created').on(
  table.userId, table.orgId, table.category, table.createdAt
),
```

This index accelerates the `_digest_sent` check and also supports the suppression DB fallback (Phase 2) and escalation counter (Phase 9). Include in the Drizzle migration.

**Note**: The existing `idx_notifications_user_org_cat` on `(userId, orgId, category)` is functionally covered by the new 4-column index and can be dropped to reduce write amplification. At small-to-medium scale, the performance difference for equality-only queries is negligible. Drop in the same migration if comfortable; otherwise keep both — the overhead is minimal.

#### 5. Make `createdAt` NOT NULL with backfill
**File**: `packages/db/src/schema/notifications.ts:25`

The `createdAt` column uses `.defaultNow()` but is not `.notNull()`. Add `.notNull()` to the schema. **Before running the migration**, add a backfill step in the generated SQL file:

```sql
-- Backfill any NULL rows before adding NOT NULL constraint
UPDATE notifications SET created_at = NOW() WHERE created_at IS NULL;
-- Then the ALTER TABLE SET NOT NULL (generated by Drizzle)
```

This must be in the migration file itself, not just as a manual step.

**Do NOT add an upper-bound window check** (`orgHour >= 21`). The `_digest_sent` marker already prevents double-sends. An upper-bound would conflict with Phase 8's configurable delivery hour and could permanently skip orgs that legitimately want a late-hour digest.

### Tests (write alongside implementation — TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests
- **digest.processor.ts**: Verify batch preference query returns correct map; verify pagination processes orgs in batches; verify timeout check breaks the loop after threshold
- **digest-scheduler (or module init)**: Verify cron job registered on the `digest` queue with correct repeat pattern

### Success Criteria

#### Automated Verification
- [ ] Digest cron job registration code exists and test passes
- [ ] Digest processor test file exists and passes
- [ ] New index `idx_notifications_user_org_cat_created` included in migration
- [ ] `createdAt` column in notifications schema is `.notNull()` (migration includes backfill: `UPDATE notifications SET created_at = NOW() WHERE created_at IS NULL` before `ALTER TABLE SET NOT NULL`)
- [ ] Type checking passes: `pnpm --filter @tinyops/api tsc --noEmit`
- [ ] Linting passes: `pnpm --filter @tinyops/api lint`

#### Manual Verification
- [ ] With 3+ orgs in DB, digest processes them in batches (verify via logs)
- [ ] Preference lookup executes 1 query per user instead of N queries
- [ ] Digest cron fires hourly and processor runs (verify in BullMQ dashboard or logs)

---

## Phase 2: Suppression Enhancements (Core Fix Already Shipped)

### Overview
**ALREADY IMPLEMENTED (PR #193, merged to main)**: The core suppression fail-closed fix with in-memory fallback, log throttling, eviction, and 10k cache cap is live. Tests (17 cases for suppression.service.ts, 3 cases for email-queue.service.ts) are also shipped. Issues #186 and #189 are CLOSED.

**Remaining work**: Add an index for the escalation counter query (Phase 9 dependency) and add system degradation visibility via EventEmitter.

### Implementation

#### 1. Add escalation support index
**File**: `packages/db/src/schema/notifications.ts`

The escalation counter in Phase 9 needs to query `(orgId, category, resourceId, createdAt)` without `userId`. Add an index:

```typescript
index('idx_notifications_org_cat_resource_created').on(
  table.orgId, table.category, table.resourceId, table.createdAt
),
```

Include in the Drizzle migration alongside Phase 1 indexes.

#### 2. Add system degradation visibility via EventEmitter
The in-memory fallback works silently — admins have no visibility when Redis is down and the fallback is active.

**IMPORTANT**: `SuppressionService` cannot call `NotificationsService` directly — circular dependency. Use NestJS `EventEmitter2`:

**File**: `apps/api/src/modules/notifications/suppression.service.ts`

Inject `EventEmitter2` and emit `system.degraded` when the fallback path activates (inside `checkFallback`). Use the existing `logFallbackOnce` throttle pattern to avoid flooding events.

**File**: `apps/api/src/modules/notifications/system-alert.listener.ts` (new file)

```typescript
@Injectable()
export class SystemAlertListener {
  constructor(private readonly eventEmitter: EventEmitter2) {}

  @OnEvent('system.degraded')
  async handleDegraded(payload: { orgId: string; type: string; message: string }) {
    // Best-effort: create an in-app notification for org admins
    // Use a separate queue job to avoid circular dependency with NotificationsService
  }

  @OnEvent('system.recovered')
  async handleRecovered(payload: { orgId: string }) {
    // Mark degradation alerts as resolved
  }
}
```

**Prerequisites**:
1. Install `@nestjs/event-emitter`: `pnpm --filter @tinyops/api add @nestjs/event-emitter`
2. Import `EventEmitterModule.forRoot()` in `app.module.ts` imports array
3. Register `SystemAlertListener` as a provider in `notifications.module.ts`
4. Update all 14 existing suppression tests — the `SuppressionService` constructor will gain `EventEmitter2` as a second param. Tests currently use `new SuppressionService(mockRedis as never)` and must pass a mock EventEmitter2: `new SuppressionService(mockRedis as never, { emit: vi.fn() } as never)`

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **suppression.service.ts**: Tests ALREADY EXIST (17 cases). Add 1 test: verify `system.degraded` event emitted when fallback activates.

### Success Criteria

#### Automated Verification
- [ ] Existing suppression tests still pass after EventEmitter addition
- [ ] New index `idx_notifications_org_cat_resource_created` included in migration
- [ ] Type checking passes

#### Manual Verification
- [ ] System degradation event fires when Redis is stopped (verify in logs)

---

## Phase 3: Payment Failure Processor Fixes

### Overview
Fix the hardcoded `$19` amount in payment failure emails and add test coverage for the revenue-critical dunning path.

### Implementation

#### 1. Dynamic amount from org billing
**File**: `apps/api/src/modules/notifications/payment-failure.processor.ts`
**Line**: 77

The organizations schema has `plan: varchar` (values like 'free', 'pro', 'team', 'business') but **no `planAmount` column**. Pricing lives in Stripe. The simplest fix is a `PLAN_PRICING` constant that maps plan names to base prices:

**File**: `packages/shared/src/constants/limits.ts` (co-locate with existing `PLAN_LIMITS`)

```typescript
// IMPORTANT: Keep in sync with Stripe price IDs. Base monthly prices for dunning email display only.
export const PLAN_PRICING: Record<string, number> = {
  free: 0,
  pro: 19,
  team: 49,
  business: 99,
};
```

**File**: `apps/api/src/modules/notifications/payment-failure.processor.ts`
**Line**: 77

```typescript
import { PLAN_PRICING } from '@tinyops/shared';

// Replace hardcoded $19:
amount: `$${PLAN_PRICING[org.plan] ?? 19}`,
```

This won't handle custom pricing or Stripe discounts — for that, the processor would need to call the Stripe API. But it correctly scales across standard plan tiers and is a significant improvement over the hardcoded `$19`.

**Note**: Verify that `packages/shared/src/index.ts` barrel export re-exports from `constants/limits.ts`. If it only re-exports specific symbols, add `PLAN_PRICING` to the barrel export.

### Tests (write alongside implementation — TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests
- **payment-failure.processor.ts**: Test day3/day7/day12 email type mapping; test skip when org is already active; test correct severity mapping; test amount uses org plan price when available; test amount falls back to $19 when plan price unavailable; test owner email is fetched correctly

### Success Criteria

#### Automated Verification
- [ ] `payment-failure.processor.test.ts` exists with 6+ test cases and passes
- [ ] Type checking passes

#### Manual Verification
- [ ] Payment failure email shows correct plan amount in dev environment

---

## Phase 4: Core Service Test Coverage

### Overview
Add test coverage for `notifications.service.ts` (core CRUD, preference management) and `email-queue.service.ts` (job queuing). These are the most-used files in the module.

### Implementation

#### 1. notifications.service.test.ts
**File**: `apps/api/src/modules/notifications/notifications.service.test.ts`

Test the following methods using the existing Vitest + `vi.mock('@tinyops/db')` pattern:

**`notify()` (lines 41-96):**
- Calls suppression service when suppressionKey provided
- Skips notification when suppressed
- Resolves recipients via RecipientResolver
- Calls notifyRecipient for each recipient

**`notifyRecipient()` (lines 98-177):**
- Inserts notification into DB
- Checks effective preference for email enabled + frequency
- Queues immediate email when frequency is 'immediate'
- Skips email when frequency is 'daily_digest'
- Skips email when emailEnabled is false
- Generates unsubscribe token and URL

**`getEffectivePreference()` (lines 179-217):**
- Returns mandatory override for billing category
- Returns DB preference when override exists
- Returns default when no override exists

**`updatePreference()` (lines 219-258):**
- Skips mandatory categories
- Updates existing preference record
- Inserts new preference when none exists

**`getAllPreferences()` (lines 260-305):**
- Filters out `_quiet_hours` entries
- Merges overrides with defaults
- Marks mandatory categories

**`getNotifications()` (lines 307-353):**
- Returns notifications with filters (unreadOnly, category)
- Returns total count
- Applies limit/offset pagination

**`markRead()` / `markAllRead()` / `getUnreadCount()`:**
- Updates readAt timestamp
- Counts unread correctly

#### 2. email-queue.service.test.ts — ALREADY EXISTS (PR #193)
**File**: `apps/api/src/modules/notifications/email-queue.service.test.ts`

3 tests already shipped: success return, failure return + logging, correct job options. **No additional work needed** for email-queue tests.

**Note**: `queueEmail()` now returns `boolean` (true on success, false on failure) — updated in PR #193. The plan's Phase 8c must reference this new signature when adding the `options` parameter.

### Tests (write alongside implementation — TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

### Success Criteria

#### Automated Verification
- [ ] `notifications.service.test.ts` exists with 15+ test cases and passes
- [ ] `email-queue.service.test.ts` already exists and passes (shipped in PR #193)
- [ ] All tests pass: `pnpm --filter @tinyops/api test`

#### Manual Verification
- [ ] Test coverage report shows notifications.service.ts at 80%+ line coverage

---

## Phase 5: Processor Test Coverage

### Overview
Add test coverage for `email.processor.ts`, `notification-trigger.processor.ts`, and `digest.processor.ts`. These handle the async job processing pipelines.

### Implementation

#### 1. email.processor.test.ts
**File**: `apps/api/src/modules/notifications/email.processor.test.ts`

**`process()` (lines 14-88):**
- Skips bounced email addresses (checks `emailBouncedAt`)
- Applies rate limiting (8 per 2s window)
- Delays job when rate limit approached
- Calls `sendTemplateEmail` with correct params
- Updates notification with emailSentAt and emailMessageId on success
- Handles skipped emails (EMAIL_ENABLED=false)
- Does not retry on 4xx errors (except 429)
- Retries on 5xx errors (throws to let BullMQ retry)

#### 2. notification-trigger.processor.test.ts
**File**: `apps/api/src/modules/notifications/notification-trigger.processor.test.ts`

**`process()` (lines 30-40):**
- Routes `rule_failure` type to handleRuleFailure
- Logs warning for unknown trigger types

**`handleRuleFailure()` (lines 42-72):**
- Calls notify with correct category, title, body
- Passes suppressionKey with rule ID
- Sets suppressionWindowMs to 3,600,000
- Resolves recipients with ruleCreatorId context

#### 3. digest.processor.test.ts
**File**: `apps/api/src/modules/notifications/digest.processor.test.ts`

**`process()` (main loop):**
- Paginates orgs in batches of 100
- Skips orgs where timezone hour < 9
- Fetches org members
- Calls processUserDigest per member

**`processUserDigest()`:**
- Batch-fetches preferences in one query (post Phase 1 fix)
- Groups items by category
- Limits items per category to MAX_ITEMS_PER_CATEGORY
- Queues digest email with correct sections
- Marks notifications as emailSentAt after digest sent

**`getHourInTimezone()` / `getStartOfDayInTimezone()`:**
- Returns correct hour for various timezones
- Handles invalid timezone gracefully (falls back to UTC)

### Tests (write alongside implementation — TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

### Success Criteria

#### Automated Verification
- [ ] `email.processor.test.ts` exists with 8+ test cases and passes
- [ ] `notification-trigger.processor.test.ts` exists with 4+ test cases and passes
- [ ] `digest.processor.test.ts` exists with 8+ test cases and passes
- [ ] All tests pass: `pnpm --filter @tinyops/api test`

#### Manual Verification
- [ ] Processor tests cover both happy path and error scenarios

---

## Phase 6: Recipient Resolver and Webhook Test Coverage

### Overview
Add test coverage for `recipient-resolver.ts` and `resend-webhook.service.ts`, completing the test suite for all notification module files.

### Implementation

#### 1. recipient-resolver.test.ts
**File**: `apps/api/src/modules/notifications/recipient-resolver.test.ts`

**`resolve()` (lines 44-96):**
- Returns owner only for `pr_health`
- Returns owner + admins for `billing`, `security`, `approvals`, `team_updates`
- Returns owner + admins + ruleCreator for `rule_alerts` (when creator != owner)
- Returns owner + admins + integrator for `integration_issues` (when integrator != owner)
- Returns owner + admins for `cost_guard`, `deploy_safety`, `policy_violations`
- Does not duplicate owner in recipients when creator IS the owner

**`getAdmins()` (lines 98-117):**
- Fetches admin members excluding specified userId
- Returns empty array when no admins exist

#### 2. resend-webhook.service.test.ts
**File**: `apps/api/src/modules/resend-webhook/resend-webhook.service.test.ts`

**`verifySignature()` (lines 17-27):**
- Throws when RESEND_WEBHOOK_SECRET not configured
- Verifies valid Svix signature
- Rejects invalid signature

**`handleEvent()` (lines 29-60):**
- Routes `email.bounced` to handleBounced
- Routes `email.complained` to handleComplained
- Logs and returns for unknown events

**`handleBounced()` (lines 68-82):**
- Sets `emailBouncedAt` and `emailSuppressionReason: 'bounced'` on user
- Handles string and array `data.to` formats

**`handleComplained()` (lines 84-119):**
- Sets `emailBouncedAt` and reason `'complained'`
- Disables email for all non-mandatory categories
- Preserves mandatory category (billing) email preference

### Tests (write alongside implementation — TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

### Success Criteria

#### Automated Verification
- [ ] `recipient-resolver.test.ts` exists with 7+ test cases and passes
- [ ] `resend-webhook.service.test.ts` exists with 8+ test cases and passes
- [ ] All tests pass: `pnpm --filter @tinyops/api test`

#### Manual Verification
- [ ] All 9 notification module files now have corresponding test files

---

## Phase 7: Recipient Targeting and Correctness Fixes

### Overview
Fix PR Health recipient targeting (only notifies org owner), conservative defaults for new users, hardcoded timezone edge case, and unsubscribe token expiry.

### Implementation

#### 1. Expand PR Health recipients
**File**: `apps/api/src/modules/notifications/recipient-resolver.ts`
**Lines**: 52-53

Currently returns only the org owner. Change to include admins at minimum:

```typescript
// BEFORE
case 'pr_health':
  return [ownerRecipient];

// AFTER
case 'pr_health':
  return [ownerRecipient, ...(await this.getAdmins(orgId, org.ownerId))];
```

Future improvement (not this PR): Add PR author targeting by passing `prAuthorId` in the context, similar to `ruleCreatorId` for rule alerts.

#### 2. Conservative defaults for new users
**File**: `apps/api/src/modules/notifications/constants.ts`
**Lines**: 3-17

Change `team_updates` default from `immediate` to `daily_digest` to reduce day-1 noise:

```typescript
team_updates: { emailEnabled: true, emailFrequency: 'daily_digest' },
```

**IMPORTANT: Existing user impact.** Since `getEffectivePreference()` (lines 211-216 in `notifications.service.ts`) falls back to `DEFAULT_PREFERENCES` when no DB row exists, changing this constant affects ALL existing users who never explicitly set a preference. To avoid surprising existing users:

1. Write a one-time migration that inserts explicit `team_updates: immediate` preference rows for all existing users who have no row for that category. This freezes their current behavior.
2. Then change the default. Only users who sign up AFTER the migration will get `daily_digest`.

```sql
INSERT INTO notification_preferences (id, user_id, org_id, category, email_enabled, email_frequency)
SELECT gen_random_uuid(), om.user_id, om.org_id, 'team_updates', true, 'immediate'
FROM organization_members om
WHERE NOT EXISTS (
  SELECT 1 FROM notification_preferences np
  WHERE np.user_id = om.user_id AND np.org_id = om.org_id AND np.category = 'team_updates'
);
```

Include this in the Drizzle migration for Phase 7.

#### 3. Fix timezone edge case
**File**: `apps/api/src/modules/notifications/digest.processor.ts`
**Lines**: 238-247

The `getStartOfDayInTimezone` fallback constructs `new Date('2026-05-01T00:00:00')` which is parsed in server-local timezone. Appending `Z` would make it midnight UTC, which is **wrong** for non-UTC orgs (e.g., US/Eastern midnight is 04:00Z or 05:00Z).

The function's purpose is to find the start-of-day for `_digest_sent` comparison. The safest fix is to compare formatted date strings instead of `Date` objects, avoiding timezone conversion entirely:

```typescript
getStartOfDayInTimezone(timezone: string, date: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(date);
    // Returns "2026-05-01" — a date string in the org's local timezone
  } catch {
    return date.toISOString().slice(0, 10); // UTC fallback as date string
  }
}
```

Then in the `_digest_sent` check, compare the formatted date string of the marker's `createdAt` against today's string in the same timezone, rather than comparing `Date` objects with `gte()`:

```typescript
const todayStr = this.getStartOfDayInTimezone(org.timezone);
const markerDateStr = this.getStartOfDayInTimezone(org.timezone, marker.createdAt);
if (todayStr === markerDateStr) {
  // Already sent today — skip
  continue;
}
```

**Complete replacement for the `_digest_sent` check (lines 137-151)** — this must be implemented as a single atomic change alongside the return type change. **The existing call at line 137 (`const todayStart = this.getStartOfDayInTimezone(now, org.timezone)`) is DELETED entirely** — it is replaced by the new code block below. The function's parameter order is reversed (timezone first, optional date second), so any copy of the old call would produce a type error:

```typescript
// BEFORE (lines 137-146):
const todayStart = this.getStartOfDayInTimezone(new Date(), org.timezone);
const [alreadySent] = await db
  .select({ id: notifications.id })
  .from(notifications)
  .where(and(
    eq(notifications.userId, member.userId),
    eq(notifications.orgId, org.id),
    eq(notifications.category, '_digest_sent'),
    sql`${notifications.createdAt} >= ${todayStart}`,  // Date object in SQL template
  ))
  .limit(1);

// AFTER (returns string, uses string comparison):
const todayStr = this.getStartOfDayInTimezone(org.timezone); // returns "2026-05-01"

const [latestMarker] = await db
  .select({ createdAt: notifications.createdAt })
  .from(notifications)
  .where(and(
    eq(notifications.userId, member.userId),
    eq(notifications.orgId, org.id),
    eq(notifications.category, '_digest_sent'),
  ))
  .orderBy(desc(notifications.createdAt))
  .limit(1);

const alreadySent = latestMarker
  ? this.getStartOfDayInTimezone(org.timezone, latestMarker.createdAt) === todayStr
  : false;

if (alreadySent) {
  continue; // Already sent digest today in this timezone
}
```

This eliminates the `Date`-in-SQL-template issue entirely by fetching the marker and comparing formatted date strings in JavaScript.

#### 4. Fix test notification template
**File**: `apps/api/src/modules/notifications/notifications.controller.ts`
**Line**: ~49

The test notification currently uses the `welcome` template, which confuses users. Create a dedicated `notification-test` template and use it:

**File**: `packages/email/src/templates/notification-test.tsx`

Create a simple template: "This is a test notification from TinyOps. If you received this, your email notifications are working correctly." with the org name and a link back to the dashboard.

Then update the controller:

```typescript
// BEFORE
templateId: 'welcome',

// AFTER
templateId: 'notification-test',
```

#### 5. Leave `inAppEnabled` as reserved schema
**File**: `packages/db/src/schema/notification-preferences.ts`

The `inAppEnabled` column exists but is never read or written. **Do NOT drop it** — it's a harmless reserved field that may become useful if in-app notifications become configurable per-category in the future. Dropping an unused column is irreversible and gains nothing. Leave it as-is.

#### 6. Add unsubscribe token expiry
**File**: `packages/db/src/schema/unsubscribe-tokens.ts`

Add an `expiresAt` column:

```typescript
expiresAt: timestamp('expires_at', { withTimezone: true }),
```

**File**: `apps/api/src/modules/notifications/notifications.service.ts`

When generating tokens, set expiry to 365 days (extended from 90 to avoid breaking old email links — CAN-SPAM requires 30 days minimum, but users resurface old emails via search). When validating:

```typescript
// In token generation:
expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),

// In token validation:
.where(and(
  eq(unsubscribeTokens.token, token),
  or(
    isNull(unsubscribeTokens.expiresAt),
    gte(unsubscribeTokens.expiresAt, new Date()),
  ),
))
```

**Graceful expiry page** (not a hard error): When a token is expired (found in DB but past `expiresAt`), show a different UI than "invalid":

```
"This unsubscribe link has expired. Enter your email to receive a new one."
[Email input] [Send new link]
```

This requires no authentication and maintains CAN-SPAM compliance. The existing `apps/web/src/app/unsubscribe/[token]/page.tsx` already handles the "invalid" error state — add a distinct "expired" state.

This requires a Drizzle migration: `pnpm --filter @tinyops/db drizzle-kit generate` then apply.

### Tests (write alongside implementation — TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests
- **recipient-resolver.test.ts**: Add test for PR Health returning owner + admins
- **digest.processor.test.ts**: Add test for UTC fallback in getStartOfDayInTimezone
- **notifications.controller.test.ts**: Add test that test notification uses `notification-test` template (not `welcome`)

### Success Criteria

#### Automated Verification
- [ ] Updated recipient resolver tests pass
- [ ] Migration generates cleanly (unsubscribe token expiry + team_updates backfill for existing users)
- [ ] Type checking passes
- [ ] `notification-test` email template exists and renders
- [ ] `PLAN_PRICING` constant exists in `packages/shared/src/constants/limits.ts`

#### Manual Verification
- [ ] PR Health notifications visible to admin users (not just owner)
- [ ] New user signup shows `team_updates` as daily_digest in preferences
- [ ] Existing users retain `team_updates: immediate` after migration
- [ ] Test notification button sends the new template (not welcome email)
- [ ] Expired unsubscribe token shows "enter email for new link" page (not hard error)

---

## Phase 8a: Notification Center v2 (Frontend-Only)

### Overview
Ship notification grouping, date separators, suppression transparency, and enhanced empty state BEFORE Phase 7's expanded recipients go live. These are pure frontend changes with no migrations or backend dependencies. Must ship alongside or before Phase 7 to prevent users from experiencing "more noise, same UX."

**Rollout note**: Add a one-time dismissible banner at the top of the notification center on first visit after deploy: "We've improved notifications with smart grouping." [Dismiss]. Persist dismissal in `localStorage` (`tinyops:notif-v2-banner-dismissed = true`) so it doesn't reappear on page refresh.

### Implementation

#### 1. Notification grouping in dropdown and full page
**File**: `apps/web/src/components/notifications/notification-center.tsx`
**File**: `apps/web/src/app/(dashboard)/notifications/page.tsx`

Group notifications by `resourceType + resourceId` within a 1-hour time window. The grouping function must enforce temporal proximity, not just key matching:

```typescript
function groupNotifications(items: Notification[]): GroupedNotification[] {
  const ONE_HOUR_MS = 3_600_000;
  const groups: Notification[][] = [];
  const keyToGroupIdx = new Map<string, number>();

  for (const item of items) {
    if (!item.resourceType || !item.resourceId) {
      groups.push([item]); // ungroupable
      continue;
    }
    const key = `${item.resourceType}:${item.resourceId}`;
    const existingIdx = keyToGroupIdx.get(key);
    if (existingIdx !== undefined) {
      const existing = groups[existingIdx];
      const latestTime = new Date(existing[0].createdAt).getTime();
      const thisTime = new Date(item.createdAt).getTime();
      if (Math.abs(latestTime - thisTime) <= ONE_HOUR_MS) {
        existing.push(item);
        continue;
      }
    }
    // New group or outside time window
    keyToGroupIdx.set(key, groups.length);
    groups.push([item]);
  }

  return groups.map(group => ({
    latest: group[0],
    count: group.length,
    items: group,
  }));
}
```

**Pagination note**: Grouping operates on already-fetched items, but `getNotifications()` applies `limit/offset` before the frontend groups. If a page of 20 contains 15 items for the same resource, grouping produces only 6 visual rows. To ensure consistent grouping, over-fetch by 3x when grouping is active (fetch 60 items, group, display first 20 visual rows). This is acceptable for the notification center (small payloads) and prevents groups splitting across pages.

**Rendering specifications:**
- Minimum group size to show count badge: 2 (single items render normally)
- Unread dot: shows if ANY item in the group is unread
- Collapsed view: latest item's body + count badge (`bg-surface-tertiary text-2xs font-medium rounded-md px-1.5`)
- Expanded view: `AnimatePresence` with `height: auto` transition (matching accordion in `notifications-tab.tsx`). Each sub-item shows title + relative timestamp only.
- "Expand all" / "Collapse all" controls above the notification list (full page only, not dropdown)
- Show mini-timestamps in grouped view: "5 occurrences: 2:01pm, 2:03pm, 2:04pm, 2:15pm, 2:47pm" to preserve temporal patterns

#### 2. Expand filter chips
**File**: `apps/web/src/components/notifications/notification-center.tsx`

The existing filter chips (lines 19-25) only show 5 categories: 'all', 'approvals', 'rule_alerts', 'team', 'billing'. DEFAULT_PREFERENCES has 10 categories. Add the missing filters: 'security', 'pr_health', 'cost_guard', 'deploy_safety', 'integration_issues', 'policy_violations'. On the dropdown, show a scrollable row or "More" overflow. On the full page, show all filters.

#### 3. Date separators
**File**: `apps/web/src/components/notifications/notification-center.tsx`

Add "Today", "Yesterday", "This week" separators between notification groups. Calculate based on `createdAt` relative to current date. Style: `text-2xs text-content-tertiary uppercase tracking-wider` with hairline rules (`flex with h-px bg-edge/30 dividers`).

#### 3. Suppression transparency badge
When notifications are grouped (item 1), show `x{count} in last hour` on grouped items to communicate dedup.

#### 4. Enhanced empty state
Replace "All caught up." with: animated check icon, "All caught up.", "Next digest: tomorrow at 9:00 AM", "[Configure notifications →]" link.

### Tests (write alongside implementation — TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

### Success Criteria

#### Automated Verification
- [ ] Type checking passes for all frontend changes
- [ ] Linting passes

#### Manual Verification
- [ ] Notification center shows grouped notifications with count badges and time-window filtering
- [ ] Grouped items preserve temporal info (timestamps visible)
- [ ] "Expand all" / "Collapse all" work on full page
- [ ] Date separators render correctly (Today, Yesterday, etc.)
- [ ] Suppression badge shows on grouped items
- [ ] Empty state shows next digest time and configure link
- [ ] One-time "improved notifications" banner displays and is dismissible

---

## Phase 8b: Settings Enhancements

### Overview
Improve the notification settings tab: quiet hours UI, bounce recovery, digest delivery time, and category tooltips.

**Rollout note**: These are settings page changes only. No impact on existing notification behavior until the user interacts with the new controls.

### Implementation

#### 1. Quiet hours UI
**File**: `apps/web/src/components/settings/notifications-tab.tsx`

Add a "Do Not Disturb" section after the channel matrix, before "Test Notifications."

**Visual specification** (must match existing card pattern):
```
Container: rounded-lg border border-edge/50 bg-surface-secondary/50, p-4

Row 1: [Toggle] "Do Not Disturb" [text-sm font-medium text-content-primary]
Row 2: [text-xs text-content-tertiary] "Emails are held until quiet hours end. In-app notifications still appear silently."
Row 3 (AnimatePresence when enabled):
  [Start hour dropdown] "to" [End hour dropdown] [Timezone dropdown]
  Dropdowns: h-7 px-1.5 rounded-md bg-surface-tertiary border border-edge/50 text-2xs
  (Hour-only dropdowns 6 AM–11 PM, NOT native time inputs — cross-browser consistency)
Row 4: "These categories always notify during quiet hours:"
  [checkbox] Security  [checkbox] Rule alerts  [checkbox] Billing (locked on)
  accent color checkboxes, text-xs text-content-secondary
```

**Exception categories**: ALL categories available as exceptions, not just billing/security. Defaults: billing (locked on — mandatory), security (on by default), rule_alerts (on by default — DevOps-critical). Users can add any category as an exception.

Introduce a new constant `QUIET_HOURS_EXEMPT_CATEGORIES` separate from `MANDATORY_CATEGORIES`:
```typescript
export const QUIET_HOURS_EXEMPT_CATEGORIES = ['billing', 'security', 'rule_alerts'];
```

**Note on `security` category**: `security` is NOT in `MANDATORY_CATEGORIES` — users CAN disable it. This is intentional (users may have external security monitoring). However, disabling security should require explicit confirmation. In the notifications-tab, when a user sets `security` email to "Off", show a confirmation dialog: "You'll stop receiving security alerts including suspicious access and permission changes. Are you sure?" This prevents accidental disabling without making it mandatory.

**Backend quiet hours enforcement** (explicit mechanism):
1. In `notifyRecipient()`, after the `getEffectivePreference()` call, fetch the user's quiet hours settings from the `_quiet_hours` preference row
2. Compute delay:
   ```typescript
   function computeQuietHoursDelay(prefs: QuietHoursPrefs, category: string): number | undefined {
     if (!prefs.quietHoursEnabled) return undefined;
     if (QUIET_HOURS_EXEMPT_CATEGORIES.includes(category)) return undefined;
     const now = new Date();
     const userHour = getHourInTimezone(prefs.quietHoursTimezone ?? 'UTC');
     const start = parseInt(prefs.quietHoursStart ?? '21', 10);
     const end = parseInt(prefs.quietHoursEnd ?? '8', 10);
     const inQuietHours = start > end
       ? (userHour >= start || userHour < end)  // overnight (e.g., 21-08)
       : (userHour >= start && userHour < end);  // same-day
     if (!inQuietHours) return undefined;
     // Calculate ms until quiet hours end
     const hoursUntilEnd = start > end
       ? (end - userHour + 24) % 24
       : end - userHour;
     // Note: delay is approximate (up to +59 min) due to hour-level granularity.
    // Acceptable because quiet hours are not time-critical — emails are best-effort timing.
    return hoursUntilEnd * 3_600_000;
   }
   ```
3. Pass `delay` to `EmailQueueService.queueEmail()` via the `options` parameter.

**Prerequisite (implement at start of Phase 8b)**: Update the `queueEmail` signature in `email-queue.service.ts` to accept an optional `options` param. This must happen HERE (not in Phase 8c) because Phase 8b is the first phase that needs the delay:

```typescript
async queueEmail(params: EmailJobData, options?: { delay?: number }): Promise<boolean> {
  try {
    await this.emailQueue.add('send', params, {
      ...(options?.delay != null && { delay: options.delay }),
      attempts: 3,
      backoff: { type: 'exponential', delay: 2000 },
      removeOnComplete: { count: 500 },
      removeOnFail: { count: 1000 },
    });
    return true;
  } catch (error) {
    logger.warn(
      { error: String(error), templateId: params.templateId, notificationId: params.notificationId },
      'Failed to queue email — in-app notification still delivered',
    );
    return false;
  }
}
```

Use conditional spread (`...(options?.delay != null && { delay: options.delay })`) to avoid passing `delay: undefined` to BullMQ. Update the 3 existing email-queue tests to account for the new optional param (existing callers pass no options, so tests remain valid — the `toHaveBeenCalledWith` assertion for the `add` call still matches since `undefined` options produces the same BullMQ job config).

4. Phase 8c references the same signature — no additional change needed there
5. The "read in-app = skip email" check (Phase 8c) naturally handles the interaction: if user reads during quiet hours, the delayed email gets skipped — this is a feature, not a bug

Phase 9's escalation promotion ALSO bypasses quiet hours (3rd occurrence in 1 hour forces immediate regardless).

#### 2. Bounce recovery indicator with full state machine
**File**: `apps/web/src/components/settings/notifications-tab.tsx`

**State machine:**
```
State: BOUNCED
  Banner: rounded-lg border border-amber-500/20 bg-amber-500/5 p-3
  [AlertTriangle icon] "Email delivery paused since [date]. Notifications are only appearing in-app."
  Actions: [Update email address] (links to /settings/account) | [Re-verify current email]

State: VERIFYING
  Banner: same container, replace icon with Loader2 animate-spin
  "Sending verification to [email]..."
  Actions: disabled

State: VERIFIED
  Banner: border-green-500/20 bg-green-500/5
  [Check icon, text-success] "Email verified. Delivery resumed."
  Auto-dismiss after 5 seconds with fade-out.

State: VERIFY_FAILED
  Banner: border-red-500/20 bg-red-500/5
  [AlertTriangle icon] "Verification failed. Your email may be invalid or blocked by your mail provider."
  Actions: [Update email address] (links to /settings/account) | [Try again in 24 hours]
  Note: "Re-verify" temporarily clears the bounce flag before sending, allowing the verification email through.
  If the verification email also bounces, the flag is re-set by the webhook handler.
```

No left-border accents (per brand guide).

**Proactive bounce notification** (CR-11): When a bounce is detected by the webhook handler, also create an in-app notification: "Your email notifications are paused because [email] bounced. [Fix this →]" with actionUrl pointing to `/settings?tab=notifications`. Show the bounce banner on the main dashboard header (near bell icon) for the first 7 days, not just in settings.

**Backend**: Add `POST /api/notifications/verify-email` endpoint.

#### 3. Digest delivery time configuration
**File**: `apps/web/src/components/settings/notifications-tab.tsx`

Add below the channel matrix header:
```
Daily digest delivery time: [9:00 AM v]  (Org timezone: America/New_York)
```

Hour-only dropdown (6 AM–10 PM), same style as email frequency select. Per-USER preference that defaults to the org's configured time. Show timezone conversion: "Deliver at: 9:00 AM (2:00 PM in your timezone: Europe/London)" for multi-timezone teams.

**Backend**: Add `preferredDigestHour` to notification preferences or a separate user setting. In `digest.processor.ts`, replace hardcoded `orgHour < 9` with per-user configurable hour. Default remains 9.

#### 4. Category description tooltips
**File**: `apps/web/src/components/settings/notifications-tab.tsx`

Small `(i)` icon next to each category name with Tooltip on hover:
```typescript
const CATEGORY_DESCRIPTIONS = {
  security: 'Security alerts and access changes',
  billing: 'Payment receipts, failures, and plan changes',
  approvals: 'Deploy and change approval requests',
  pr_health: 'Stale PRs, large diffs, missing reviewers',
  rule_alerts: 'Rule failures, retries, and circuit breaker trips',
  cost_guard: 'Budget threshold alerts and cost anomalies',
  deploy_safety: 'Deploy risk assessments and blocked deploys',
  integration_issues: 'GitHub/provider connection failures',
  policy_violations: 'Enforcement policy violations and blocks',
  team_updates: 'Team member changes and activity',
};
```

#### 5. Re-subscribe confirmation feedback
**File**: `apps/web/src/app/unsubscribe/[token]/page.tsx`

When toggling a category back ON, show inline toast: "Email notifications re-enabled for [category]. Changes take effect immediately." Auto-dismiss 3s.

### Tests (write alongside implementation — TDD)

### Success Criteria

#### Automated Verification
- [ ] Type checking passes
- [ ] Linting passes

#### Manual Verification
- [ ] Quiet hours toggle works, time pickers render as hour-only dropdowns
- [ ] All categories available as quiet hours exceptions, billing locked on
- [ ] Bounce recovery banner appears with correct state transitions (BOUNCED → VERIFYING → VERIFIED/FAILED)
- [ ] Proactive bounce notification appears in-app when bounce detected
- [ ] Bounce warning shows in dashboard header for first 7 days
- [ ] Digest delivery time dropdown saves and persists
- [ ] Category tooltips show descriptions on hover
- [ ] Re-subscribe confirmation toast appears

---

## Phase 8c: Email Intelligence

### Overview
Backend improvements to email delivery: read-in-app skip logic, digest email redesign, notification reason labels, digest overflow deep links.

**Rollout note**: The digest email redesign will be immediately visible to all users on next digest send. Include a footer note in the first redesigned digest: "Your digest has been upgraded with severity indicators and smart grouping."

### Implementation

#### 1. "Read in-app = skip email" logic with deliberate delay
**File**: `apps/api/src/modules/notifications/email.processor.ts`

The "read in-app = skip email" check has a race condition: `notifyRecipient()` inserts the in-app notification and queues the email near-simultaneously. The user has near-zero time to read in-app before the email sends. To make this feature actually useful, add a 60-second delay to immediate email sends:

**File**: `apps/api/src/modules/notifications/email-queue.service.ts`

The `queueEmail` signature was already updated in Phase 8b to accept `options?: { delay?: number }`. Phase 8c uses the same signature — no additional change needed. In `notifyRecipient()`, pass the delay:

```typescript
// In notifyRecipient(), when calling queueEmail:
const isMandatory = MANDATORY_CATEGORIES.includes(category);
const readInAppDelay = isMandatory ? undefined : 60_000;
    attempts: 3,
    backoff: { type: 'exponential', delay: 2000 },
    removeOnComplete: { count: 500 },
    removeOnFail: { count: 1000 },
  });
}
```

**IMPORTANT**: Delay is opt-in (default `undefined` = no delay). Only `notifyRecipient()` passes `{ delay: 60_000 }` for the read-in-app skip feature — and ONLY for non-mandatory categories. Mandatory categories (`billing`, `security`) MUST send with zero delay:

```typescript
// In notifyRecipient():
const isMandatory = MANDATORY_CATEGORIES.includes(category);
const readInAppDelay = isMandatory ? undefined : 60_000;
const quietHoursDelay = computeQuietHoursDelay(userPrefs);
const effectiveDelay = Math.max(quietHoursDelay ?? 0, readInAppDelay ?? 0) || undefined;
await this.emailQueue.queueEmail(params, { delay: effectiveDelay });
```

Delay precedence: `Math.max(quietHoursDelay, readInAppDelay)` — the longer delay wins. This keeps payment-failure and any future processor unaffected.

Then in `email.processor.ts`, check `readAt` before sending (the 60s delay makes this effective):

```typescript
if (notificationId) {
  const [notif] = await db
    .select({ readAt: notifications.readAt })
    .from(notifications)
    .where(eq(notifications.id, notificationId))
    .limit(1);
  if (notif?.readAt) {
    logger.info({ notificationId, to }, 'Skipping email — already read in-app');
    return;
  }
}
```

**User control** (CR-3): Add a toggle in notification settings: "Skip email for notifications I've already read in-app" (default: ON). Store as a user preference. When OFF, both the `readAt` check AND the 60s delay are skipped — emails send immediately as they do today. This makes the behavior deterministic for users who prefer guaranteed email delivery regardless of in-app activity.

#### 2. Notification reason labels
**File**: `apps/api/src/modules/notifications/recipient-resolver.ts`

Compute reason in `RecipientResolver.resolve()` where routing logic already knows WHY each recipient was selected (NOT in `notifyRecipient()` which lacks context):

```typescript
// Add reason to NotificationRecipient interface:
interface NotificationRecipient {
  userId: string;
  email: string;
  role: string;
  reason?: string; // NEW
}

// In resolve(), when building recipients:
case 'rule_alerts': {
  const recipients = [{ ...ownerRecipient, reason: 'org owner' }];
  if (context?.ruleCreatorId && context.ruleCreatorId !== org.ownerId) {
    recipients.push({ ..., reason: 'rule creator' });
  }
  return [...recipients, ...(await this.getAdmins(orgId, org.ownerId)).map(a => ({ ...a, reason: 'org admin' }))];
}
```

**File**: `packages/db/src/schema/notifications.ts` — Add `reason: varchar('reason', { length: 255 })`. Requires Drizzle migration.

**Data flow**: The `reason` must flow from `RecipientResolver` through `notify()` into the DB insert:
1. `RecipientResolver.resolve()` sets `reason` on each `NotificationRecipient`
2. `notify()` loop (line 72) passes each recipient to `notifyRecipient()`
3. `notifyRecipient()` insert (lines 119-131) must include `reason: recipient.reason` in the values object

**Frontend**: Show reason labels ONLY on the full-page `/notifications` view, NOT in the dropdown (vertical space is precious in 320px dropdown). Use abbreviated labels: `text-2xs text-content-tertiary italic` — "via org admin role". In digest email, show reason once at the bottom: "You received this because you are an admin of [Org Name]."

#### 3. Digest email redesign
**File**: `packages/email/src/templates/daily-digest.tsx`

**Cross-client considerations:**
- Summary bar: single-column stack on mobile (`@media screen and (max-width: 480px)`). Desktop: inline with `|` separators. Text-based counts, not icon-dependent: "2 violations | 1 failure | 4 stale PRs"
- Severity dots: Unicode bullet characters with color (`&#x25CF;` red/amber/green) — survives Outlook CSS stripping better than CSS-only dots
- Dark mode: `@media (prefers-color-scheme: dark)` overrides for section backgrounds via React Email `data-ogsb` attributes
- Minimum viable rendering: if all CSS stripped, readable as plain structured text

Smart aggregation in digest processor:
```typescript
const grouped = new Map<string, typeof digestItems>();
for (const item of digestItems) {
  const key = item.resourceType && item.resourceId
    ? `${item.resourceType}:${item.resourceId}` : item.id;
  const group = grouped.get(key) ?? [];
  group.push(item);
  grouped.set(key, group);
}
```

#### 4. Digest overflow "view all" deep link
**File**: `packages/email/src/templates/daily-digest.tsx`

When a section shows overflow, link to `/notifications?category={category}`. Ensure the auth flow preserves redirect URL after login (`?redirect=` pattern) — verify existing auth handles this for `/notifications?category=rule_alerts`.

#### 5. Faster notification polling
**File**: `apps/web/src/hooks/use-notifications.ts`

```typescript
const UNREAD_POLL_INTERVAL = 15_000; // 15s for lightweight count query
const FULL_POLL_INTERVAL = 30_000;   // 30s for full notification list
```

Visibility-gated polling is a hard requirement: only poll when `document.visibilityState === 'visible'`. Immediately poll on tab focus return. Note: WebSocket/SSE is the long-term target architecture for real-time badge updates.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **email.processor.test.ts**: Test "read in-app = skip email" with 60s delay; test skip when readAt is set; test send when readAt is null
- **digest.processor.test.ts**: Test notification grouping in digest sections

### Success Criteria

#### Automated Verification
- [ ] Updated processor tests pass
- [ ] Migration for `reason` column generates cleanly
- [ ] Type checking passes
- [ ] Linting passes

#### Manual Verification
- [ ] Email sends 60s after in-app notification (verify delay in BullMQ dashboard)
- [ ] Reading notification in-app within 60s causes email to be skipped
- [ ] "Skip email" toggle in settings controls the behavior
- [ ] Reason labels show on full-page `/notifications` only (NOT in dropdown)
- [ ] Digest email renders correctly on mobile (320px), desktop, and dark mode
- [ ] Severity dots use Unicode characters (survive Outlook)
- [ ] Digest overflow shows "View all X in dashboard" deep link
- [ ] Deep link preserves auth redirect
- [ ] Badge updates within 15s
- [ ] First redesigned digest includes "Your digest has been upgraded" footer note

---

## Phase 8d: Polish

### Overview
Small independent improvements: delivery status visibility on full page only.

### Implementation

#### 1. Delivery status visibility (full page only)
**File**: `apps/web/src/app/(dashboard)/notifications/page.tsx`

Show delivery status ONLY on the full-page `/notifications` view (NOT in the dropdown — too compact). Small icon at end of timestamp row: `w-3 h-3 text-content-tertiary`. Tooltip on hover: "Email sent at 2:34 PM" or "Email delivery pending" or "Email skipped (read in-app)".

Add `emailSentAt` to the notification interface in `use-notifications.ts`.

### Tests (write alongside implementation — TDD)

### Success Criteria

#### Automated Verification
- [ ] Type checking passes
- [ ] Linting passes

#### Manual Verification
- [ ] Delivery status icons show on full page with tooltips
- [ ] Icons do NOT appear in dropdown notification center

---

## Phase 9: Advanced UX Patterns

### Overview
Address remaining UX recommendations: keyboard navigation with accessibility, snooze with full lifecycle, hover actions with undo, escalation with user control, weekly summary with opt-in, per-category rate limits with progressive disclosure, and notification history with clear mental model.

### Implementation

#### 1. Keyboard navigation with ARIA and focus management
**File**: `apps/web/src/components/notifications/notification-center.tsx`
**File**: `apps/web/src/app/(dashboard)/notifications/page.tsx`

**Global shortcut**: `Ctrl+Shift+I` opens the notification dropdown (when no input focused). Avoids `Ctrl+Shift+N` which conflicts with Chrome/Edge incognito window. Show in bell icon tooltip: "Notifications (Ctrl+Shift+I)". Also consider `G then N` (two-key chord, Gmail-style) as an alternative for users with conflicting shortcuts.

When dropdown/page is open:
- `j`/`k`: Move through notifications (between groups, not within)
- `Enter`: Navigate to focused notification's `actionUrl`; if group, expand/collapse
- `e`: Toggle read/unread
- `Shift+A`: Mark all as read
- Arrow keys within expanded group navigate sub-items

**ARIA specifications** (accessibility compliance):
```typescript
<div
  role="listbox"
  aria-activedescendant={`notification-${notifications[focusedIndex]?.id}`}
  aria-label="Notifications"
  tabIndex={0}
  onKeyDown={handleKeyDown}
>
  {notifications.map((n, i) => (
    <div
      id={`notification-${n.id}`}
      role="option"
      aria-selected={i === focusedIndex}
      className={cn(i === focusedIndex && 'ring-1 ring-accent/50 bg-surface-tertiary/30')}
    />
  ))}
</div>
```

- Focus trap within dropdown (Tab cycles within, not to page behind)
- `aria-live="polite"` region announces: "Notification 3 of 12: Rule failed auto-scale-staging"
- Boundary behavior: stop at top/bottom (no wrap)
- Small `?` icon in dropdown header shows keyboard shortcut reference on hover

Shortcuts only active when dropdown/page focused (prevents conflict with browser extensions).

#### 2. Snooze with full lifecycle
**File**: `packages/db/src/schema/notifications.ts` — Add `snoozedUntil: timestamp('snoozed_until', { withTimezone: true })`. Migration required.

**File**: `apps/api/src/modules/notifications/notifications.service.ts`

`snoozeNotification(id, userId, duration)`: sets `snoozedUntil = now + duration`. `getNotifications()` excludes snoozed items from main list. Add `getSnoozedNotifications()` for the snoozed tab.

**Snooze lifecycle:**
1. User snoozes → notification hidden from main list
2. "Snoozed" filter tab on `/notifications` page shows pending snoozed items with countdown ("returns in 2h") and [Cancel snooze] button
3. When snooze expires → notification reappears as unread with `[snoozed]` badge (`text-2xs text-amber-400/70 uppercase`)
4. Resurfaced items DO increment unread badge (user chose to be reminded)
5. "Tomorrow morning" = 9:00 AM in user's configured digest delivery hour/timezone (Phase 8b), or quiet hours end time if configured, or org timezone 9 AM as fallback. For remote/shift workers, this respects their personal digest time setting.
6. If notification's `actionUrl` resource is resolved while snoozed (e.g., PR merged), auto-dismiss on resurface. Resolution detection: when a snoozed notification's snooze expires, check if a newer notification exists for the same `resourceType + resourceId` with a "resolved" category (e.g., `pr_health` with `severity: 'success'`). If so, mark snoozed item as read and don't resurface. Fallback: if no resolution detection is possible, always resurface (safe default).
7. Empty state with snoozed items: "All caught up. 3 snoozed notifications will return later." [View snoozed]

**Frontend**: Snooze button on hover/expanded group → popover with options: "1 hour", "4 hours", "Tomorrow morning". Small dropdown/popover.

#### 3. Notification hover actions with undo
**File**: `apps/web/src/components/notifications/notification-center.tsx`

On hover: `opacity-0 group-hover:opacity-100` icon buttons:
- "Mute this rule for 1 hour" → shows toast with undo: "Rule muted for 1 hour. [Undo]" (5s auto-dismiss, matching mark-all-read pattern). Never allow muting `billing` or `security` categories.
- "Go to source" → deep link to `actionUrl`
- "Snooze" → snooze popover (item 2)
- "Mark as read/unread" → toggles `readAt`

**Mute visibility**: "Currently muted" section in notification settings showing active temporary mutes with remaining time and [Remove] button. Mute action → mini popover with duration options (15m, 1h, 4h, until tomorrow) instead of one-click.

#### 4. Escalation with user control and explanation
**File**: `apps/api/src/modules/notifications/notification-trigger.processor.ts`

Count recent notifications using the correct `resourceId` (bare ID, not composite key):

```typescript
const recentCount = await db
  .select({ count: sql<number>`count(*)` })
  .from(notifications)
  .where(and(
    eq(notifications.orgId, data.orgId),
    eq(notifications.category, 'rule_alerts'),
    eq(notifications.resourceId, data.ruleId), // bare ID, matching what's stored
    gte(notifications.createdAt, new Date(Date.now() - 3_600_000)),
  ));
```

This query is covered by the `idx_notifications_org_cat_resource_created` index added in Phase 2.

**User control**: Add per-category toggle: "Auto-escalate recurring failures" (default ON for `rule_alerts`, OFF for others). Store in notification preferences.

**Escalation also bypasses quiet hours** (Phase 8b) — 3rd occurrence in 1 hour forces immediate regardless of quiet hours.

**Email explanation**: When escalated, include a callout at top of email: "This alert was sent immediately because [rule name] has failed 3 times in the last hour. Your preference is daily digest, but recurring failures are escalated automatically. [Disable escalation for this category →]"

In notification center, show escalated items with `[Escalated]` badge: `text-2xs bg-amber-500/10 text-amber-400 rounded px-1.5`.

Escalation email also includes a rule-specific mute link: "[Don't escalate this rule →]" — adds a per-rule suppression override so users can silence known-flaky rules without disabling escalation for the entire category.

#### 5. Weekly summary email with opt-in
**File**: `packages/email/src/templates/weekly-summary.tsx`

**Opt-in model**: `weekly_summary` is a new category in the preferences matrix. Default OFF for existing users, ON for new signups. Do NOT auto-enable — show a one-time prompt in notification settings: "New: Weekly org health summary. Get trend data every Monday. [Enable]"

**Content scoped to available data** (no invented metrics): The notifications table stores events, not aggregate scores. Compute from real data:
- Notification counts by category this week vs. last week
- Resolution rates (readAt / total by category)
- Rule failure frequency trends

Do NOT promise "PR health score" or "cost savings" — these metrics don't exist in the schema. If an org had zero activity, skip the email for that week. After 2 consecutive zero-activity weeks, send a brief confirmation: "Your org had no alerts this week. Protection is running normally." — this prevents users from wondering if the feature is broken.

Include "Unsubscribe from weekly summary" link in footer (separate from daily digest).

**Backend**: Add `weekly-summary` queue + processor, cron on Mondays at 10 AM org timezone.

#### 6. Per-category rate limit configuration with progressive disclosure
**File**: `apps/web/src/components/settings/notifications-tab.tsx`

Do NOT add inline dropdowns per category (doubles visual density). Use progressive disclosure:

1. Single "Advanced" expandable section below channel matrix (AnimatePresence collapse)
2. Default text: "All categories use the system default (at most 1 similar notification per hour). Customize below."
3. Override rows: [Category dropdown] [Rate limit dropdown] [Remove button]
4. Add button: "+ Add rate limit override"

Only show customized categories. Default org-wide "noise reduction" level: Low (15min) / Medium (1hr, default) / High (4hr).

**Backend architectural note — dual-layer suppression model**: Suppression currently fires per-org BEFORE recipient resolution (`notifications.service.ts:59-70`). This MUST be retained as the first layer — it prevents noisy events from creating ANY notifications beyond the first. Per-user rate limits are a SECOND layer that fires inside the per-recipient loop:

**Layer 1 (org-level, existing)**: If a rule fails 10 times in 1 hour, only the first failure creates notifications. The rest are suppressed for the entire org. This uses the existing `isSuppressed()` call with the default 1-hour window.

**Layer 2 (per-user, new)**: After a notification passes org-level suppression and recipients are resolved, each recipient's personal rate limit preference is checked:

```typescript
// In notifyRecipient(), after preference check:
const userWindowMs = pref?.suppressionWindowMs;
if (userWindowMs && suppressionKey) {
  const userSuppressed = await this.suppression.isSuppressed(
    orgId, category, `${suppressionKey}:user:${recipient.userId}`,
    userWindowMs,
  );
  if (userSuppressed) return;
}
```

The per-user key (`...:user:${userId}`) is distinct from the org-level key, so both layers coexist. If a user sets "at most 1 per 4 hours" but the org suppression window is 1 hour, the org-level allows the 2nd notification through at hour 2, but the per-user layer suppresses it for that specific user until hour 4.

Requires Drizzle migration for `suppressionWindowMs` column.

#### 7. Notification history with clear mental model
**File**: `apps/web/src/app/(dashboard)/notifications/page.tsx`

Use "History" tab labeling (NOT "Archive" — avoids Gmail mental model confusion):

- Tabs: [Active] [History] where Active = last 30 days, History = 30-365 days
- History tab: sticky banner: "Showing notifications older than 30 days. Items older than 1 year are automatically removed. [Export as CSV]" — export link lets users download their notification history before auto-deletion.
- History items are read-only (cannot mark unread)
- Unread badge only counts Active tab items

**Retention policy**: Add cleanup job via existing `cleanup` queue in `worker-main.ts` that deletes notifications older than 365 days.

### Tests (write alongside implementation — TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests
- **notifications.service.test.ts**: Test snooze method; test snoozed excluded from main list; test getSnoozedNotifications; test history query (30-365 day range)
- **notification-trigger.processor.test.ts**: Test escalation (3rd occurrence with bare resourceId); test circuit breaker forces immediate; test escalation respects user opt-out toggle

### Success Criteria

#### Automated Verification
- [ ] Migrations generate cleanly (snoozedUntil, suppressionWindowMs)
- [ ] All new and updated tests pass
- [ ] Type checking passes
- [ ] Linting passes

#### Manual Verification
- [ ] `Ctrl+Shift+I` opens notification dropdown; `j`/`k`/`Enter`/`e` work
- [ ] Screen reader announces focused notification
- [ ] Snooze hides notification; "Snoozed" tab shows pending with countdown; reappears with badge
- [ ] Hover actions appear with mute popover (duration options); toast with undo on mute
- [ ] Currently muted section shows in settings
- [ ] 3rd rule failure in 1 hour sends immediate email with escalation explanation
- [ ] Escalation toggle in settings controls the behavior per-category
- [ ] Weekly summary OFF by default for existing users; opt-in prompt shows in settings
- [ ] Weekly summary skips zero-activity weeks
- [ ] Advanced rate limit section uses progressive disclosure (not inline dropdowns)
- [ ] History tab shows older notifications read-only; Active tab shows last 30 days

---

## Phase 10: Observability and Operational Tooling

### Overview
Add metrics, logging, and dead-letter queue handling for digest processor reliability. Address the business review finding that there's no way to answer "how many digests were sent today?"

### Implementation

#### 1. Digest success/failure metrics
**File**: `apps/api/src/modules/notifications/digest.processor.ts`

Add structured logging with counters at the end of each digest run:

```typescript
const metrics = {
  orgsProcessed: 0,
  orgsSkipped: 0,
  usersProcessed: 0,
  digestsSent: 0,
  digestsFailed: 0,
  totalNotificationsIncluded: 0,
  durationMs: Date.now() - startTime,
};

// Log at end of run:
logger.info(metrics, 'Digest run completed');
```

Also emit these as job return data so they're queryable via BullMQ's completed job store:

```typescript
return metrics; // BullMQ stores this as job.returnvalue
```

#### 2. Dead-letter queue for failed digests
**File**: `apps/api/src/modules/notifications/notifications.module.ts`

Add a dead-letter queue for the digest processor. When a digest job fails all retries, it moves to the DLQ instead of being lost:

```typescript
BullModule.registerQueue(
  { name: 'digest' },
  { name: 'digest-dlq' }, // new
),
```

**File**: `apps/api/src/modules/notifications/digest.processor.ts`

Configure retry + DLQ behavior:

```typescript
// In the cron job registration or queue config:
{
  attempts: 3,
  backoff: { type: 'exponential', delay: 30_000 },
  removeOnFail: false, // keep failed jobs for inspection
}
```

Add a `@OnWorkerEvent('failed')` handler that moves permanently failed jobs to the DLQ with diagnostic info:

```typescript
@OnWorkerEvent('failed')
onFailed(job: Job | undefined, error: Error) {
  if (!job) return; // BullMQ can emit with undefined job
  if (job.attemptsMade >= (job.opts?.attempts ?? 3)) {
    logger.error(
      { jobId: job.id, error: error.message, attemptsMade: job.attemptsMade },
      'Digest job permanently failed — moved to DLQ',
    );
    this.digestDlqQueue.add('failed-digest', {
      originalJobId: job.id,
      error: error.message,
      data: job.data,
      failedAt: new Date().toISOString(),
    });
  }
}
```

#### 3. Email delivery success/failure logging
**File**: `apps/api/src/modules/notifications/email.processor.ts`

Add aggregate counters similar to the digest processor:

```typescript
// At class level, track per-minute counters
private sent = 0;
private failed = 0;
private skipped = 0;
private rateLimited = 0;

// Log summary every 100 jobs:
if ((this.sent + this.failed + this.skipped) % 100 === 0) {
  logger.info(
    { sent: this.sent, failed: this.failed, skipped: this.skipped, rateLimited: this.rateLimited },
    'Email processor stats',
  );
}
```

#### 4. Admin digest health indicator
**File**: `apps/web/src/components/settings/notifications-tab.tsx`

For org owners/admins, show a small status line at the bottom of the notifications settings:

```
Last digest sent: today at 9:02 AM (12 notifications across 3 members)
Next digest: tomorrow at 9:00 AM
```

This answers the "is the digest actually running?" question without requiring log access.

**Backend**: Add `GET /api/notifications/digest-status` endpoint that returns the last digest job's completion time and metrics from the BullMQ completed job store.

### Tests (write alongside implementation — TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests
- **digest.processor.test.ts**: Test metrics object returned from process(); test DLQ handler fires on permanent failure

### Success Criteria

#### Automated Verification
- [ ] Digest processor returns metrics object
- [ ] DLQ queue registered in module
- [ ] Type checking passes
- [ ] All tests pass

#### Manual Verification
- [ ] After digest run, `logger.info` shows orgsProcessed, digestsSent, durationMs
- [ ] Failed digest job appears in DLQ with error details
- [ ] Admin sees "Last digest sent" indicator in settings
- [ ] Email processor logs stats summary periodically

---

## Phase 11: Minor Optimizations and Cleanup

### Overview
Address the remaining minor optimization findings: RecipientResolver query reduction, webhook complaint batch update, and email module import caching.

### Implementation

#### 1. TTL-based RecipientResolver cache
**File**: `apps/api/src/modules/notifications/recipient-resolver.ts`
**Lines**: 98-117

`getAdmins()` runs a separate query each time `resolve()` is called. Since `RecipientResolver` is a NestJS singleton (not request-scoped), a simple `Map` cache persists across ALL requests and jobs. Use TTL-based caching instead of manual `clearCache()` calls (which wouldn't be called from HTTP endpoints):

```typescript
private adminCache = new Map<string, { data: Recipient[]; expiry: number }>();
private static readonly CACHE_TTL_MS = 60_000; // 60 seconds

async getAdmins(orgId: string, excludeUserId: string): Promise<NotificationRecipient[]> {
  const cached = this.adminCache.get(orgId);
  if (cached && cached.expiry > Date.now()) {
    return excludeUserId ? cached.data.filter(a => a.userId !== excludeUserId) : cached.data;
  }

  const admins = await db.select(...)
    .from(organizationMembers)
    .where(and(
      eq(organizationMembers.orgId, orgId),
      eq(organizationMembers.role, 'admin'),
    ));

  const data = admins.map(a => ({ userId: a.userId, email: a.email, role: 'admin' }));
  this.adminCache.set(orgId, { data, expiry: Date.now() + RecipientResolver.CACHE_TTL_MS });

  return excludeUserId ? data.filter(a => a.userId !== excludeUserId) : data;
}
```

60-second TTL means admin changes take at most 1 minute to propagate. No manual cache clearing needed.

#### 2. Batch webhook complaint preference update + handle users with no explicit preferences
**File**: `apps/api/src/modules/resend-webhook/resend-webhook.service.ts`
**Lines**: 112-118

Two bugs: (1) updates preferences one-by-one in a loop, (2) only updates rows that already exist — users relying on defaults (no rows) continue receiving email after complaining.

Fix both with an UPSERT that creates disabled rows for all non-mandatory categories. **Note**: `handleComplained()` only has the user's email from the webhook — it resolves `userId` but does NOT have `orgId`. Resolve by querying the user's org memberships:

```typescript
const nonMandatoryCategories = Object.keys(DEFAULT_PREFERENCES)
  .filter(c => !MANDATORY_CATEGORIES.includes(c));

// Resolve all orgs this user belongs to (complaint affects ALL org memberships)
const memberships = await db
  .select({ orgId: organizationMembers.orgId })
  .from(organizationMembers)
  .where(eq(organizationMembers.userId, userId));

// Upsert: creates rows if they don't exist, updates if they do
for (const { orgId } of memberships) {
  for (const category of nonMandatoryCategories) {
    await db.insert(notificationPreferences)
      .values({
        userId,
        orgId,
        category,
        emailEnabled: false,
        emailFrequency: DEFAULT_PREFERENCES[category]?.emailFrequency ?? 'immediate',
      })
      .onConflictDoUpdate({
        target: [notificationPreferences.userId, notificationPreferences.orgId, notificationPreferences.category],
        set: { emailEnabled: false },
      });
  }
}
```

This ensures users who never customized preferences (relying on defaults with zero rows) get explicit `emailEnabled: false` rows created across ALL their org memberships, preventing further email delivery.

#### 3. Cache email module import
**File**: `apps/api/src/modules/notifications/email.processor.ts`
**Line**: 45

The dynamic `import('@tinyops/email')` is re-evaluated on every job execution. Cache it at the class level:

```typescript
private emailModule: typeof import('@tinyops/email') | null = null;

private async getEmailModule() {
  if (!this.emailModule) {
    this.emailModule = await import('@tinyops/email');
  }
  return this.emailModule;
}

// In process():
const { sendTemplateEmail } = await this.getEmailModule();
```

### Tests (write alongside implementation — TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests
- **recipient-resolver.test.ts**: Test admin cache hit (second call doesn't query DB); test cache expires after TTL (61s)
- **resend-webhook.service.test.ts**: Test batch preference update uses single query
- **email.processor.test.ts**: Test email module cached after first import

### Success Criteria

#### Automated Verification
- [ ] All updated tests pass
- [ ] Type checking passes
- [ ] Linting passes

#### Manual Verification
- [ ] RecipientResolver only queries admins once per org per job
- [ ] Complaint handler executes 1 UPDATE instead of N
- [ ] Email module import logged only once per processor lifecycle

---

## Testing Strategy

Tests are integrated into each phase above using TDD. The full test suite covers:

| File | Phases | Test Count |
|------|--------|------------|
| `suppression.service.test.ts` | DONE (PR #193) | 14 shipped + 1 new |
| `payment-failure.processor.test.ts` | 3 | 6+ |
| `notifications.service.test.ts` | 4, 9 | 18+ |
| `email-queue.service.test.ts` | DONE (PR #193) | 3 shipped |
| `email.processor.test.ts` | 5, 8, 11 | 11+ |
| `notification-trigger.processor.test.ts` | 5, 9 | 6+ |
| `digest.processor.test.ts` | 1, 5, 8, 10 | 12+ |
| `recipient-resolver.test.ts` | 6, 7, 11 | 10+ |
| `resend-webhook.service.test.ts` | 6, 11 | 9+ |

**Total**: 80+ test cases across 9 files, covering all 7 untested notification module files plus the 2 resend webhook files.

## Performance Considerations

- **Batch preference query** (Phase 1): Reduces digest processing from O(N) DB queries per user to O(1). For 50 notifications, this is 50x fewer queries.
- **Cursor pagination** (Phase 1): Memory usage bounded to 100 orgs at a time regardless of total tenant count.
- **Job timeout** (Phase 1): Prevents queue stall. If one digest run exceeds 4 minutes, it stops gracefully and remaining orgs process on next cron cycle.
- **In-memory suppression fallback** (PR #193, shipped): Zero additional DB queries. Bounded by 10k cache cap with 60s eviction. No performance concern.
- **"Read in-app = skip email"** (Phase 8): Adds 1 query per email job, but eliminates unnecessary email sends (net positive on Resend quota).
- **Notification grouping** (Phase 8): Frontend-only computation on already-fetched data. No additional API calls.
- **Admin cache in RecipientResolver** (Phase 11): Eliminates redundant admin queries within a single job. Cache cleared per job boundary to prevent stale data.
- **Batch complaint update** (Phase 11): Reduces N UPDATE queries to 1 for spam complaint handling.
- **Email module caching** (Phase 11): Eliminates repeated dynamic import overhead per email job.
- **Faster polling** (Phase 8): 15s for unread count (lightweight COUNT query), 30s for full list. Visibility-gated to avoid background tab overhead.

## Migration Notes

All migrations use Drizzle: `pnpm --filter @tinyops/db drizzle-kit generate` then `DATABASE_URL=... pnpm --filter @tinyops/db db:migrate`.

| Phase | Migration | Table | Change |
|-------|-----------|-------|--------|
| 1 | Add index `idx_notifications_user_org_cat_created` | `notifications` | Composite index for `_digest_sent` checks and suppression fallback. Drop redundant `idx_notifications_user_org_cat`. |
| 1 | Mark `createdAt` as `.notNull()` | `notifications` | Backfill NULLs first (`UPDATE ... SET created_at = NOW() WHERE created_at IS NULL`), then SET NOT NULL. |
| 2 | Add index `idx_notifications_org_cat_resource_created` | `notifications` | Index for Phase 9 escalation counter queries. Suppression now uses in-memory fallback (PR #193), no DB fallback needed. |
| 7 | Add `expiresAt` | `unsubscribe_tokens` | New nullable timestamp. Existing tokens continue to work (NULL = non-expiring). |
| 7 | Backfill `team_updates` preferences | `notification_preferences` | INSERT explicit `immediate` rows for existing users to freeze behavior before changing the default. |
| 8c | Add `reason` | `notifications` | New nullable varchar(255). Existing notifications will have NULL reason. |
| 9 | Add `snoozedUntil` | `notifications` | New nullable timestamp. Existing notifications are not snoozed (NULL). |
| 9 | Add `suppressionWindowMs` | `notification_preferences` | New nullable integer. NULL = use system default (1 hour). |

Migrations should be batched where possible. Phases 1+2 indexes can share one run. Phase 7 changes share another. Phases 8c+9 can share a third.

## References

- Issue #187: [BUG] N+1 query in digest processor and unbounded org iteration
- Issue #188: [GAP] Notifications module (7 files) has zero test coverage
- Business review: `.context/reviews/business-review-187-188.md`
- UX review: `.context/reviews/ux-review-187-188.md`
- Consumer review: `.context/reviews/consumer-review-187-188.md`
- Digest processor: `apps/api/src/modules/notifications/digest.processor.ts`
- Suppression service: `apps/api/src/modules/notifications/suppression.service.ts`
- Notifications service: `apps/api/src/modules/notifications/notifications.service.ts`
- Email processor: `apps/api/src/modules/notifications/email.processor.ts`
- Payment failure processor: `apps/api/src/modules/notifications/payment-failure.processor.ts`
- Recipient resolver: `apps/api/src/modules/notifications/recipient-resolver.ts`
- Notification trigger processor: `apps/api/src/modules/notifications/notification-trigger.processor.ts`
- Email queue service: `apps/api/src/modules/notifications/email-queue.service.ts`
- Resend webhook service: `apps/api/src/modules/resend-webhook/resend-webhook.service.ts`
- Notification center: `apps/web/src/components/notifications/notification-center.tsx`
- Notifications tab: `apps/web/src/components/settings/notifications-tab.tsx`
- Digest email template: `packages/email/src/templates/daily-digest.tsx`
- DB schema: `packages/db/src/schema/notifications.ts`, `notification-preferences.ts`, `unsubscribe-tokens.ts`
