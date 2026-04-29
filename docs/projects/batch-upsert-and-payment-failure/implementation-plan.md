## AI Context Summary

- **Purpose**: Fix N+1 query in PR Health upsertFindings (#118) and build complete payment failure handling with dunning flow (#115)
- **Use When**: Implementing batch upsert optimization and payment failure lifecycle (tracking, notifications, banners, downgrade, recovery)
- **Key Components**: billing.service.ts, stripe-webhook.service.ts, pr-health.service.ts, organizations schema, dashboard layout, settings billing tab, billing UI components, email notifications, BullMQ workers
- **Critical Dependencies**: Stripe webhooks (invoice.payment_failed, invoice.payment_succeeded, customer.subscription.updated, customer.subscription.deleted), Drizzle ORM, Resend email API, BullMQ workers, React context for shared polling
- **Common Patterns**: ActiveFreezeBanner (dashboard banner), EmailProvider (Resend transactional email), fire-and-forget async with state maps, usePoll hook, @Req() req: AuthenticatedRequest controller pattern
- **Related Files**: `.context/review-118-115-business.md`, `.context/review-118-115-ux.md`, `.context/review-118-115-consumer.md`

# Batch Upsert & Payment Failure Handling — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files for each phase

## Overview

Two issues, one branch. Issue #118 fixes an N+1 query where `upsertFindings` issues one INSERT per finding (up to 150+ per scan). Issue #115 builds the complete payment failure lifecycle — from Stripe webhook to dashboard banner to email notifications to graceful downgrade and recovery.

The business review scored #115 at 5/5 (revenue integrity) and #118 at 5/5 tech (textbook fix). Both ship together because #118 is a quick fix and #115 needs the rest of the week.

## Current State Analysis

### Issue #118 — N+1 Query
- **File**: `apps/api/src/modules/pr-health/pr-health.service.ts:512-551`
- `upsertFindings()` loops over each finding individually with `await db.insert(findings).values({...}).onConflictDoUpdate({...})`
- For a repo with 30 PRs × 5 rules = 150 sequential DB round-trips per scan
- Unique constraint: `idx_findings_unique` on `(orgId, repo, prNumber, rule)` — supports `onConflictDoUpdate`
- After inserts, line 547-550 marks stale findings as resolved (single UPDATE, already efficient)

### Issue #115 — Payment Failure
- **File**: `apps/api/src/modules/billing/billing.service.ts:174-182`
- `handlePaymentFailed()` only does `console.warn` — no state tracking, no notification, no downgrade
- **No `invoice.payment_succeeded` handler** in webhook router (`stripe-webhook.service.ts:33-54`)
- Organizations schema (`packages/db/src/schema/organizations.ts`) has no payment status columns — imports only `pgTable, uuid, varchar, text, timestamp, uniqueIndex, jsonb` (no `integer`)
- `handleSubscriptionDeleted()` (line 148-172) already downgrades to free and disables excess rules — reusable pattern
- `handleCheckoutCompleted()` (line 110-129) only sets plan — does NOT re-enable rules disabled by downgrade
- `handleSubscriptionUpdated()` (line 131-146) only updates plan — also does NOT re-enable rules (Portal reactivation fires this, not checkout)
- BillingTab (settings/page.tsx:684-728) is entirely static — hardcoded usage, no "Manage Billing" button
- Email infrastructure exists via `EmailProvider` (Resend API) — `executeAction` returns `ActionResult` with `{success, error?}` rather than throwing
- BullMQ + Redis worker infrastructure exists — used by digest, rule executor, etc.
- `ActiveFreezeBanner` in `app/(dashboard)/layout.tsx:14` provides the exact pattern for a payment failure banner — uses `aria-live="assertive"`
- Existing `Skeleton` component (`components/ui/skeleton.tsx`) uses `animate-shimmer` (not `animate-pulse`)
- Existing `UpgradeModal` uses spring animation with `bounce: 0.15, duration: 0.3` and `scale: 0.95`
- Billing controller uses `@Req() req: AuthenticatedRequest` pattern with `req.user.orgId` / `req.user.userId` — NO custom `@OrgId`/`@UserId` param decorators exist
- No `NEXT_PUBLIC_STRIPE_*` env vars exist in frontend
- Stripe webhook test mock only includes 4 handlers — needs `handlePaymentSucceeded` added

### Key Discoveries
- `handleSubscriptionDeleted` disables rules by setting `mode: 'disabled', enabled: false` (line 169) — no tracking of auto-disabled vs. manually disabled
- The billing controller restricts checkout and portal to `owner/admin` roles (line 28-44)
- Rules have `mode` column with values `live`/`shadow`/`disabled` — re-enablement must preserve the original mode (not force to `live`)
- `orgMembers` table has `role` column (`owner/admin/member`) — determines banner variant
- Stripe's default retry schedule: 3-4 attempts over ~1-3 weeks, then `customer.subscription.deleted` fires
- Portal reactivation fires `customer.subscription.updated`, NOT `checkout.session.completed`
- `PLAN_LIMITS` in `packages/shared/src/constants/limits.ts` defines all tier limits
- `invoice.customer` in Stripe SDK v17 can be `string | Stripe.Customer | Stripe.DeletedCustomer | null`

## What We're NOT Doing

- **Not building our own retry scheduler** — Stripe Smart Retries handle retries natively
- **Not building a custom payment form** — Stripe Portal handles card updates; Stripe Checkout handles new subscriptions
- **Not implementing HTML emails** — plain text via existing EmailProvider (matches digest pattern)
- **Not adding usage-based billing or metered add-ons** — separate feature
- **Not building a generic notification system** — billing components are purpose-built
- **Not auto-downgrading on deploy** — Phase 8 retroactive audit is manual/scripted

## Implementation Approach

8 phases, ordered by dependency chain. Phase 1 (#118) is independent. Phases 2-8 (#115) build on each other.

---

## Phase 1: Batch Upsert & Loading State Evolution (#118)

### Overview
Replace the loop-based individual INSERT/UPDATE in `upsertFindings` with concurrent chunked operations inside a transaction. Update frontend loading states for the faster scan response.

### Implementation

#### 1. Batch the findings upsert
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Replace lines 512-551

```typescript
private async upsertFindings(orgId: string, repo: string, newFindings: Finding[]) {
  const db = getDb();
  const now = new Date();

  const toUpsert = newFindings.filter((f) => f.severity !== 'ok');

  if (toUpsert.length > 0) {
    // Transaction ensures atomicity — if any chunk fails, all roll back.
    // Promise.all within each chunk fires queries concurrently (up to 20 at once)
    // instead of sequentially. This is parallelism, not true multi-row batch INSERT,
    // because Drizzle does not support per-row dynamic values in batch onConflictDoUpdate.
    // Chunk size of 20 keeps within typical connection pool limits.
    await db.transaction(async (tx) => {
      const CHUNK_SIZE = 20;
      for (let i = 0; i < toUpsert.length; i += CHUNK_SIZE) {
        const chunk = toUpsert.slice(i, i + CHUNK_SIZE);
        await Promise.all(
          chunk.map((f) =>
            tx
              .insert(findings)
              .values({
                orgId,
                repo,
                prNumber: f.prNumber,
                prTitle: f.prTitle,
                author: f.author,
                rule: f.rule,
                severity: f.severity,
                detail: f.detail,
                value: f.value,
                url: f.url,
                status: 'active',
                lastSeenAt: now,
              })
              .onConflictDoUpdate({
                target: [findings.orgId, findings.repo, findings.prNumber, findings.rule],
                set: {
                  lastSeenAt: now,
                  detail: f.detail,
                  value: f.value,
                  status: 'active',
                  snoozedUntil: null,
                  resolvedAt: null,
                },
              }),
          ),
        );
      }
    });
  }

  // Runs outside the transaction (same as current behavior). If this fails,
  // findings stay active (safe default). The lt() ensures newly-upserted
  // findings (lastSeenAt = now) are NOT marked resolved.
  // Concurrent scans for the same org/repo are prevented by scanInProgress Set.
  await db
    .update(findings)
    .set({ status: 'resolved', resolvedAt: now })
    .where(
      and(
        eq(findings.orgId, orgId),
        eq(findings.repo, repo),
        eq(findings.status, 'active'),
        lt(findings.lastSeenAt, now),
      ),
    );
}
```

#### 2. Threshold-based loading states
**File**: Frontend scan results component (where `ScanReveal` / scan polling renders)
**Changes**: Add elapsed-time-based loading strategy

After the batch fix, scans that previously took ~3s may complete in <800ms. The loading UI must adapt:

| Elapsed | Strategy |
|---------|----------|
| < 100ms | Render findings directly with stagger animation (opacity 0→1, translate-y 4px→0, 150ms per item, 50ms stagger) |
| < 800ms | Show `Skeleton` rows (using existing `Skeleton` component with `animate-shimmer`), then stagger reveal |
| < 3000ms | Show pulsing dot + "Scanning N open PRs..." status text, then stagger reveal |
| > 3000ms | Full progress bar (existing `ScanReveal` behavior, fallback for slow/degraded scans) |

Implementation: Add a `startedAt = Date.now()` ref in the scan polling hook. On completion, compute `elapsed = Date.now() - startedAt` and choose rendering strategy. Use existing `Skeleton` component (`components/ui/skeleton.tsx`) for the skeleton tier — NOT raw `animate-pulse` divs.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- `upsertFindings` with 0 findings (no-op, no DB call)
- `upsertFindings` with all `ok` severity (no inserts)
- `upsertFindings` with 100 findings (verify all persisted)
- `upsertFindings` with duplicate findings (verify upsert — `lastSeenAt` updated)
- `upsertFindings` with stale findings (verify resolved status set)
- Transaction rollback on DB error (verify no partial state)

### Success Criteria

#### Automated Verification
- [ ] All existing PR Health tests pass
- [ ] New unit tests pass
- [ ] TypeScript compilation passes
- [ ] Lint passes

#### Manual Verification
- [ ] Scan repo with 10+ PRs — findings appear correctly
- [ ] Re-scan — findings update (no duplicates)
- [ ] Close a PR and re-scan — finding marked resolved
- [ ] Fast scans (<800ms) show skeleton, not full progress bar
- [ ] Slow scans (>3s) still show full progress bar

---

## Phase 2: Database Schema — Payment Status Columns (#115)

### Overview
Add payment failure tracking columns to the organizations table. Add `disabledByDowngrade` and `previousMode` columns to rules table for recovery re-enablement.

### Deployment note
Phase 2 migration MUST be applied BEFORE Phase 3 code deploys. All new columns have defaults, so migration is zero-downtime.

### Implementation

#### 1. Update organizations schema
**File**: `packages/db/src/schema/organizations.ts`
**Changes**: Add `integer` to imports; add 4 new columns after `stripeSubscriptionId`

Update import line:
```typescript
import { pgTable, uuid, varchar, text, integer, timestamp, uniqueIndex, jsonb } from 'drizzle-orm/pg-core';
```

Add columns:
```typescript
paymentStatus: varchar('payment_status', { length: 20 }).default('active').notNull(),
paymentFailedAt: timestamp('payment_failed_at', { withTimezone: true }),
paymentFailAttempts: integer('payment_fail_attempts').default(0).notNull(),
downgradeNotifiedAt: timestamp('downgrade_notified_at', { withTimezone: true }),
```

#### 2. Update rules schema
**File**: `packages/db/src/schema/rules.ts`
**Changes**: Add 2 columns (`boolean` is already imported)

```typescript
disabledByDowngrade: boolean('disabled_by_downgrade').default(false).notNull(),
previousMode: varchar('previous_mode', { length: 10 }),
```

`previousMode` stores the rule's mode (`live` or `shadow`) before downgrade-disabling, so recovery restores it correctly instead of forcing everything to `live`.

#### 3. Update shared Organization type
**File**: `packages/shared/src/types/user.ts`
**Changes**: Add type and update interface

```typescript
export type PaymentStatus = 'active' | 'past_due' | 'unpaid';

export interface Organization {
  // ... existing fields
  paymentStatus: PaymentStatus;
  paymentFailedAt?: Date;
  paymentFailAttempts: number;
  downgradeNotifiedAt?: Date;
}
```

#### 4. Generate and apply migration
```bash
cd packages/db && pnpm drizzle-kit generate
# Review generated SQL
DATABASE_URL=$(grep DATABASE_URL apps/api/.env.local | cut -d= -f2-) pnpm --filter @tinyops/db db:migrate
```

### Tests

#### Unit Tests
- Schema compiles without errors
- New columns have correct defaults

### Success Criteria

#### Automated Verification
- [ ] `drizzle-kit generate` produces clean migration SQL
- [ ] Migration applies without errors
- [ ] TypeScript compilation passes with updated types
- [ ] Existing tests pass (all new columns have defaults)

#### Manual Verification
- [ ] Query organizations table — new columns exist with correct defaults
- [ ] Query rules table — `disabled_by_downgrade` and `previous_mode` columns exist

---

## Phase 3: Webhook Handlers — Payment State Machine (#115)

### Overview
Upgrade `handlePaymentFailed`, add `handlePaymentSucceeded`, update `handleSubscriptionDeleted` to track downgrade-disabled rules, update `handleCheckoutCompleted` AND `handleSubscriptionUpdated` to re-enable downgrade-disabled rules. Add all necessary imports upfront.

### Implementation

#### 1. Update imports (needed for ALL subsequent phases)
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Replace line 3

```typescript
import { getDb, organizations, rules, executions, integrations, users, orgMembers } from '@tinyops/db';
import { eq, sql, and, desc, gte, isNull } from 'drizzle-orm';
import { PLAN_LIMITS, type PlanType } from '@tinyops/shared';
import { EmailProvider } from '../integrations/providers/email.provider';
import { Queue } from 'bullmq';
```

#### 2. Add `invoice.payment_succeeded` to webhook router
**File**: `apps/api/src/modules/billing/stripe-webhook.service.ts`
**Changes**: Add new case after `invoice.payment_failed`

```typescript
case 'invoice.payment_succeeded':
  await this.billingService.handlePaymentSucceeded(
    event.data.object as Stripe.Invoice,
  );
  break;
```

#### 3. Add `handlePaymentSucceeded` with race condition guards
**File**: `apps/api/src/modules/billing/billing.service.ts`

```typescript
async handlePaymentSucceeded(invoice: Stripe.Invoice) {
  if (!invoice.customer) return;
  const customerId = typeof invoice.customer === 'string'
    ? invoice.customer
    : invoice.customer.id;
  const db = getDb();

  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.stripeCustomerId, customerId))
    .limit(1);
  if (!org) return;

  // Guard: no-op if already active
  if (org.paymentStatus === 'active') return;

  // Guard: if subscription was already deleted (stale webhook after cancellation),
  // do NOT reset state — the org is properly downgraded
  if (!org.stripeSubscriptionId) return;

  // If org was in 'unpaid' state (subscription deleted then re-created via portal),
  // also re-enable rules that were auto-disabled by downgrade
  if (org.paymentStatus === 'unpaid') {
    await this.reEnableDowngradeDisabledRules(org.id);
  }

  await db
    .update(organizations)
    .set({
      paymentStatus: 'active',
      paymentFailedAt: null,
      paymentFailAttempts: 0,
      updatedAt: new Date(),
    })
    .where(eq(organizations.id, org.id));
}
```

#### 4. Upgrade `handlePaymentFailed` with type-safe customer extraction
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Replace lines 174-182

```typescript
async handlePaymentFailed(invoice: Stripe.Invoice) {
  if (!invoice.customer) return;
  const customerId = typeof invoice.customer === 'string'
    ? invoice.customer
    : invoice.customer.id;
  const db = getDb();

  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.stripeCustomerId, customerId))
    .limit(1);
  if (!org) return;

  // Guard: ignore free plan orgs (spurious webhook)
  if (org.plan === 'free') return;

  // Guard: don't downgrade from 'unpaid' to 'past_due' (idempotent for race conditions)
  if (org.paymentStatus === 'unpaid') return;

  const isFirstFailure = org.paymentStatus === 'active';
  const attemptCount = (org.paymentFailAttempts ?? 0) + 1;

  await db
    .update(organizations)
    .set({
      paymentStatus: 'past_due',
      paymentFailedAt: isFirstFailure ? new Date() : org.paymentFailedAt,
      paymentFailAttempts: attemptCount,
      updatedAt: new Date(),
    })
    .where(eq(organizations.id, org.id));

  await this.sendPaymentFailureEmail(org, attemptCount);
}
```

#### 5. Update `handleSubscriptionDeleted` — track downgrade-disabled rules with previous mode
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Modify lines 148-172

```typescript
async handleSubscriptionDeleted(subscription: Stripe.Subscription) {
  const db = getDb();
  const customerId = subscription.customer as string;

  const [org] = await db.select().from(organizations).where(eq(organizations.stripeCustomerId, customerId)).limit(1);
  if (!org) return;

  await db.update(organizations).set({
    plan: 'free',
    paymentStatus: 'unpaid',
    stripeSubscriptionId: null,
    updatedAt: new Date(),
  }).where(eq(organizations.id, org.id));

  const maxRules = PLAN_LIMITS.free.maxRules;
  const orgRules = await db.select().from(rules)
    .where(and(eq(rules.orgId, org.id), sql`${rules.mode} != 'disabled'`))
    .orderBy(desc(rules.createdAt));

  const disabledCount = orgRules.length > maxRules ? orgRules.length - maxRules : 0;

  if (orgRules.length > maxRules) {
    const toDisable = orgRules.slice(maxRules);
    for (const rule of toDisable) {
      await db
        .update(rules)
        .set({
          previousMode: rule.mode,
          mode: 'disabled',
          enabled: false,
          disabledByDowngrade: true,
          updatedAt: new Date(),
        })
        .where(eq(rules.id, rule.id));
    }
  }

  // Send downgrade email (org is intentionally pre-update state for plan name)
  await this.sendDowngradeEmail(org, disabledCount);
}
```

#### 6. Extract shared rule re-enablement helper
**File**: `apps/api/src/modules/billing/billing.service.ts`

```typescript
private async reEnableDowngradeDisabledRules(orgId: string) {
  const db = getDb();
  const disabledRules = await db
    .select({ id: rules.id, previousMode: rules.previousMode })
    .from(rules)
    .where(and(eq(rules.orgId, orgId), eq(rules.disabledByDowngrade, true)));

  for (const rule of disabledRules) {
    await db
      .update(rules)
      .set({
        mode: rule.previousMode ?? 'live',
        enabled: true,
        disabledByDowngrade: false,
        previousMode: null,
        updatedAt: new Date(),
      })
      .where(eq(rules.id, rule.id));
  }
}
```

#### 7. Update `handleCheckoutCompleted` — re-enable rules + clear payment state
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Add after plan update (after line 128)

```typescript
await this.reEnableDowngradeDisabledRules(orgId);

await db
  .update(organizations)
  .set({
    paymentStatus: 'active',
    paymentFailedAt: null,
    paymentFailAttempts: 0,
    downgradeNotifiedAt: null,
    updatedAt: new Date(),
  })
  .where(eq(organizations.id, orgId));
```

#### 8. Update `handleSubscriptionUpdated` — re-enable rules on Portal reactivation
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Add after plan update in `handleSubscriptionUpdated` (after line 144)

Portal reactivation fires `customer.subscription.updated`, NOT `checkout.session.completed`. This handler must also re-enable rules.

```typescript
// After plan update — only clear payment state if Stripe confirms subscription is healthy.
// This prevents premature clearing on plan-change events while payment is still failing.
if (org.paymentStatus !== 'active' && subscription.status === 'active') {
  await this.reEnableDowngradeDisabledRules(org.id);

  await db
    .update(organizations)
    .set({
      paymentStatus: 'active',
      paymentFailedAt: null,
      paymentFailAttempts: 0,
      downgradeNotifiedAt: null,
      updatedAt: new Date(),
    })
    .where(eq(organizations.id, org.id));
}
```

#### 9. Update webhook test mock
**File**: Webhook service test file
**Changes**: Add `handlePaymentSucceeded` to the mock

```typescript
handlePaymentSucceeded: vi.fn().mockResolvedValue(undefined),
```

Add test case for `invoice.payment_succeeded` routing.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- `handlePaymentFailed`: sets `past_due`, increments attempts, first failure sets `paymentFailedAt`
- `handlePaymentFailed`: ignores free plan orgs
- `handlePaymentFailed`: ignores orgs already `unpaid` (idempotent race guard)
- `handlePaymentFailed`: null `invoice.customer` returns early
- `handlePaymentSucceeded`: resets to `active`, clears counters
- `handlePaymentSucceeded`: no-op if already `active`
- `handlePaymentSucceeded`: no-op if `stripeSubscriptionId` is null (stale event after deletion)
- `handlePaymentSucceeded`: re-enables `disabledByDowngrade` rules when recovering from `unpaid`
- `handlePaymentSucceeded`: restores `previousMode` (not forced to `live`)
- `handleSubscriptionDeleted`: sets `unpaid`, disables excess rules with `disabledByDowngrade: true`, preserves `previousMode`
- `handleCheckoutCompleted`: re-enables rules, clears payment state
- `handleSubscriptionUpdated`: re-enables rules when `paymentStatus !== 'active'` (Portal reactivation path)
- Webhook router: `invoice.payment_succeeded` case routes correctly

#### Integration Tests
- Full lifecycle: payment_failed → payment_succeeded → verify org reset + rules active
- Full lifecycle: payment_failed → subscription_deleted → subscription_updated (Portal) → verify rules re-enabled with correct modes
- Race condition: subscription_deleted then stale payment_succeeded → verify state stays `unpaid`

### Success Criteria

#### Automated Verification
- [ ] All unit and integration tests pass
- [ ] TypeScript compilation passes
- [ ] Lint passes

#### Manual Verification
- [ ] Stripe CLI: trigger `invoice.payment_failed` → verify `past_due`
- [ ] Stripe CLI: trigger `invoice.payment_succeeded` → verify reset to `active`
- [ ] Verify `paymentFailAttempts` increments on each failure
- [ ] Verify rule modes restored correctly (shadow rules return to shadow, not live)

---

## Phase 4: Billing API & Shared Context (#115)

### Overview
Add `/api/billing/status` endpoint. Create a shared `BillingStatusProvider` React context so all consumers (banner, modal, billing tab) share a single polling instance instead of creating duplicate polls.

### Implementation

#### 1. Add `getBillingStatus` method
**File**: `apps/api/src/modules/billing/billing.service.ts`

```typescript
async getBillingStatus(orgId: string, userId: string) {
  const db = getDb();

  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);
  if (!org) throw new BadRequestException('Organization not found');

  const [member] = await db
    .select({ role: orgMembers.role })
    .from(orgMembers)
    .where(and(eq(orgMembers.orgId, orgId), eq(orgMembers.userId, userId)))
    .limit(1);

  const isOwner = org.ownerId === userId;
  const isAdmin = member?.role === 'admin';
  const isBillingManager = isOwner || isAdmin;

  const usage = await this.getUsage(orgId);

  return {
    orgId,
    plan: (org.plan ?? 'free') as PlanType,
    paymentStatus: (org.paymentStatus ?? 'active') as string,
    paymentFailedAt: org.paymentFailedAt?.toISOString() ?? null,
    paymentFailAttempts: org.paymentFailAttempts ?? 0,
    downgradeNotifiedAt: org.downgradeNotifiedAt?.toISOString() ?? null,
    isBillingManager,
    hasStripeCustomer: !!org.stripeCustomerId,
    hasActiveSubscription: !!org.stripeSubscriptionId,
    usage,
  };
}

async markDowngradeNotified(orgId: string) {
  const db = getDb();
  await db
    .update(organizations)
    .set({ downgradeNotifiedAt: new Date(), updatedAt: new Date() })
    .where(eq(organizations.id, orgId));
}
```

Note: `getBillingStatus` explicitly serializes dates to ISO strings to avoid JSON serialization ambiguity.

#### 2. Add controller endpoints
**File**: `apps/api/src/modules/billing/billing.controller.ts`
**Changes**: Add using `@Req() req: AuthenticatedRequest` pattern (matching existing endpoints)

```typescript
@Get('status')
@UseGuards(JwtGuard, OrgGuard)
async getStatus(@Req() req: AuthenticatedRequest) {
  return this.billingService.getBillingStatus(req.user.orgId, req.user.userId);
}

@Post('downgrade-notified')
@UseGuards(JwtGuard, OrgGuard)
async markDowngradeNotified(@Req() req: AuthenticatedRequest) {
  return this.billingService.markDowngradeNotified(req.user.orgId);
}
```

Note: `downgrade-notified` uses same guard chain as `usage` (GET). Any authenticated member can dismiss the modal — this is intentional since all users see the modal.

#### 3. Add frontend API client methods
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add after `getUsage`

```typescript
getBillingStatus: () =>
  request<{
    orgId: string;
    plan: string;
    paymentStatus: 'active' | 'past_due' | 'unpaid';
    paymentFailedAt: string | null;
    paymentFailAttempts: number;
    downgradeNotifiedAt: string | null;
    isBillingManager: boolean;
    hasStripeCustomer: boolean;
    hasActiveSubscription: boolean;
    usage: {
      plan: string;
      rules: { used: number; limit: number };
      executionsPerDay: { used: number; limit: number };
      integrations: { used: number; limit: number };
    };
  }>('/api/billing/status'),

createPortalSession: () =>
  request<{ url: string }>('/api/billing/portal', { method: 'POST' }),

createCheckoutSession: (priceId: string) =>
  request<{ url: string }>('/api/billing/checkout', {
    method: 'POST',
    body: JSON.stringify({ priceId }),
  }),

markDowngradeNotified: () =>
  request<void>('/api/billing/downgrade-notified', { method: 'POST' }),
```

#### 4. Create shared `BillingStatusProvider` context
**File**: `apps/web/src/contexts/billing-status-context.tsx` (new file)

Single polling instance shared by all consumers (banner, modal, billing tab). Polls every 60s when payment is failing, every 5 minutes when active. Refreshes on tab focus (for Stripe Portal return).

```typescript
'use client';

import { createContext, useContext, useEffect, useState } from 'react';
import { usePoll } from '@/hooks/use-poll';
import { apiClient } from '@/lib/api-client';

type BillingStatus = Awaited<ReturnType<typeof apiClient.getBillingStatus>>;

interface BillingStatusContextValue {
  billingStatus: BillingStatus | null;
  loading: boolean;
  refresh: () => Promise<void>;
}

const BillingStatusContext = createContext<BillingStatusContextValue>({
  billingStatus: null,
  loading: true,
  refresh: async () => {},
});

export function BillingStatusProvider({ children }: { children: React.ReactNode }) {
  // useState (not useRef) so that changing the interval triggers usePoll to
  // recreate its setInterval via the intervalMs dependency in useEffect.
  const [pollInterval, setPollInterval] = useState(300_000);

  const { data, loading, refresh } = usePoll(
    () => apiClient.getBillingStatus(),
    pollInterval,
  );

  // Switch polling cadence: 60s when failing, 5min when active
  useEffect(() => {
    if (data) {
      const nextInterval = data.paymentStatus !== 'active' ? 60_000 : 300_000;
      setPollInterval((prev) => prev !== nextInterval ? nextInterval : prev);
    }
  }, [data?.paymentStatus]);

  // Refresh on tab focus (user returning from Stripe Portal)
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refresh();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [refresh]);

  return (
    <BillingStatusContext.Provider value={{ billingStatus: data, loading, refresh }}>
      {children}
    </BillingStatusContext.Provider>
  );
}

export function useBillingStatus() {
  return useContext(BillingStatusContext);
}
```

#### 5. Add provider to dashboard layout
**File**: `apps/web/src/app/(dashboard)/providers.tsx`
**Changes**: Wrap with `BillingStatusProvider`

```typescript
import { BillingStatusProvider } from '@/contexts/billing-status-context';

// Wrap children with BillingStatusProvider alongside existing SessionProvider
```

#### 6. Required environment variables
**File**: `apps/web/.env.local` (document, do not commit)

```
NEXT_PUBLIC_STRIPE_PRO_MONTHLY_PRICE_ID=price_xxx
```

This is required for the "Upgrade to Pro" button. If not set, the button will be hidden (not broken) — add a guard: `{plan === 'free' && process.env.NEXT_PUBLIC_STRIPE_PRO_MONTHLY_PRICE_ID && (...)}`

### Tests

#### Unit Tests
- `getBillingStatus`: returns correct payment state, `isBillingManager` for owner vs member
- `markDowngradeNotified`: sets timestamp
- Context provider: shared data across multiple consumers

### Success Criteria

#### Automated Verification
- [ ] TypeScript compilation passes
- [ ] Controller endpoint tests pass
- [ ] Context provider renders without errors

#### Manual Verification
- [ ] `GET /api/billing/status` returns correct data
- [ ] Only ONE poll to `/api/billing/status` visible in Network tab (not 2-3)
- [ ] Tab focus triggers immediate refresh

---

## Phase 5: Email Notifications — Day-Based Scheduling (#115)

### Overview
Implement escalating email notifications. Emails are keyed to calendar days (not just webhook attempt count) using BullMQ delayed jobs, ensuring the full 5-email sequence fires regardless of Stripe's retry timing.

### Implementation

#### 1. Email send helper with proper ActionResult handling
**File**: `apps/api/src/modules/billing/billing.service.ts`

```typescript
private emailProvider = new EmailProvider();

private async sendEmail(to: string, subject: string, body: string) {
  const result = await this.emailProvider.executeAction({}, 'send', { to, subject, body });
  if (!result.success) {
    console.warn(`Billing email failed: ${result.error}`);
  }
}
```

#### 2. Payment failure email (triggered by webhook)
**File**: `apps/api/src/modules/billing/billing.service.ts`

Only sends the immediate first-failure email. Day-based follow-ups are scheduled via worker.

```typescript
private async sendPaymentFailureEmail(
  org: { id: string; name: string; ownerId: string; plan: string },
  attemptCount: number,
) {
  if (attemptCount !== 1) return; // Only send immediate email on first failure

  const db = getDb();
  const [owner] = await db
    .select({ email: users.email, name: users.name })
    .from(users)
    .where(eq(users.id, org.ownerId));
  if (!owner?.email) return;

  const settingsUrl = `${process.env.FRONTEND_URL ?? 'https://app.tinyops.dev'}/settings?tab=billing`;
  const planName = org.plan.charAt(0).toUpperCase() + org.plan.slice(1);

  await this.sendEmail(
    owner.email,
    `Payment failed for TinyOps ${planName}`,
    [
      `Hi ${owner.name ?? 'there'},`,
      '',
      `Your payment for TinyOps ${planName} failed on ${new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}.`,
      '',
      `We'll retry automatically in a few days. If you know your card details changed, you can update them here:`,
      settingsUrl,
      '',
      `You'll need to sign in to update your payment details.`,
      '',
      '— TinyOps',
      '',
      '---',
      `You're receiving this because you're the billing admin for ${org.name}.`,
    ].join('\n'),
  );
}
```

#### 3. Downgrade confirmation email
**File**: `apps/api/src/modules/billing/billing.service.ts`

```typescript
private async sendDowngradeEmail(
  org: { id: string; name: string; ownerId: string; plan: string },
  disabledRuleCount: number,
) {
  const db = getDb();
  const [owner] = await db
    .select({ email: users.email, name: users.name })
    .from(users)
    .where(eq(users.id, org.ownerId));
  if (!owner?.email) return;

  const settingsUrl = `${process.env.FRONTEND_URL ?? 'https://app.tinyops.dev'}/settings?tab=billing`;
  const planName = org.plan.charAt(0).toUpperCase() + org.plan.slice(1);

  await this.sendEmail(
    owner.email,
    `Your TinyOps plan has been downgraded to Free`,
    [
      `Hi ${owner.name ?? 'there'},`,
      '',
      `Your TinyOps ${planName} plan has been downgraded to Free.`,
      '',
      `What changed:`,
      `- Rules: ${PLAN_LIMITS.free.maxRules} active (${disabledRuleCount} paused)`,
      `- Executions: ${PLAN_LIMITS.free.maxExecutionsPerDay}/day`,
      `- Protected repos: ${PLAN_LIMITS.free.maxProtectedRepos}`,
      '',
      `Your data is preserved. Upgrade anytime to restore access:`,
      settingsUrl,
      '',
      '— TinyOps',
    ].join('\n'),
  );
}
```

#### 4. Day-based email worker
**File**: `apps/api/src/workers/payment-failure-email.worker.ts` (new file)

Scheduled emails at day 3, 7, and 12 after first failure, independent of Stripe retry timing.

```typescript
import { Queue, Worker, type ConnectionOptions } from 'bullmq';
import { logger } from '../common/logger';
import { getDb, organizations, users } from '@tinyops/db';
import { eq } from 'drizzle-orm';
import { EmailProvider } from '../modules/integrations/providers/email.provider';
import { PLAN_LIMITS } from '@tinyops/shared';

const emailProvider = new EmailProvider();

export async function createPaymentFailureEmailWorker(connection: ConnectionOptions) {
  const queue = new Queue('payment-failure-emails', { connection });

  const worker = new Worker(
    'payment-failure-emails',
    async (job) => {
      const { orgId, emailType } = job.data as { orgId: string; emailType: 'day3' | 'day7' | 'day12' };
      const db = getDb();

      const [org] = await db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
      if (!org) return;

      // Only send if org is still in a failure state
      if (org.paymentStatus === 'active') return;

      const [owner] = await db
        .select({ email: users.email, name: users.name })
        .from(users)
        .where(eq(users.id, org.ownerId));
      if (!owner?.email) return;

      const settingsUrl = `${process.env.FRONTEND_URL ?? 'https://app.tinyops.dev'}/settings?tab=billing`;
      const planName = (org.plan ?? 'free').charAt(0).toUpperCase() + (org.plan ?? 'free').slice(1);
      const name = owner.name ?? 'there';

      let subject: string;
      let body: string;

      switch (emailType) {
        case 'day3':
          subject = 'Payment retry failed — update needed';
          body = [
            `Hi ${name},`,
            '',
            `We retried your payment for TinyOps ${planName} and it's still failing.`,
            '',
            `If this isn't resolved, your plan will enter a grace period before being downgraded.`,
            '',
            `Update your payment method:`,
            settingsUrl,
            '',
            '— TinyOps',
          ].join('\n');
          break;
        case 'day7':
          subject = `Update needed: ${planName} plan payment`;
          body = [
            `Hi ${name},`,
            '',
            `Your TinyOps ${planName} payment has been failing for a week.`,
            '',
            `What happens next:`,
            `- Your ${planName} features remain active while Stripe retries`,
            `- After retries are exhausted, your plan will be downgraded to Free`,
            `- You'll lose access to features above the Free tier limits`,
            '',
            `To keep your ${planName} plan:`,
            settingsUrl,
            '',
            `If you intended to cancel, no action needed — your plan will switch to Free automatically.`,
            '',
            '— TinyOps',
          ].join('\n');
          break;
        case 'day12':
          subject = `Your ${planName} plan will be downgraded soon`;
          body = [
            `Hi ${name},`,
            '',
            `Your TinyOps ${planName} payment has been failing for 12 days.`,
            `Your plan will be downgraded to Free when retries are exhausted.`,
            '',
            `After downgrade:`,
            `- Rules limited to ${PLAN_LIMITS.free.maxRules}`,
            `- Executions limited to ${PLAN_LIMITS.free.maxExecutionsPerDay}/day`,
            '',
            `Update your payment method:`,
            settingsUrl,
            '',
            '— TinyOps',
          ].join('\n');
          break;
      }

      const result = await emailProvider.executeAction({}, 'send', { to: owner.email, subject, body });
      if (!result.success) {
        logger.warn({ orgId, emailType, error: result.error }, 'Payment failure email send failed');
      }
    },
    { connection },
  );

  worker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err: err.message }, 'Payment failure email job failed');
  });

  return { queue, worker };
}
```

#### 6. Register worker in worker-main.ts
**File**: `apps/api/src/worker-main.ts`
**Changes**: Import and start the payment failure email worker alongside existing workers

```typescript
import { createPaymentFailureEmailWorker } from './workers/payment-failure-email.worker';

// In the bootstrap function, alongside createPrHealthDigestWorker:
await createPaymentFailureEmailWorker(connection);
```

#### 5. Schedule delayed emails from `handlePaymentFailed`
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: After the first failure, enqueue delayed jobs

```typescript
// In handlePaymentFailed, after the DB update and immediate email:
if (isFirstFailure) {
  // BillingService runs in the NestJS API process, not the worker process.
  // Instantiate a BullMQ Queue with an inline IORedis connection (same pattern
  // as worker-main.ts). The Queue is short-lived — it only enqueues jobs.
  const IORedis = (await import('ioredis')).default;
  const connection = new IORedis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
    maxRetriesPerRequest: null,
  });
  const queue = new Queue('payment-failure-emails', { connection });
  await queue.add('day3', { orgId: org.id, emailType: 'day3' }, { delay: 3 * 86400000 });
  await queue.add('day7', { orgId: org.id, emailType: 'day7' }, { delay: 7 * 86400000 });
  await queue.add('day12', { orgId: org.id, emailType: 'day12' }, { delay: 12 * 86400000 });
  await connection.quit();
}
```

### Tests

#### Unit Tests
- `sendPaymentFailureEmail`: sends correct subject/body for attempt 1
- `sendPaymentFailureEmail`: no-op for attempts > 1 (handled by worker)
- `sendEmail`: logs warning on ActionResult.success === false (doesn't throw)
- `sendDowngradeEmail`: sends with correct disabled count
- Worker: day3/day7/day12 emails send correct copy
- Worker: no-op if org is back to `active` (resolved before email fires)

### Success Criteria

#### Automated Verification
- [ ] Email tests pass (mock EmailProvider)
- [ ] Worker tests pass
- [ ] TypeScript compilation passes

#### Manual Verification
- [ ] Trigger failure → check Resend dashboard for immediate email
- [ ] Verify delayed jobs enqueued in BullMQ dashboard

---

## Phase 6: Frontend — Banner, Billing Tab, Modals (#115)

### Overview
Build all frontend payment failure UI using the shared `BillingStatusProvider` from Phase 4. Implements all 5 banner states, grace period card, live billing tab, downgrade modal with strikethrough comparison, and paused repos/rules UI.

### Implementation

#### 1. Payment Failure Banner (5 states)
**File**: `apps/web/src/components/billing/payment-failure-banner.tsx` (new file)

Key design decisions from review findings:
- Uses `useRef` for previous status tracking (not useState — avoids dependency lint issues)
- Dismiss stored in `localStorage` with 24h timer (not session state)
- Non-dismissible after `paymentFailAttempts > 1` (escalation)
- States 1C/1D use `aria-live="assertive"` (matching ActiveFreezeBanner urgency)
- States 1A/1B/1E use `aria-live="polite"`
- "Reactivate" routes to `createCheckoutSession` when no subscription, `createPortalSession` when subscription exists
- Non-billing-managers see "Contact your billing admin" (no action buttons)
- State 1C includes countdown badge with days remaining
- States 1C/1D include "Need help?" support link

```typescript
'use client';

import { useRef, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CreditCard, AlertTriangle, Check, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useBillingStatus } from '@/contexts/billing-status-context';
import { apiClient } from '@/lib/api-client';
import { SUPPORT_EMAIL } from '@/lib/constants';

const DISMISS_KEY_PREFIX = 'tinyops:billing:banner-dismissed:';

export function PaymentFailureBanner() {
  const { billingStatus } = useBillingStatus();
  const [showSuccess, setShowSuccess] = useState(false);
  const [localDismissed, setLocalDismissed] = useState(false);
  const prevStatusRef = useRef<string | null>(null);

  // Detect recovery transition
  useEffect(() => {
    if (!billingStatus) return;
    const prev = prevStatusRef.current;
    prevStatusRef.current = billingStatus.paymentStatus;
    if (prev && prev !== 'active' && billingStatus.paymentStatus === 'active') {
      setShowSuccess(true);
      const timer = setTimeout(() => setShowSuccess(false), 5000);
      return () => clearTimeout(timer);
    }
  }, [billingStatus?.paymentStatus]);

  if (!billingStatus) return null;

  const { paymentStatus, paymentFailAttempts, isBillingManager, paymentFailedAt, hasActiveSubscription } = billingStatus;

  // State 1E: Recovery success
  if (showSuccess) {
    return (
      <AnimatePresence>
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: 0 }}
          role="alert"
          aria-live="polite"
          className="border-b border-success/15 bg-success/[0.04] px-8 py-2.5"
        >
          <div className="flex items-center gap-3">
            <Check className="h-4 w-4 text-success/70 flex-shrink-0" />
            <span className="text-xs text-success/80">
              Payment successful. Your {billingStatus.plan !== 'free' ? billingStatus.plan.charAt(0).toUpperCase() + billingStatus.plan.slice(1) : ''} plan is fully restored.
            </span>
          </div>
        </motion.div>
      </AnimatePresence>
    );
  }

  if (paymentStatus === 'active') return null;

  // Check localStorage dismiss (24h timer, keyed by orgId from API response)
  const dismissKey = DISMISS_KEY_PREFIX + billingStatus.orgId;
  const canDismiss = paymentStatus === 'past_due' && paymentFailAttempts <= 1;

  // Read localStorage in useEffect to avoid SSR hydration mismatch
  const [storageDismissed, setStorageDismissed] = useState(false);
  useEffect(() => {
    const dismissedAt = localStorage.getItem(dismissKey);
    if (dismissedAt && Date.now() - parseInt(dismissedAt, 10) < 86400000) {
      setStorageDismissed(true);
    }
  }, [dismissKey]);

  if ((localDismissed || storageDismissed) && canDismiss) return null;

  const handleUpdatePayment = async () => {
    try {
      if (hasActiveSubscription) {
        const { url } = await apiClient.createPortalSession();
        window.location.href = url;
      } else {
        // No subscription — need fresh checkout, not portal
        const priceId = process.env.NEXT_PUBLIC_STRIPE_PRO_MONTHLY_PRICE_ID;
        if (priceId) {
          const { url } = await apiClient.createCheckoutSession(priceId);
          window.location.href = url;
        } else {
          window.location.href = '/settings?tab=billing';
        }
      }
    } catch {
      window.location.href = '/settings?tab=billing';
    }
  };

  const handleDismiss = () => {
    localStorage.setItem(dismissKey, Date.now().toString());
    setLocalDismissed(true);
  };

  const daysSinceFailure = paymentFailedAt
    ? Math.floor((Date.now() - new Date(paymentFailedAt).getTime()) / 86400000)
    : 0;
  const isGracePeriod = paymentStatus === 'past_due' && daysSinceFailure >= 7;
  const isUnpaid = paymentStatus === 'unpaid';

  const actionContent = isBillingManager ? (
    <Button size="sm" variant={isGracePeriod || isUnpaid ? 'default' : 'secondary'} onClick={handleUpdatePayment}>
      {isUnpaid ? 'Reactivate' : 'Update payment method'}
    </Button>
  ) : (
    <span className="text-2xs text-content-tertiary">Contact your billing admin</span>
  );

  const supportLink = (isGracePeriod || isUnpaid) && (
    <a href={`mailto:${SUPPORT_EMAIL}`} className="text-2xs text-content-tertiary hover:text-content-secondary transition-colors">
      Need help?
    </a>
  );

  // State 1D: Downgraded
  if (isUnpaid) {
    return (
      <BannerShell aria-live="assertive" className="border-b border-edge bg-surface-secondary/50 px-8 py-2.5">
        <AlertTriangle className="h-4 w-4 text-content-tertiary flex-shrink-0" />
        <span className="text-xs text-content-secondary">
          Your plan was downgraded to Free due to a payment issue. Some features are now restricted.
        </span>
        <div className="ml-auto flex items-center gap-3">
          {supportLink}
          {actionContent}
        </div>
      </BannerShell>
    );
  }

  // State 1C: Grace period
  if (isGracePeriod) {
    return (
      <BannerShell aria-live="assertive" className="border-b border-warning/30 bg-warning/[0.08] px-8 py-2.5">
        <AlertTriangle className="h-4 w-4 text-warning flex-shrink-0" />
        <span className="text-xs text-warning">
          Your plan will be downgraded if payment isn&apos;t resolved.
        </span>
        <span className="text-2xs font-mono bg-warning/10 text-warning px-2 py-0.5 rounded-md">
          Failing {daysSinceFailure}d
        </span>
        <div className="ml-auto flex items-center gap-3">
          {supportLink}
          {actionContent}
        </div>
      </BannerShell>
    );
  }

  // State 1B: Retry period (not dismissible)
  if (paymentFailAttempts > 1) {
    return (
      <BannerShell aria-live="polite" className="border-b border-warning/20 bg-warning/[0.06] px-8 py-2.5">
        <CreditCard className="h-4 w-4 text-warning/80 flex-shrink-0" />
        <span className="text-xs text-warning/80">
          Payment failed. Update your payment method to avoid a plan downgrade.
        </span>
        <div className="ml-auto flex items-center gap-2">
          {actionContent}
        </div>
      </BannerShell>
    );
  }

  // State 1A: First failure (dismissible for 24h)
  return (
    <BannerShell aria-live="polite" className="border-b border-warning/15 bg-warning/[0.04] px-8 py-2.5">
      <CreditCard className="h-4 w-4 text-warning/70 flex-shrink-0" />
      <span className="text-xs text-warning/70">
        Your last payment didn&apos;t go through. We&apos;ll retry automatically.
      </span>
      <div className="ml-auto flex items-center gap-2">
        {isBillingManager && (
          <button
            onClick={handleUpdatePayment}
            className="text-2xs text-warning/70 hover:text-warning underline-offset-2 hover:underline transition-colors"
          >
            Update payment
          </button>
        )}
        <button onClick={handleDismiss} className="text-content-tertiary hover:text-content-secondary transition-colors" aria-label="Dismiss">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </BannerShell>
  );
}

function BannerShell({ children, className, ...props }: { children: React.ReactNode; className: string; 'aria-live': 'polite' | 'assertive' }) {
  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, height: 0 }}
        animate={{ opacity: 1, height: 'auto' }}
        exit={{ opacity: 0, height: 0 }}
        role="alert"
        className={className}
        {...props}
      >
        <div className="flex items-center gap-3">{children}</div>
      </motion.div>
    </AnimatePresence>
  );
}
```

#### 2. Add banner to layout with precedence logic
The dashboard layout (`apps/web/src/app/(dashboard)/layout.tsx`) is a **Server Component** — hooks cannot be used directly in it. Extract the slot to a client component.

**File**: `apps/web/src/components/billing/payment-banner-slot.tsx` (new file)

```typescript
'use client';

import { useBillingStatus } from '@/contexts/billing-status-context';
import { PaymentFailureBanner } from './payment-failure-banner';
import { ActiveFreezeBanner } from '@/components/schedules/active-freeze-banner';

export function PaymentBannerSlot() {
  const { billingStatus } = useBillingStatus();
  const showPaymentBanner = billingStatus && billingStatus.paymentStatus !== 'active';

  if (showPaymentBanner) {
    return <PaymentFailureBanner />;
  }
  return <ActiveFreezeBanner />;
}
```

**File**: `apps/web/src/app/(dashboard)/layout.tsx`
**Changes**: Replace `<ActiveFreezeBanner />` with the new client components

```typescript
import { PaymentBannerSlot } from '@/components/billing/payment-banner-slot';
import { DowngradeModal } from '@/components/billing/downgrade-modal';

// Replace <ActiveFreezeBanner /> with:
<PaymentBannerSlot />
<DowngradeModal />
```

#### 3. Grace Period Card (Billing Tab)
**File**: `apps/web/src/components/billing/grace-period-card.tsx` (new file)

Shown in billing tab when `past_due`. Displays status, grace end date, card info, update CTA.

```typescript
'use client';

import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useBillingStatus } from '@/contexts/billing-status-context';
import { apiClient } from '@/lib/api-client';
import { SUPPORT_EMAIL } from '@/lib/constants';

export function GracePeriodCard() {
  const { billingStatus } = useBillingStatus();
  if (!billingStatus || billingStatus.paymentStatus === 'active') return null;
  if (!billingStatus.isBillingManager) return null;

  const { paymentStatus, paymentFailAttempts, paymentFailedAt } = billingStatus;
  const isPastDue = paymentStatus === 'past_due';
  const isUnpaid = paymentStatus === 'unpaid';

  const daysSinceFailure = paymentFailedAt
    ? Math.floor((Date.now() - new Date(paymentFailedAt).getTime()) / 86400000)
    : 0;

  const handleUpdate = async () => {
    try {
      if (billingStatus.hasActiveSubscription) {
        const { url } = await apiClient.createPortalSession();
        window.location.href = url;
      } else {
        window.location.href = '/settings?tab=billing';
      }
    } catch {
      // Fallback handled
    }
  };

  return (
    <div className="rounded-xl border border-warning/20 bg-warning/[0.03] p-6">
      <div className="flex items-center gap-3 mb-4">
        <AlertTriangle className="h-5 w-5 text-warning" />
        <div>
          <p className="text-sm font-semibold text-content-primary">Payment Issue</p>
          <p className="text-xs text-content-tertiary">
            {isUnpaid
              ? 'Your plan was downgraded due to a payment issue.'
              : 'Resolves automatically when payment succeeds.'}
          </p>
        </div>
      </div>

      <div className="space-y-1.5 mb-4 text-xs">
        <div className="flex justify-between">
          <span className="text-content-tertiary">Status</span>
          <span className="text-content-secondary">Payment failed ({paymentFailAttempts} attempt{paymentFailAttempts !== 1 ? 's' : ''})</span>
        </div>
        {isPastDue && paymentFailedAt && (
          <div className="flex justify-between">
            <span className="text-content-tertiary">Failing since</span>
            <span className="text-warning font-medium">{new Date(paymentFailedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ({daysSinceFailure}d ago)</span>
          </div>
        )}
      </div>

      <div className="flex items-center gap-3">
        <Button size="sm" onClick={handleUpdate}>
          {isUnpaid ? 'Reactivate' : 'Update Payment Method'}
        </Button>
        <a href={`mailto:${SUPPORT_EMAIL}`} className="text-2xs text-content-tertiary hover:text-content-secondary transition-colors">
          Contact Support
        </a>
      </div>
    </div>
  );
}
```

#### 4. Downgrade Modal with strikethrough comparison + role awareness + focus trap
**File**: `apps/web/src/components/billing/downgrade-modal.tsx` (new file)

```typescript
'use client';

import { useEffect, useState, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Button } from '@/components/ui/button';
import { useBillingStatus } from '@/contexts/billing-status-context';
import { apiClient } from '@/lib/api-client';
import { PLAN_LIMITS } from '@tinyops/shared';

export function DowngradeModal() {
  const { billingStatus } = useBillingStatus();
  const [open, setOpen] = useState(false);
  const modalRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (billingStatus?.paymentStatus === 'unpaid' && !billingStatus?.downgradeNotifiedAt) {
      setOpen(true);
    }
  }, [billingStatus?.paymentStatus, billingStatus?.downgradeNotifiedAt]);

  // Focus trap: focus modal on open, return focus on close
  const previousFocusRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (open) {
      previousFocusRef.current = document.activeElement as HTMLElement;
      modalRef.current?.focus();
    } else if (previousFocusRef.current) {
      previousFocusRef.current.focus();
    }
  }, [open]);

  const handleDismiss = useCallback(async () => {
    setOpen(false);
    try { await apiClient.markDowngradeNotified(); } catch {}
  }, []);

  // Escape key closes
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleDismiss();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open, handleDismiss]);

  const handleReactivate = async () => {
    setOpen(false);
    try {
      await apiClient.markDowngradeNotified();
      const priceId = process.env.NEXT_PUBLIC_STRIPE_PRO_MONTHLY_PRICE_ID;
      if (priceId) {
        const { url } = await apiClient.createCheckoutSession(priceId);
        window.location.href = url;
      } else {
        window.location.href = '/settings?tab=billing';
      }
    } catch {
      window.location.href = '/settings?tab=billing';
    }
  };

  if (!open || !billingStatus) return null;

  const isBillingManager = billingStatus.isBillingManager;
  const free = PLAN_LIMITS.free;

  // Strikethrough comparison data (previous plan values from usage)
  const changes = [
    { label: 'Rules active', was: billingStatus.usage.rules.limit, now: free.maxRules },
    { label: 'Daily executions', was: billingStatus.usage.executionsPerDay.limit, now: free.maxExecutionsPerDay },
    { label: 'Protected repos', was: PLAN_LIMITS.pro.maxProtectedRepos, now: free.maxProtectedRepos },
  ];

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
        onClick={handleDismiss}
      >
        <motion.div
          ref={modalRef}
          tabIndex={-1}
          initial={{ scale: 0.95, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.95, opacity: 0 }}
          transition={{ type: 'spring', bounce: 0.15, duration: 0.3 }}
          className="max-w-md rounded-xl border border-edge bg-surface-secondary p-8 outline-none"
          onClick={(e) => e.stopPropagation()}
        >
          <h2 className="text-lg font-semibold text-content-primary mb-2">Your plan changed</h2>
          <p className="text-sm text-content-tertiary mb-6">
            Due to a payment issue, your account is now on the Free plan. Your data is preserved.
          </p>

          <div className="space-y-2 mb-6">
            {changes.map((c) => (
              <div key={c.label} className="flex justify-between text-xs">
                <span className="text-content-tertiary">{c.label}</span>
                <div className="flex items-center gap-2">
                  {c.was !== c.now && (
                    <span className="text-content-tertiary line-through">{c.was === -1 ? 'Unlimited' : c.was}</span>
                  )}
                  <span className="text-content-secondary font-medium">{c.now === -1 ? 'Unlimited' : c.now}</span>
                </div>
              </div>
            ))}
          </div>

          <p className="text-2xs text-content-tertiary mb-6">
            Paused rules and repos will reactivate automatically when you upgrade.
          </p>

          <div className="flex items-center gap-3">
            {isBillingManager ? (
              <>
                <Button onClick={handleReactivate} className="flex-1">Reactivate</Button>
                <Button variant="ghost" onClick={handleDismiss} className="flex-1">Continue on Free</Button>
              </>
            ) : (
              <>
                <Button onClick={handleDismiss} className="flex-1">Understood</Button>
              </>
            )}
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
```

#### 5. Rewrite BillingTab with live data
**File**: `apps/web/src/app/(dashboard)/settings/page.tsx`
**Changes**: Replace BillingTab (lines 684-728). Uses shared `useBillingStatus()` from context. Uses `Skeleton` component for loading. Uses `GracePeriodCard`. Handles `used > limit` in UsageMeter (exceeded state).

```typescript
function BillingTab() {
  const [portalLoading, setPortalLoading] = useState(false);
  const { billingStatus, loading } = useBillingStatus();

  const handleManageBilling = async () => {
    setPortalLoading(true);
    try {
      const { url } = await apiClient.createPortalSession();
      window.location.href = url;
    } catch {
      toast.error('Failed to open billing portal');
    } finally {
      setPortalLoading(false);
    }
  };

  if (loading || !billingStatus) {
    return (
      <div className="space-y-8">
        <Skeleton className="h-24 rounded-xl" />
        <Skeleton className="h-32 rounded-xl" />
      </div>
    );
  }

  const { plan, paymentStatus, usage, isBillingManager, hasStripeCustomer } = billingStatus;
  const planLabel = plan.charAt(0).toUpperCase() + plan.slice(1);
  const isPastDue = paymentStatus === 'past_due';
  const isUnpaid = paymentStatus === 'unpaid';
  const proPriceId = process.env.NEXT_PUBLIC_STRIPE_PRO_MONTHLY_PRICE_ID;

  return (
    <div className="space-y-8">
      {/* Grace period / payment issue card */}
      {(isPastDue || isUnpaid) && <GracePeriodCard />}

      {/* Current plan */}
      <div className={cn(
        'rounded-xl border p-6',
        isPastDue ? 'border-warning/20 bg-warning/[0.02]' : 'border-accent/20 bg-accent/[0.02]',
      )}>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className={cn('flex h-10 w-10 items-center justify-center rounded-xl', isPastDue ? 'bg-warning/10' : 'bg-accent/10')}>
              <Zap className={cn('h-5 w-5', isPastDue ? 'text-warning' : 'text-accent')} />
            </div>
            <div>
              <p className="text-sm font-semibold text-content-primary">{planLabel} Plan</p>
              <p className="text-xs text-content-tertiary">
                {isPastDue && 'Payment issue — '}
                {plan === 'free' ? 'Perfect for getting started' : `$${plan === 'pro' ? '19' : plan === 'team' ? '49' : '99'}/mo`}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {hasStripeCustomer && isBillingManager && (
              <Button variant="ghost" size="sm" onClick={handleManageBilling} disabled={portalLoading}>
                Manage Billing
              </Button>
            )}
            {plan === 'free' && proPriceId && (
              <Button size="sm" onClick={async () => {
                try {
                  const { url } = await apiClient.createCheckoutSession(proPriceId);
                  window.location.href = url;
                } catch { toast.error('Failed to start checkout'); }
              }}>
                Upgrade to Pro
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Live usage */}
      <div className="space-y-4">
        <h3 className="text-sm font-medium text-content-primary">Current Usage</h3>
        <UsageMeter label="Rules" used={usage.rules.used} limit={usage.rules.limit} />
        <UsageMeter label="Executions today" used={usage.executionsPerDay.used} limit={usage.executionsPerDay.limit} />
        <UsageMeter label="Integrations" used={usage.integrations.used} limit={usage.integrations.limit} />
      </div>

      {/* Plan grid */}
      <div className="grid grid-cols-4 gap-3">
        {[
          { name: 'Free', price: '$0', features: '5 rules, 100/day' },
          { name: 'Pro', price: '$19/mo', features: '50 rules, 5K/day' },
          { name: 'Team', price: '$49/mo', features: 'Unlimited rules' },
          { name: 'Business', price: '$99/mo', features: 'Everything + SSO' },
        ].map((p) => (
          <div key={p.name} className={cn(
            'rounded-xl border p-4 text-center transition-colors',
            p.name.toLowerCase() === plan ? 'border-accent/30 bg-accent/[0.02]' : 'border-edge hover:border-edge-secondary',
          )}>
            <p className="text-sm font-semibold text-content-primary">{p.name}</p>
            <p className="text-lg font-bold text-content-primary mt-1">{p.price}</p>
            <p className="text-2xs text-content-tertiary mt-1">{p.features}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
```

Add import at top of settings page:
```typescript
import { useBillingStatus } from '@/contexts/billing-status-context';
import { GracePeriodCard } from '@/components/billing/grace-period-card';
import { Skeleton } from '@/components/ui/skeleton';
```

Note: `AlertTriangle`, `Zap`, `cn`, and `toast` are already imported in the settings page — do NOT duplicate. Verify before implementation.

#### 6. Paused Rules/Repos UI
**Changes**: In the rules list and PR Health repos display, add visual treatment for `disabledByDowngrade` items.

For rules list — add after active rules section:
```typescript
{/* Paused by downgrade */}
{pausedRules.length > 0 && (
  <div className="mt-6 border-t border-edge pt-4">
    <p className="text-2xs text-content-tertiary uppercase tracking-wider font-medium mb-3">
      Paused (upgrade to resume)
    </p>
    {pausedRules.map((rule) => (
      <div key={rule.id} className="opacity-50">
        {/* Same rule row component, with a "Paused" badge */}
        <span className="text-2xs text-content-tertiary ml-2">Paused</span>
      </div>
    ))}
  </div>
)}
```

For PR Health repos — same pattern: "Monitoring paused" badge, `opacity-50`, no lock icons.

#### 7. UsageMeter exceeded state
**File**: In the `UsageMeter` component, handle `used > limit`:

```typescript
// When used > limit, show bar at 100% with warning color
const exceeded = limit > 0 && used > limit;
const percentage = limit <= 0 ? 0 : Math.min(100, (used / limit) * 100);
// Bar color: exceeded ? 'bg-warning' : 'bg-accent'
// Text: exceeded ? `${used}/${limit} (over limit)` : `${used}/${limit}`
```

#### 8. Constants file
**File**: `apps/web/src/lib/constants.ts` (new or add to existing)

```typescript
export const SUPPORT_EMAIL = 'support@tinyops.dev';
```

### Tests

#### Unit Tests
- Banner: renders nothing when `active`
- Banner: State 1A dismissible, reappears after 24h
- Banner: State 1B not dismissible
- Banner: State 1C has countdown badge
- Banner: State 1D shows "Reactivate" for managers, "Understood" for members
- Banner: "Reactivate" uses checkout (not portal) when no subscription
- Banner: non-manager sees "Contact your billing admin"
- Banner: recovery shows green success for 5s
- Modal: opens on `unpaid` + no `downgradeNotifiedAt`
- Modal: non-managers see "Understood" (not "Reactivate")
- Modal: Escape key closes
- Modal: does not reopen after dismiss
- Modal: shows strikethrough comparison
- BillingTab: shows live usage
- BillingTab: shows `Skeleton` loading (not `animate-pulse`)
- BillingTab: "Upgrade" button hidden when `NEXT_PUBLIC_STRIPE_PRO_MONTHLY_PRICE_ID` not set
- GracePeriodCard: renders for billing managers during `past_due`
- GracePeriodCard: hidden when `active`
- Paused rules render with `opacity-50` and badge
- UsageMeter: handles `used > limit` with warning state

### Success Criteria

#### Automated Verification
- [ ] TypeScript compilation passes
- [ ] Component tests pass
- [ ] Lint passes

#### Manual Verification
- [ ] Banner appears correctly for each state
- [ ] Banner dismiss persists across page navigation (localStorage)
- [ ] Payment banner hides freeze banner when both conditions active
- [ ] Non-owner sees "Contact billing admin" (no buttons)
- [ ] Downgrade modal shows strikethrough comparison with correct limits
- [ ] Non-owner downgrade modal shows "Understood" instead of "Reactivate"
- [ ] "Reactivate" routes to checkout (not portal) when downgraded
- [ ] Billing tab shows live usage via Skeleton loading
- [ ] Grace period card shows failure details
- [ ] Paused rules visible with correct visual treatment
- [ ] Only ONE billing status poll in Network tab

---

## Phase 7: Recovery Flow Components (#115)

### Overview
Build the remaining UX spec components: `payment-recovery-form.tsx` and `recovery-confirmation.tsx`. These complete Flow 5 from the UX review.

### Implementation

#### 1. Payment Recovery Form
**File**: `apps/web/src/components/billing/payment-recovery-form.tsx` (new file)

For downgraded users (`paymentStatus === 'unpaid'`), the billing tab replaces the standard plan card with a focused recovery form. Since we use Stripe Checkout (not embedded Elements), this is a clear CTA with context about what the user gets back.

```typescript
'use client';

import { useState } from 'react';
import { Loader2, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useBillingStatus } from '@/contexts/billing-status-context';
import { apiClient } from '@/lib/api-client';
import { PLAN_LIMITS } from '@tinyops/shared';

export function PaymentRecoveryForm() {
  const { billingStatus } = useBillingStatus();
  const [loading, setLoading] = useState(false);

  if (!billingStatus || billingStatus.paymentStatus !== 'unpaid') return null;
  if (!billingStatus.isBillingManager) return null;

  const free = PLAN_LIMITS.free;
  const pro = PLAN_LIMITS.pro;
  const features = [
    { label: `${pro.maxProtectedRepos} repos`, detail: `currently limited to ${free.maxProtectedRepos}` },
    { label: `${pro.maxRules} rules`, detail: `currently limited to ${free.maxRules}` },
    { label: `${pro.maxExecutionsPerDay.toLocaleString()} executions/day`, detail: `currently ${free.maxExecutionsPerDay}` },
    { label: 'Real-time alerts', detail: 'currently disabled' },
  ];

  const priceId = process.env.NEXT_PUBLIC_STRIPE_PRO_MONTHLY_PRICE_ID;

  const handleReactivate = async () => {
    setLoading(true);
    try {
      if (priceId) {
        const { url } = await apiClient.createCheckoutSession(priceId);
        window.location.href = url;
      } else {
        window.location.href = '/settings?tab=billing';
      }
    } catch {
      setLoading(false);
      window.location.href = '/settings?tab=billing';
    }
  };

  if (!priceId) return null;

  return (
    <div className="rounded-xl border border-edge bg-surface-secondary/50 p-6">
      <h3 className="text-sm font-semibold text-content-primary mb-1">Reactivate Pro</h3>
      <p className="text-xs text-content-tertiary mb-4">
        Update your payment method to restore your plan.
      </p>

      <div className="space-y-2 mb-4">
        <p className="text-2xs text-content-tertiary uppercase tracking-wider font-medium">What you&apos;ll get back</p>
        {features.map((f) => (
          <div key={f.label} className="flex items-center gap-2 text-xs">
            <Check className="h-3.5 w-3.5 text-success flex-shrink-0" />
            <span className="text-content-secondary">{f.label}</span>
            <span className="text-content-tertiary">({f.detail})</span>
          </div>
        ))}
      </div>

      <Button className="w-full" onClick={handleReactivate} disabled={loading}>
        {loading ? (
          <><Loader2 className="h-4 w-4 animate-spin mr-2" />Processing...</>
        ) : (
          'Reactivate Pro — $19/mo'
        )}
      </Button>

      <p className="text-2xs text-content-tertiary mt-3 text-center">
        Your billing cycle resets today. Powered by Stripe.
      </p>
    </div>
  );
}
```

#### 2. Recovery Confirmation
**File**: `apps/web/src/components/billing/recovery-confirmation.tsx` (new file)

After successful checkout redirect (detected via `?status=success` query param), show a brief confirmation before the billing tab returns to normal.

```typescript
'use client';

import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useSearchParams, useRouter } from 'next/navigation';
import { useBillingStatus } from '@/contexts/billing-status-context';

export function RecoveryConfirmation() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { billingStatus, refresh } = useBillingStatus();
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (searchParams.get('status') === 'success') {
      setShow(true);
      refresh();
    }
  }, [searchParams]);

  if (!show) return null;

  return (
    <div className="rounded-xl border border-success/20 bg-success/[0.02] p-8 text-center">
      <motion.div
        initial={{ scale: 0 }}
        animate={{ scale: 1 }}
        transition={{ type: 'spring', stiffness: 300, damping: 22 }}
      >
        <Check className="h-12 w-12 text-success mx-auto mb-4" />
      </motion.div>

      <h3 className="text-lg font-semibold text-content-primary mb-1">Payment successful</h3>
      <p className="text-sm text-content-tertiary mb-4">
        Your plan is active. All repos and rules are being restored.
      </p>

      {billingStatus && (
        <div className="space-y-1 mb-6 text-xs">
          <div className="flex justify-between">
            <span className="text-content-tertiary">Plan</span>
            <span className="text-success font-medium">{billingStatus.plan.charAt(0).toUpperCase() + billingStatus.plan.slice(1)}</span>
          </div>
        </div>
      )}

      <Button onClick={() => { setShow(false); router.replace('/settings?tab=billing'); }}>
        Continue
      </Button>
    </div>
  );
}
```

#### 3. Integrate into BillingTab
Show `RecoveryConfirmation` when `?status=success`, and `PaymentRecoveryForm` when `unpaid`.

### Tests

#### Unit Tests
- RecoveryForm: renders when `unpaid` + billing manager
- RecoveryForm: hidden when not billing manager
- RecoveryForm: loading state shows spinner
- RecoveryConfirmation: shows on `?status=success`
- RecoveryConfirmation: spring animation on check icon
- RecoveryConfirmation: "Continue" clears query param

### Success Criteria

#### Automated Verification
- [ ] TypeScript compilation passes
- [ ] Component tests pass

#### Manual Verification
- [ ] Downgraded billing manager sees recovery form with "What you'll get back"
- [ ] Clicking "Reactivate Pro" redirects to Stripe Checkout
- [ ] After checkout success, recovery confirmation shows with spring-animated check
- [ ] "Continue" returns to normal billing tab

---

## Phase 8: Retroactive Audit (#115)

### Overview
One-time script to reconcile Stripe subscription states with the DB. Run before deploying to production.

### Implementation

#### 1. Reconcile script
**File**: `apps/api/src/scripts/reconcile-payment-status.ts` (new file)

```typescript
import { getDb, organizations } from '@tinyops/db';
import { eq, isNotNull } from 'drizzle-orm';
import Stripe from 'stripe';

async function reconcile() {
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
  const db = getDb();

  const orgsWithStripe = await db
    .select({
      id: organizations.id,
      name: organizations.name,
      plan: organizations.plan,
      stripeSubscriptionId: organizations.stripeSubscriptionId,
      paymentStatus: organizations.paymentStatus,
    })
    .from(organizations)
    .where(isNotNull(organizations.stripeSubscriptionId));

  console.log(`Found ${orgsWithStripe.length} orgs with Stripe subscriptions`);

  const mismatches: Array<{
    orgId: string; orgName: string; dbStatus: string; stripeStatus: string; action: string;
  }> = [];

  for (const org of orgsWithStripe) {
    // Rate limit: 100ms between Stripe API calls
    await new Promise((r) => setTimeout(r, 100));

    try {
      const sub = await stripe.subscriptions.retrieve(org.stripeSubscriptionId!);
      const stripeStatus = sub.status;
      const dbStatus = org.paymentStatus ?? 'active';

      if (stripeStatus === 'past_due' && dbStatus === 'active') {
        mismatches.push({ orgId: org.id, orgName: org.name, dbStatus, stripeStatus, action: 'SET past_due' });
      } else if ((stripeStatus === 'unpaid' || stripeStatus === 'canceled') && dbStatus === 'active') {
        mismatches.push({ orgId: org.id, orgName: org.name, dbStatus, stripeStatus, action: 'SET unpaid (needs manual review)' });
      }
    } catch (err) {
      console.warn(`Failed to fetch subscription for org ${org.id}: ${(err as Error).message}`);
    }
  }

  console.log('\n--- Mismatches ---');
  if (mismatches.length === 0) {
    console.log('No mismatches found.');
  } else {
    console.table(mismatches);
    console.log('\nTo apply safe fixes, pass --apply flag');
  }

  if (process.argv.includes('--apply')) {
    for (const m of mismatches) {
      if (m.action === 'SET past_due') {
        await db.update(organizations).set({
          paymentStatus: 'past_due',
          paymentFailedAt: new Date(),
          paymentFailAttempts: 1,
          updatedAt: new Date(),
        }).where(eq(organizations.id, m.orgId));
        console.log(`Updated ${m.orgName} → past_due`);
      } else {
        console.log(`SKIPPED ${m.orgName} — needs manual review (stripe: ${m.stripeStatus})`);
      }
    }
  }
}

reconcile().then(() => process.exit(0)).catch((err) => { console.error(err); process.exit(1); });
```

### Tests

#### Unit Tests
- Identifies `past_due` mismatch correctly
- Skips orgs already in correct state
- Dry run doesn't modify DB
- `--apply` only fixes safe cases
- Rate limiting between Stripe calls

### Success Criteria

#### Automated Verification
- [ ] Script compiles and runs
- [ ] TypeScript compilation passes

#### Manual Verification
- [ ] Dry run against dev Stripe produces sensible output

---

## Testing Strategy

| Phase | Unit Tests | Integration Tests |
|-------|-----------|------------------|
| 1. Batch Upsert + Loading | 6 | — |
| 2. Schema | 2 | — |
| 3. Webhooks | 13 | 3 lifecycle tests |
| 4. API + Context | 3 | — |
| 5. Emails + Worker | 6 | — |
| 6. Frontend (Banner, Tab, Modal, Paused UI) | 20 | — |
| 7. Recovery Components | 6 | — |
| 8. Audit Script | 5 | — |

## Performance Considerations

- **Phase 1**: Chunk size of 20 (not 50) keeps within typical connection pool limits. Parallelism within transaction reduces wall-clock time ~3-5x.
- **Phase 4**: Single shared `BillingStatusProvider` context — one poll per dashboard session, not per component.
- **Phase 4**: Adaptive polling: 60s when failing, 5min when active. Tab focus triggers immediate refresh.
- **Phase 5**: BullMQ delayed jobs are lightweight — stored in Redis until execution time.

## Migration Notes

- **Phase 2**: All new columns have defaults — zero-downtime. `integer` import must be added to organizations schema file.
- **Phase 2 → Phase 3 dependency**: Migration MUST apply before Phase 3 code deploys.
- **Phase 5**: Worker registration follows existing pattern (`pr-health-digest.worker.ts`).
- **Phase 8**: Run BEFORE production deploy. Rate-limited at 100ms between Stripe API calls.

## References

- Issue #118: https://github.com/Okekejr/tinyops/issues/118
- Issue #115: https://github.com/Okekejr/tinyops/issues/115
- Business review: `.context/review-118-115-business.md`
- UX review: `.context/review-118-115-ux.md`
- Consumer review: `.context/review-118-115-consumer.md`
- Billing service: `apps/api/src/modules/billing/billing.service.ts`
- Webhook service: `apps/api/src/modules/billing/stripe-webhook.service.ts`
- Billing controller: `apps/api/src/modules/billing/billing.controller.ts` (uses `@Req() req: AuthenticatedRequest`)
- PR Health upsert: `apps/api/src/modules/pr-health/pr-health.service.ts:512-551`
- Organizations schema: `packages/db/src/schema/organizations.ts`
- Rules schema: `packages/db/src/schema/rules.ts` (mode: live/shadow/disabled)
- Dashboard layout: `apps/web/src/app/(dashboard)/layout.tsx`
- ActiveFreezeBanner: `apps/web/src/components/schedules/active-freeze-banner.tsx` (uses `aria-live="assertive"`)
- Skeleton component: `apps/web/src/components/ui/skeleton.tsx` (uses `animate-shimmer`)
- UpgradeModal: `apps/web/src/components/pr-health/upgrade-modal.tsx` (spring: `bounce: 0.15, duration: 0.3`, `scale: 0.95`)
- Email provider: `apps/api/src/modules/integrations/providers/email.provider.ts` (returns `ActionResult`, does not throw)
- Digest worker: `apps/api/src/workers/pr-health-digest.worker.ts` (BullMQ pattern)
- PLAN_LIMITS: `packages/shared/src/constants/limits.ts`
