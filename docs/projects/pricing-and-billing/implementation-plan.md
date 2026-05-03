## AI Context Summary

- **Purpose**: Complete billing system — pricing page redesign, full upgrade/downgrade flows, tier gating enforcement, upgrade prompts, grace period UX, and consumer experience improvements
- **Use When**: Implementing any part of issues #34 (Pricing Strategy) or #5 (Stripe Billing Setup)
- **Key Components**: Pricing page, billing tab, PRICE_MAP, PlanLimitError, PaymentFailureBanner, GracePeriodCard, executor worker, scheduler, rules/integrations/team/policies services
- **Critical Dependencies**: Stripe products/prices must exist before any checkout flow works, PRICE_MAP fix must land before any billing code ships
- **Common Patterns**: PLAN_LIMITS shared constant, AppException with PLAN_LIMIT_EXCEEDED code, BillingStatusContext for frontend billing state, ScrollFadeIn/GSAP for marketing animations
- **Related Files**: `.context/issue-34-5-business-review.md`, `.context/issue-34-5-ux-review.md`, `.context/issue-34-5-consumer-review.md`

# Pricing & Billing Implementation Plan (#34 + #5)

## Skills To Be Used

- **manage-tests**: Phases 1, 2, 3, 5 (backend enforcement logic, webhook handling, API endpoints)

## Overview

Ship a complete billing system from pricing page through checkout to tier enforcement. The backend billing infrastructure is already fully built (BillingService, StripeWebhookService, webhook handlers, downgrade logic). This plan focuses on: fixing critical backend bugs, building the pricing page, wiring all upgrade paths, enforcing limits everywhere, and polishing the consumer experience.

## Current State Analysis

### What Exists (Working)
- `BillingService` with checkout, portal, usage, billing status — `apps/api/src/modules/billing/billing.service.ts`
- `StripeWebhookService` handling all 5 event types — `apps/api/src/modules/billing/stripe-webhook.service.ts`
- Payment failure handling with BullMQ retry scheduling (days 3, 7, 12) — `billing.service.ts:282-333`
- Downgrade logic disabling excess rules with `disabledByDowngrade` flag — `billing.service.ts:241-280`
- `PaymentFailureBanner` with multi-severity states — `apps/web/src/components/billing/payment-failure-banner.tsx`
- `DowngradeModal` with before/after comparison — `apps/web/src/components/billing/downgrade-modal.tsx`
- `PaymentRecoveryForm` with reactivation CTA — `apps/web/src/components/billing/payment-recovery-form.tsx`
- `RecoveryConfirmation` for post-checkout success — `apps/web/src/components/billing/recovery-confirmation.tsx`
- `BillingTab` with usage meters and plan cards — `apps/web/src/components/settings/billing-tab.tsx`
- `PlanLimitError` component with progress bar — `apps/web/src/components/ui/plan-limit-error.tsx`
- `PLAN_LIMITS` and `PLAN_PRICING` shared constants — `packages/shared/src/constants/limits.ts`
- Pricing page with toggle + comparison matrix — `apps/web/src/app/(marketing)/pricing/page.tsx`
- Rule limit enforcement — `apps/api/src/modules/rules/rules.service.ts:422-430`
- Integration limit enforcement — `apps/api/src/modules/integrations/integrations.service.ts:308-324`
- Team member limit enforcement — `apps/api/src/modules/team/team.service.ts:69-73`
- Policy limit enforcement — `apps/api/src/modules/policies/policies.service.ts:610-636`
- Poll interval validation — `apps/api/src/modules/rules/rule-validator.service.ts:44-59`

### What's Broken or Missing

| Issue | Location | Severity |
|-------|----------|----------|
| PRICE_MAP uses fake placeholder fallbacks (`'price_pro_monthly'`) | `billing.service.ts:28-35` | **Critical** |
| Webhook dedup is in-memory Set, lost on deploys | `stripe-webhook.service.ts:6` | Medium |
| No daily execution limit enforcement | `executor.service.ts:49` — creates execution without checking | **Critical** |
| No protected repo limit enforcement | `pr-health.service.ts:783` — activatePack has no check | High |
| Pack activation bypasses rule limit | `rules.service.ts:348` — activatePack skips enforceRuleLimit | High |
| Only "Upgrade to Pro" button exists — no Team/Business paths | `billing-tab.tsx:127`, `downgrade-modal.tsx:49`, `payment-recovery-form.tsx:26` | **Critical** |
| Pricing page says "Start Free Trial" but no trial logic | `pricing/page.tsx:142` | High |
| No logged-in state on pricing page | `pricing/page.tsx` — static, no auth check | High |
| No progressive limit warnings (80% nudges) | Missing entirely | High |
| No post-purchase "Welcome to [Plan]" success screen | `recovery-confirmation.tsx` shows generic message | Medium |
| No explanation of "executions" anywhere | Missing entirely | Medium |
| Stripe env vars missing from `.env.example` | `apps/api/.env.example` | High |
| No `apps/web/.env.example` exists | Missing entirely | High |
| No FAQ section on pricing page | `pricing/page.tsx` — no FAQ | Medium |
| No Enterprise CTA section | `pricing/page.tsx` — Business is inline card | Medium |
| Rules NOT auto-re-enabled on re-upgrade | `billing.service.ts:369-388` — re-enables automatically but `recovery-confirmation.tsx` doesn't communicate it | Medium |
| Pricing page not responsive for mobile | `pricing/page.tsx:112` — hard-coded `grid-cols-4` | High |

### Key Discoveries
- `PaymentFailureBanner` already handles 4 severity states (first fail, multiple fails, grace period 7d+, unpaid) — `payment-failure-banner.tsx:119-186`. Mostly done, needs minor refinement.
- The billing status context already polls at 60s during payment issues — `billing-status-context.tsx`. No changes needed.
- The dashboard layout already renders `PaymentBannerSlot` and `DowngradeModal` at the app level — `apps/web/src/app/(dashboard)/layout.tsx:33-34`. Banner placement is correct.
- The `reEnableDowngradeDisabledRules` method IS called on checkout completed and payment succeeded — `billing.service.ts:206, 353`. Rules DO auto-re-enable. The consumer review concern about manual re-enabling is already addressed in the backend. The gap is that `RecoveryConfirmation` doesn't communicate what was restored.
- FAQ is built inline on the marketing homepage — `apps/web/src/app/(marketing)/page.tsx:283-342`. We can extract and reuse that pattern.

## What We're NOT Doing

- Enterprise tier implementation (SSO, SCIM, on-prem) — plan for it in architecture, don't build
- Phase 2/3 pricing evolution (AI suggestions, simulation mode, enforcement rules) — future features
- Free trial implementation — the pricing page CTA will say "Get Started" not "Start Free Trial"
- Stripe product creation in the dashboard — that's a manual ops task, not code
- Custom invoicing or tax calculation — Stripe handles this
- Payment failure email template redesign — existing templates work, tracked in #179

---

## Phase 1: Critical Backend Fixes

### Overview
Fix the PRICE_MAP landmine, add missing Stripe env vars to `.env.example`, create `apps/web/.env.example`, and fix the webhook dedup vulnerability. These are deploy-blocking bugs.

### Implementation

#### 1.1 Fix PRICE_MAP Fallback Landmine
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Lines**: 28-35

Replace fake placeholder fallback strings with explicit validation. The current code uses `process.env.STRIPE_PRO_MONTHLY_PRICE_ID ?? 'price_pro_monthly'` as object keys — if env vars are unset, fake IDs become real map keys and real Stripe price IDs won't match.

```typescript
// BEFORE (lines 28-35):
const PRICE_MAP: Record<string, { plan: PlanType }> = {
  [process.env.STRIPE_PRO_MONTHLY_PRICE_ID ?? 'price_pro_monthly']: { plan: 'pro' },
  // ...
};

// AFTER:
function buildPriceMap(): Record<string, { plan: PlanType }> {
  const entries: Array<[string | undefined, PlanType]> = [
    [process.env.STRIPE_PRO_MONTHLY_PRICE_ID, 'pro'],
    [process.env.STRIPE_PRO_ANNUAL_PRICE_ID, 'pro'],
    [process.env.STRIPE_TEAM_MONTHLY_PRICE_ID, 'team'],
    [process.env.STRIPE_TEAM_ANNUAL_PRICE_ID, 'team'],
    [process.env.STRIPE_BUSINESS_MONTHLY_PRICE_ID, 'business'],
    [process.env.STRIPE_BUSINESS_ANNUAL_PRICE_ID, 'business'],
  ];

  const map: Record<string, { plan: PlanType }> = {};
  for (const [priceId, plan] of entries) {
    if (priceId) map[priceId] = { plan };
  }
  return map;
}

const PRICE_MAP = buildPriceMap();
```

Add a startup warning in `BillingService` using NestJS `OnModuleInit` interface (BillingService has access to both `PRICE_MAP` and `log`, unlike BillingModule):

```typescript
// In BillingService class:
import { OnModuleInit } from '@nestjs/common';

@Injectable()
export class BillingService implements OnModuleInit {
  onModuleInit() {
    const configured = Object.keys(PRICE_MAP).length;
    if (configured === 0) {
      log.warn('No Stripe price IDs configured — billing checkout will not work');
    } else if (configured < 6) {
      log.warn({ configured }, 'Only %d of 6 Stripe price IDs configured', configured);
    }
  }
  // ... rest of class
}
```

Also add a `isStripeConfigured()` helper exported from billing.service.ts for the frontend billing status endpoint:

```typescript
export function isStripeConfigured(): boolean {
  return !!process.env.STRIPE_SECRET_KEY && Object.keys(PRICE_MAP).length > 0;
}
```

#### 1.1b Fix Webhook Handler Silent Pro Default
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Lines**: 191-192 (`handleCheckoutCompleted`) and 217 (`handleSubscriptionUpdated`)

The current code defaults to `'pro'` when a price ID isn't found in PRICE_MAP: `const newPlan = planInfo?.plan ?? 'pro'`. With an empty PRICE_MAP this silently misattributes every plan to Pro. Replace the fallback with an explicit warning:

```typescript
// In handleCheckoutCompleted (line 191-192):
const planInfo = priceId ? PRICE_MAP[priceId] : null;
if (!planInfo) {
  log.warn({ priceId, orgId, sessionId: session.id }, 'Stripe price ID not found in PRICE_MAP — cannot determine plan');
  return; // Do NOT silently default to pro
}
const newPlan = planInfo.plan;

// Same pattern in handleSubscriptionUpdated (line 217-218):
const planInfo = priceId ? PRICE_MAP[priceId] : null;
if (!planInfo) {
  log.warn({ priceId, customerId }, 'Stripe price ID not found in PRICE_MAP — skipping plan update');
  return;
}
```

This prevents the scenario where a Team/Business customer gets silently recorded as Pro.

#### 1.2 Add Stripe Vars to `.env.example`
**File**: `apps/api/.env.example`

Append after the Storage section:

```env
# Stripe Billing
# Required for paid plan upgrades. Without these, the app runs on free tier only.
# Create products in Stripe Dashboard, then copy the 6 Price IDs here.
STRIPE_SECRET_KEY=sk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...
STRIPE_PRO_MONTHLY_PRICE_ID=price_...
STRIPE_PRO_ANNUAL_PRICE_ID=price_...
STRIPE_TEAM_MONTHLY_PRICE_ID=price_...
STRIPE_TEAM_ANNUAL_PRICE_ID=price_...
STRIPE_BUSINESS_MONTHLY_PRICE_ID=price_...
STRIPE_BUSINESS_ANNUAL_PRICE_ID=price_...
```

#### 1.3 Create `apps/web/.env.example`
**File**: `apps/web/.env.example` (new file)

```env
# TinyOps Web - Environment Variables
NEXT_PUBLIC_API_URL=http://localhost:3001

# Stripe Price IDs (must match the API env vars)
# Used by the frontend to pass the correct price ID when initiating checkout.
NEXT_PUBLIC_STRIPE_PRO_MONTHLY_PRICE_ID=price_...
NEXT_PUBLIC_STRIPE_PRO_ANNUAL_PRICE_ID=price_...
NEXT_PUBLIC_STRIPE_TEAM_MONTHLY_PRICE_ID=price_...
NEXT_PUBLIC_STRIPE_TEAM_ANNUAL_PRICE_ID=price_...
NEXT_PUBLIC_STRIPE_BUSINESS_MONTHLY_PRICE_ID=price_...
NEXT_PUBLIC_STRIPE_BUSINESS_ANNUAL_PRICE_ID=price_...
```

#### 1.4 Add `isStripeConfigured` to Billing Status API
**File**: `apps/api/src/modules/billing/billing.service.ts` — `getBillingStatus()` method

Add `stripeConfigured: isStripeConfigured()` to the return object so the frontend can conditionally render upgrade buttons only when Stripe is set up.

#### 1.5 Update Billing Status Type
**File**: `packages/shared/src/types/user.ts`

Add `stripeConfigured: boolean` to the BillingStatus type/interface so the frontend knows whether to show upgrade buttons.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- `billing.service.spec.ts`: PRICE_MAP builder returns empty map when no env vars set
- `billing.service.spec.ts`: PRICE_MAP builder correctly maps all 6 price IDs when set
- `billing.service.spec.ts`: PRICE_MAP builder handles partial configuration (only Pro set)
- `billing.service.spec.ts`: `isStripeConfigured()` returns false when STRIPE_SECRET_KEY missing
- `billing.service.spec.ts`: `isStripeConfigured()` returns false when no price IDs set
- `billing.service.spec.ts`: `getBillingStatus()` includes `stripeConfigured` field

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/api test` passes with new PRICE_MAP tests
- [ ] `pnpm --filter @tinyops/shared typecheck` passes with updated types
- [ ] `pnpm --filter @tinyops/api typecheck` passes

#### Manual Verification
- [ ] App starts without Stripe env vars — logs warning, doesn't crash
- [ ] App starts with all 6 price IDs — PRICE_MAP has 6 entries
- [ ] `/api/billing/status` returns `stripeConfigured: false` when no Stripe keys
- [ ] `.env.example` files show correct Stripe variable documentation

---

## Phase 2: Backend Limit Enforcement

### Overview
Close the three critical enforcement gaps: daily execution limits, protected repo limits, and pack activation rule limits. These must be enforced before the pricing page and upgrade prompts ship — otherwise users see upsells for limits that don't apply.

### Implementation

#### 2.1 Daily Execution Limit Enforcement
**File**: `apps/api/src/modules/engine/executor.service.ts`
**Change at**: Line 49 (before `this.executionsService.create()`)

**Dependency injection required**: The `ExecutorService` constructor currently injects: conditionService, actionService, executionGuardService, scheduleGuardService, executionsService, organizationsService. Add `NotificationsService` and `RecipientResolver` to the constructor and the engine module's imports/providers for the once-per-day limit notification:

```typescript
// In executor.service.ts constructor:
constructor(
  private readonly conditionService: ConditionService,
  private readonly actionService: ActionService,
  private readonly executionGuardService: ExecutionGuardService,
  private readonly scheduleGuardService: ScheduleGuardService,
  private readonly executionsService: ExecutionsService,
  private readonly organizationsService: OrganizationsService,
  // NEW:
  private readonly notificationsService: NotificationsService,
  private readonly recipientResolver: RecipientResolver,
) {}
```

Update the engine module to import `NotificationsModule` and provide `RecipientResolver`.

Add a daily execution count check before creating any execution:

```typescript
async executeRule(rule: StoredRule, triggerData?: unknown, findRule?: ...) {
  const actualRule = findRule ? await findRule(rule.id) : rule;
  if (!actualRule || actualRule.mode === 'disabled') return;

  // NEW: Check daily execution limit before creating execution
  const limitResult = await this.checkExecutionLimit(actualRule.orgId);
  if (!limitResult.allowed) {
    log.debug({ orgId: actualRule.orgId, ruleId: actualRule.id }, 'Execution skipped — daily limit reached');
    return;
  }

  const execution = await this.executionsService.create({ ... });
  // ... rest of method
}
```

Add the `checkExecutionLimit` method to `ExecutorService`:

```typescript
private async checkExecutionLimit(orgId: string): Promise<{ allowed: boolean }> {
  const org = await this.organizationsService.findById(orgId);
  if (!org) return { allowed: false };

  const plan = (org.plan ?? 'free') as PlanType;
  const limit = PLAN_LIMITS[plan].maxExecutionsPerDay;
  if (limit === -1) return { allowed: true };

  const todayCount = await this.executionsService.countToday(orgId);
  return { allowed: todayCount < limit };
}
```

**File**: `apps/api/src/modules/executions/executions.service.ts`

Add `countToday()` method (the query already exists in billing.service.ts:102-108, extract it):

```typescript
async countToday(orgId: string): Promise<number> {
  const db = getDb();
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(executions)
    .where(and(
      eq(executions.orgId, orgId),
      gte(executions.startedAt, sql`date_trunc('day', now())`),
    ));
  return count;
}
```

#### 2.2 Protected Repo Limit Enforcement
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Change at**: `activatePack()` method and `startSwitch()` method

Add repo count check:

```typescript
private async enforceProtectedRepoLimit(orgId: string) {
  const db = getDb();
  const org = await this.organizationsService.findById(orgId);
  const plan = (org.plan ?? 'free') as PlanType;
  const limit = PLAN_LIMITS[plan].maxProtectedRepos;
  if (limit === -1) return;

  // Count currently monitored repos for this org
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(prHealthRepos) // or wherever monitored repos are tracked
    .where(eq(prHealthRepos.orgId, orgId));

  if (count >= limit) {
    throw new AppException({
      code: 'PLAN_LIMIT_EXCEEDED',
      message: `Your plan allows ${limit} protected repo${limit === 1 ? '' : 's'}. Upgrade for more.`,
      status: HttpStatus.FORBIDDEN,
    });
  }
}
```

Call `enforceProtectedRepoLimit()` at the top of `activatePack()` and `startSwitch()`.

#### 2.3 Pack Activation Rule Limit Check
**File**: `apps/api/src/modules/rules/rules.service.ts`
**Change at**: `activatePack()` method (line 348)

Before creating pack rules, verify the org has enough rule slots:

```typescript
async activatePack(orgId: string, packId: string, rulesData: ...) {
  // NEW: Check rule limit including pack rules
  const db = getDb();
  const org = await db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
  const plan = ((org[0]?.plan ?? 'free') as PlanType);
  const limit = PLAN_LIMITS[plan].maxRules;
  
  if (limit !== -1) {
    const [{ ruleCount }] = await db
      .select({ ruleCount: sql<number>`count(*)::int` })
      .from(rules)
      .where(and(eq(rules.orgId, orgId), isNull(rules.packId)));
    
    if (ruleCount + rulesData.length > limit) {
      throw new AppException({
        code: 'PLAN_LIMIT_EXCEEDED',
        message: `Not enough rule slots for this pack. You have ${limit - ruleCount} remaining, pack needs ${rulesData.length}.`,
        status: HttpStatus.FORBIDDEN,
      });
    }
  }

  // ... rest of method
}
```

#### 2.4 Execution Limit Notification (Once Per Day)
**File**: `apps/api/src/modules/engine/executor.service.ts`

When the daily limit is first hit, send one notification:

```typescript
private async checkExecutionLimit(orgId: string): Promise<{ allowed: boolean }> {
  // ... limit check logic ...
  if (todayCount >= limit) {
    // Send once-per-day notification using dedup key
    await this.notificationsService.notify({
      orgId,
      category: 'billing',
      title: 'Daily execution limit reached',
      body: `${todayCount}/${limit} executions used today. Rules will resume tomorrow.`,
      actionUrl: '/settings?tab=billing',
      resourceType: 'billing',
      resourceId: `exec-limit-${new Date().toISOString().slice(0, 10)}`,
      severity: 'warning',
      recipients: await this.recipientResolver.resolve(orgId, 'billing'),
      dedupKey: `exec-limit:${orgId}:${new Date().toISOString().slice(0, 10)}`,
    });
    return { allowed: false };
  }
  return { allowed: true };
}
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- `executor.service.spec.ts`: Skips execution when daily limit is reached (free plan, 100 exec)
- `executor.service.spec.ts`: Allows execution when under daily limit
- `executor.service.spec.ts`: Allows unlimited executions for business plan (limit === -1)
- `executor.service.spec.ts`: Sends notification exactly once when limit is first hit
- `executions.service.spec.ts`: `countToday()` returns correct count for current day only
- `pr-health.service.spec.ts`: Rejects activatePack when protected repo limit exceeded
- `pr-health.service.spec.ts`: Allows activatePack when under limit
- `rules.service.spec.ts`: Rejects activatePack when total rules would exceed limit
- `rules.service.spec.ts`: Allows activatePack when sufficient rule slots remain

#### Integration Tests
- Execution worker skips job when org is at daily limit, marks execution as skipped
- Pack activation returns 403 PLAN_LIMIT_EXCEEDED when rule slots insufficient

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/api test` passes with all new enforcement tests
- [ ] `pnpm --filter @tinyops/api typecheck` passes

#### Manual Verification
- [ ] Free org with 100 executions today: next rule execution is skipped
- [ ] Free org at 5 rules: pack activation returns 403 with clear message
- [ ] Free org at 1 protected repo: adding another returns 403

---

## Phase 3: All-Tier Upgrade Paths + Pricing Page Price IDs

### Overview
Wire all 4 plan tiers to Stripe Checkout. Currently only "Upgrade to Pro" exists. Add Team/Business upgrade buttons everywhere, and pass correct price IDs based on billing period.

### Implementation

#### 3.1 Add All Price IDs to Frontend
**File**: `apps/web/src/lib/price-ids.ts` (new file)

Create a centralized price ID map for the frontend:

```typescript
import type { PlanType } from '@tinyops/shared';

export type BillingPeriod = 'monthly' | 'annual';

const PRICE_IDS: Record<Exclude<PlanType, 'free'>, Record<BillingPeriod, string | undefined>> = {
  pro: {
    monthly: process.env.NEXT_PUBLIC_STRIPE_PRO_MONTHLY_PRICE_ID,
    annual: process.env.NEXT_PUBLIC_STRIPE_PRO_ANNUAL_PRICE_ID,
  },
  team: {
    monthly: process.env.NEXT_PUBLIC_STRIPE_TEAM_MONTHLY_PRICE_ID,
    annual: process.env.NEXT_PUBLIC_STRIPE_TEAM_ANNUAL_PRICE_ID,
  },
  business: {
    monthly: process.env.NEXT_PUBLIC_STRIPE_BUSINESS_MONTHLY_PRICE_ID,
    annual: process.env.NEXT_PUBLIC_STRIPE_BUSINESS_ANNUAL_PRICE_ID,
  },
};

export function getPriceId(plan: Exclude<PlanType, 'free'>, period: BillingPeriod): string | undefined {
  return PRICE_IDS[plan]?.[period];
}

export function hasAnyPriceId(): boolean {
  return Object.values(PRICE_IDS).some(p => p.monthly || p.annual);
}
```

#### 3.2 Add `useUpgrade` Hook
**File**: `apps/web/src/hooks/use-upgrade.ts` (new file)

Centralized upgrade logic reusable across pricing page, billing tab, and limit prompts:

```typescript
import { useState } from 'react';
import { apiClient } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
import { getPriceId, type BillingPeriod } from '@/lib/price-ids';
import type { PlanType } from '@tinyops/shared';

export function useUpgrade() {
  const [loading, setLoading] = useState<string | null>(null);

  const upgrade = async (plan: Exclude<PlanType, 'free'>, period: BillingPeriod = 'monthly') => {
    const priceId = getPriceId(plan, period);
    if (!priceId) {
      showErrorToast(new Error('Billing is not configured. Contact support.'));
      return;
    }
    setLoading(plan);
    try {
      const { url } = await apiClient.createCheckoutSession(priceId);
      window.location.href = url;
    } catch (e) {
      showErrorToast(e);
      setLoading(null);
    }
  };

  return { upgrade, loading };
}
```

#### 3.3 Update Billing Tab — All Tier Upgrade Buttons
**File**: `apps/web/src/components/settings/billing-tab.tsx`

Replace the single "Upgrade to Pro" button with tier-aware upgrade:

```typescript
// In the hero card actions section (line ~121-135):
const { upgrade, loading } = useUpgrade();
const billingPeriod: BillingPeriod = 'monthly'; // or read from subscription

// Show upgrade button for next tier
const TIER_ORDER: PlanType[] = ['free', 'pro', 'team', 'business'];
const currentIndex = TIER_ORDER.indexOf(plan);
const nextTier = TIER_ORDER[currentIndex + 1] as Exclude<PlanType, 'free'> | undefined;

{nextTier && billingStatus.stripeConfigured && (
  <Button size="sm" onClick={() => upgrade(nextTier)} loading={loading === nextTier}>
    Upgrade to {capitalize(nextTier)}
  </Button>
)}
```

Also update the plan comparison cards (line ~170-186) to add action buttons:

```typescript
// For each plan card in the comparison grid:
{p.name.toLowerCase() !== plan && TIER_ORDER.indexOf(p.name.toLowerCase() as PlanType) > currentIndex && billingStatus.stripeConfigured && (
  <Button variant="ghost" size="xs" className="mt-2 w-full" onClick={() => upgrade(p.name.toLowerCase() as any)}>
    Upgrade
  </Button>
)}
{p.name.toLowerCase() === plan && (
  <span className="text-2xs text-accent mt-2 inline-flex items-center gap-1">
    <Check className="h-2.5 w-2.5" /> Current
  </span>
)}
```

#### 3.4 Update Downgrade Modal — Multi-Tier Reactivation
**File**: `apps/web/src/components/billing/downgrade-modal.tsx`

Replace hard-coded Pro reactivation (line 49) with the `useUpgrade` hook:

```typescript
const { upgrade, loading } = useUpgrade();

const handleReactivate = async () => {
  setOpen(false);
  await apiClient.markDowngradeNotified();
  // Default to Pro, but could offer tier selection
  upgrade('pro');
};
```

#### 3.5 Update Payment Failure Banner — Multi-Tier
**File**: `apps/web/src/components/billing/payment-failure-banner.tsx`

Replace hard-coded Pro price ID (line 81) with the `useUpgrade` hook:

```typescript
// Replace lines 75-92 handleUpdatePayment with:
const { upgrade, loading } = useUpgrade();

const handleUpdatePayment = async () => {
  if (hasActiveSubscription) {
    // Existing subscription — open portal to update payment method
    try {
      const { url } = await apiClient.createPortalSession();
      window.location.href = url;
    } catch {
      window.location.href = '/settings?tab=billing';
    }
  } else {
    // No subscription — start new checkout (default to Pro)
    upgrade('pro');
  }
};
```

#### 3.6 Update Payment Recovery Form — Multi-Tier
**File**: `apps/web/src/components/billing/payment-recovery-form.tsx`

Replace hard-coded Pro (line 26) with `useUpgrade` and show the plan the user previously had:

```typescript
const { upgrade, loading } = useUpgrade();
// billingStatus should include previousPlan or we default to pro
const targetPlan = 'pro'; // TODO: track previous plan in org schema

<Button className="w-full" onClick={() => upgrade(targetPlan)} disabled={loading !== null}>
  {loading ? <><Loader2 className="h-4 w-4 animate-spin mr-2" />Processing...</> 
   : `Reactivate ${capitalize(targetPlan)} — $${PLAN_PRICING[targetPlan]}/mo`}
</Button>
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- `price-ids.test.ts`: `getPriceId` returns correct price ID when env var is set
- `price-ids.test.ts`: `getPriceId` returns undefined when env var is missing
- `price-ids.test.ts`: `hasAnyPriceId` returns false when no env vars set

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] `pnpm --filter @tinyops/web build` succeeds

#### Manual Verification
- [ ] Free user sees "Upgrade to Pro" in billing tab
- [ ] Pro user sees "Upgrade to Team" in billing tab
- [ ] Team user sees "Upgrade to Business" in billing tab
- [ ] Business user sees no upgrade button
- [ ] Clicking any upgrade button redirects to Stripe Checkout
- [ ] After successful checkout, plan updates correctly
- [ ] When Stripe not configured, upgrade buttons are hidden (not broken)

---

## Phase 4: Pricing Page Redesign

### Overview
Redesign the pricing page from a static card grid into a premium, conversion-optimized page with hero, animated toggle, elevated Pro card, trust bar, sticky comparison matrix, FAQ, and Enterprise CTA. Supports both logged-in and logged-out visitors.

### Implementation

#### 4.1 Pricing Page Layout
**File**: `apps/web/src/app/(marketing)/pricing/page.tsx` (rewrite)

New layout structure:
```
[Nav - Logo + Home link]
[Hero - headline, subline, animated billing toggle]
[Plan Cards - 4 columns, Pro elevated with glow]
[Trust Bar - security stats]
[Feature Comparison Matrix - sticky header, Pro column highlight]
[FAQ Accordion - billing-specific questions]
[Enterprise CTA Banner]
```

The page becomes a server component wrapper with a client `PricingContent` component that receives optional auth state.

#### 4.2 Billing Toggle Component
**File**: `apps/web/src/components/pricing/billing-toggle.tsx` (new)

Segmented control with spring-animated sliding indicator and animated savings badge:

- `layoutId="billing-indicator"` for buttery spring transition (bounce: 0.15, duration: 0.4)
- `AnimatePresence` savings badge that pops in with scale 0.8->1 when annual selected
- Badge text: "Save 2 months free"

#### 4.3 Plan Card Component
**File**: `apps/web/src/components/pricing/plan-card.tsx` (new)

Individual plan card with visual hierarchy:

- **Pro card**: `border-accent/40`, gradient background from accent, `ring-1 ring-accent/20`, emerald glow shadow `shadow-[0_0_40px_-12px_rgb(var(--emerald-3)/0.2)]`, physically taller with `md:-mt-2 md:pb-8`
- **"Most Popular" badge**: Gradient pill at `-top-3`, `bg-gradient-to-r from-accent to-accent-hover`, accent shadow
- **Price animation**: `motion.span` with blur-in when toggling monthly/annual (duration: 0.3, ease: [0.25, 0.46, 0.45, 0.94])
- **ScrollFadeIn** stagger with `delay: index * 0.08`
- **Highlights**: Max 4 per card with Check icons

Card CTAs vary by auth state:

| Plan | Logged Out | Logged In (lower tier) | Logged In (current) | Logged In (higher tier) |
|------|------------|----------------------|--------------------|-----------------------|
| Free | Get Started | — | Current Plan (disabled) | — |
| Pro | Get Started | Upgrade to Pro | Current Plan (disabled) | Included |
| Team | Get Started | Upgrade to Team | Current Plan (disabled) | Included |
| Business | Contact Sales | Contact Sales | Current Plan (disabled) | Included |

#### 4.4 Trust Bar
Inline in pricing page between cards and matrix:

```tsx
<section className="py-10 px-6 border-y border-edge/20">
  <div className="max-w-3xl mx-auto flex items-center justify-center gap-12 text-center">
    {[
      { value: '256-bit', label: 'AES-GCM encryption' },
      { value: '99.9%', label: 'uptime SLA' },
      { value: '0', label: 'data stored from your repos' },
    ].map(stat => (
      <div key={stat.label}>
        <p className="text-2xl font-bold text-content-primary font-mono">{stat.value}</p>
        <p className="text-xs text-content-tertiary mt-1">{stat.label}</p>
      </div>
    ))}
  </div>
</section>
```

#### 4.5 Feature Comparison Matrix
**File**: `apps/web/src/components/pricing/feature-matrix.tsx` (new)

Enhanced comparison table:
- **Sticky header row** with plan names (uses `sticky top-0 z-10 bg-surface-primary/90 backdrop-blur-sm`)
- **Pro column highlight**: Every cell in the Pro column gets `bg-accent/[0.02]`
- **Collapsible categories**: Each category group can be toggled (default expanded)
- **Mobile**: `overflow-x-auto` with `min-w-[640px]` inner, first column sticky on mobile via `sticky left-0`
- Reuses existing `features` data structure from current pricing page

#### 4.6 FAQ Accordion
**File**: `apps/web/src/components/pricing/pricing-faq.tsx` (new)

Billing-specific FAQ (not the general product FAQ from homepage):

Questions:
1. "What happens when I hit my daily execution limit?" → Rules pause until midnight UTC. Upgrade for higher limits.
2. "How does annual billing work?" → Pay upfront, save the equivalent of 2 months. Cancel anytime.
3. "Can I switch plans mid-cycle?" → Upgrades take effect immediately (prorated). Downgrades apply at end of billing period.
4. "What payment methods do you accept?" → All major credit cards via Stripe.
5. "What happens if my payment fails?" → We retry for 14 days. Your plan stays active during this period.
6. "Can I cancel anytime?" → Yes. No contracts, no cancellation fees. Downgrade to Free anytime.

Implementation: Stateful accordion with `motion.div` for height animation (same pattern as homepage FAQ).

#### 4.7 Enterprise CTA Banner
Inline at bottom of pricing page:

```tsx
<section className="py-12 px-6">
  <div className="max-w-3xl mx-auto rounded-2xl border border-edge bg-gradient-to-br from-surface-secondary to-surface-primary p-10 text-center relative overflow-hidden">
    <div className="absolute inset-0 opacity-[0.03] pointer-events-none"
      style={{ backgroundImage: 'radial-gradient(circle, rgb(var(--emerald-4)) 1px, transparent 1px)', backgroundSize: '24px 24px' }} />
    <h3 className="text-xl font-bold text-content-primary mb-2 relative">Need custom limits or compliance?</h3>
    <p className="text-sm text-content-tertiary mb-6 relative max-w-md mx-auto">
      Business plans include unlimited everything, SLA guarantees, and dedicated support tailored to your organization.
    </p>
    <Button variant="primary" size="lg" className="relative">Talk to us</Button>
  </div>
</section>
```

#### 4.8 Logged-In State Detection
The pricing page needs to know the user's current plan for contextual CTAs. Two approaches:

**Option A (chosen)**: Use the existing `BillingStatusProvider` context. Wrap the pricing page in an optional provider that gracefully returns null for unauthenticated users.

**File**: `apps/web/src/app/(marketing)/pricing/layout.tsx` (new)

```tsx
import { OptionalBillingProvider } from '@/contexts/billing-status-context';

export default function PricingLayout({ children }: { children: React.ReactNode }) {
  return <OptionalBillingProvider>{children}</OptionalBillingProvider>;
}
```

Add `OptionalBillingProvider` to `billing-status-context.tsx`. This wrapper catches 401 errors from the billing status API and gracefully returns null for unauthenticated users instead of crashing:

```typescript
export function OptionalBillingProvider({ children }: { children: React.ReactNode }) {
  const [billingStatus, setBillingStatus] = useState<BillingStatus | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiClient.getBillingStatus()
      .then(setBillingStatus)
      .catch(() => setBillingStatus(null)) // 401 for unauthenticated — graceful null
      .finally(() => setLoading(false));
  }, []);

  return (
    <BillingStatusContext.Provider value={{ billingStatus, loading, refresh: () => {}, isStale: false }}>
      {children}
    </BillingStatusContext.Provider>
  );
}
```

This is critical — without it, the pricing page will crash for logged-out visitors because the `BillingStatusProvider` makes authenticated API calls that return 401.

#### 4.9 Responsive Design
- **Mobile (<768px)**: `grid-cols-1` for plan cards, stacked vertically. Pro card still elevated.
- **Tablet (768-1024px)**: `grid-cols-2` for plan cards. Matrix scrollable.
- **Desktop (1024px+)**: `grid-cols-4` for plan cards. Full matrix.
- Trust bar: `flex-col gap-6` on mobile, `flex-row gap-12` on desktop.
- FAQ: Full width on all breakpoints.

#### 4.10 Homepage Pricing Section Sync
**File**: `apps/web/src/app/(marketing)/page.tsx` — inline `Pricing()` component at lines 229-281

The homepage has a separate inline Pricing section with hardcoded plan cards and "Start Free Trial" CTAs. After the `/pricing` page redesign, these two displays will be inconsistent.

**Fix**: Extract the new plan card data (names, prices, highlights, CTAs) into a shared constant in `apps/web/src/lib/pricing-data.ts`. Import it from both the homepage Pricing section and the `/pricing` page. Update the homepage section's CTA labels to match ("Get Started" instead of "Start Free Trial"). The homepage section stays simpler (cards only, no matrix/FAQ), but the data and labels stay in sync.

#### 4.11 Hero Section
Replace current generic headline:

```tsx
<h1 className="text-4xl md:text-5xl font-bold text-content-primary tracking-tight mb-4">
  Ship faster with guardrails, not blockers
</h1>
<p className="text-lg text-content-secondary mb-8">
  Start free. Every plan includes the visual rule builder, YAML editor, and all integrations.
</p>
```

Add subtle radial emerald glow behind headline (existing pattern from homepage hero).

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] `pnpm --filter @tinyops/web build` succeeds

#### Manual Verification
- [ ] Pricing page loads for logged-out visitors — all cards shown, CTAs say "Get Started"
- [ ] Pricing page loads for logged-in free user — Free card shows "Current Plan", Pro/Team show "Upgrade to [X]"
- [ ] Monthly/annual toggle animates smoothly, prices update with blur-in
- [ ] Savings badge appears/disappears with spring animation on annual toggle
- [ ] Pro card is visually dominant (glow, taller, gradient, badge)
- [ ] Feature matrix scrolls independently with sticky header
- [ ] Pro column has subtle emerald tint throughout matrix
- [ ] FAQ accordion opens/closes smoothly
- [ ] Enterprise CTA is visually distinct from plan cards
- [ ] Page is fully responsive at 375px (mobile), 768px (tablet), 1024px+ (desktop)
- [ ] Trust bar stats display correctly on all breakpoints
- [ ] Upgrade buttons trigger Stripe Checkout correctly

---

## Phase 5: Progressive Limit Warnings & Enhanced Prompts

### Overview
Add 80% usage nudges before hard walls, enhance the PlanLimitError with next-tier context, add execution limit banners, and add "executions" explainer tooltips.

### Implementation

#### 5.1 Usage Nudge Component
**File**: `apps/web/src/components/billing/usage-nudge.tsx` (new)

Soft warning at 80% of any limit. Appears inline in the relevant page context.

```tsx
interface UsageNudgeProps {
  resource: string;
  used: number;
  limit: number;
  plan: string;
}

export function UsageNudge({ resource, used, limit, plan }: UsageNudgeProps) {
  if (limit === -1) return null;
  const pct = (used / limit) * 100;
  if (pct < 80 || pct >= 100) return null;

  return (
    <motion.div
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: 'auto' }}
      className="flex items-center gap-2 px-3 py-2 rounded-lg bg-accent/5 border border-accent/10 text-xs"
    >
      <div className="h-1.5 w-1.5 rounded-full bg-accent animate-pulse" />
      <span className="text-content-secondary">
        {used} of {limit} {resource} used on {capitalize(plan)}
      </span>
      <Link href="/pricing" className="text-accent hover:underline ml-auto shrink-0">
        See plans
      </Link>
    </motion.div>
  );
}
```

#### 5.2 Wire Usage Nudges Into Pages
Add `UsageNudge` to:

- **Rules list page**: Above rules table, show nudge for rules usage
- **Integrations page**: Above integrations list, show nudge for integrations usage
- **Team page**: Above team members list, show nudge for team members usage

Each page already fetches usage data or can derive it from the list length + billing status context.

#### 5.3 Enhance PlanLimitError
**File**: `apps/web/src/components/ui/plan-limit-error.tsx`

Add props for next-tier context and alternative action:

```typescript
interface PlanLimitErrorProps {
  resource: string;
  current: number;
  limit: number;
  upgradeHref?: string;
  manageHref?: string;
  manageLabel?: string;
  isMaxPlan?: boolean;
  compact?: boolean;
  // NEW props:
  nextTierName?: string;
  nextTierLimit?: number | string;
  alternativeAction?: { label: string; href: string };
}
```

Update the full (non-compact) view to show what the next tier offers:

```tsx
<p className="text-xs text-content-tertiary mt-0.5">
  Your plan allows {limit} {resource}. You're using {current}/{limit}.
  {nextTierName && nextTierLimit && (
    <> {capitalize(nextTierName)} gives you {nextTierLimit === -1 ? 'unlimited' : nextTierLimit} {resource}.</>
  )}
</p>
```

Add alternative action button:

```tsx
{alternativeAction && (
  <Link href={alternativeAction.href}>
    <Button variant="ghost" size="sm">{alternativeAction.label}</Button>
  </Link>
)}
```

#### 5.4 Execution Limit Banner Component
**File**: `apps/web/src/components/billing/execution-limit-banner.tsx` (new)

Shows when daily execution cap is reached. Unique design: communicates "temporary, resets tomorrow."

```tsx
export function ExecutionLimitBanner() {
  const { billingStatus } = useBillingStatus();
  if (!billingStatus) return null;

  const { used, limit } = billingStatus.usage.executionsPerDay;
  if (limit === -1 || used < limit) return null;

  const now = new Date();
  const midnightUTC = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  const hoursUntilReset = Math.ceil((midnightUTC.getTime() - now.getTime()) / 3600000);

  return (
    <div className="rounded-xl border border-warning/20 bg-warning/[0.03] p-5">
      <div className="flex items-start gap-3">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-warning/10">
          <Clock className="h-4 w-4 text-warning" />
        </div>
        <div className="flex-1">
          <p className="text-sm font-medium text-content-primary">Daily execution limit reached</p>
          <p className="text-xs text-content-tertiary mt-0.5">
            {used}/{limit} executions used today. Rules will resume when the daily limit resets.
          </p>
          <div className="flex items-center gap-3 mt-3">
            <UpgradeButton plan="pro" label={`Upgrade for ${PLAN_LIMITS.pro.maxExecutionsPerDay.toLocaleString()}/day`} />
            <span className="text-2xs text-content-tertiary">Resets in {hoursUntilReset}h</span>
          </div>
        </div>
      </div>
    </div>
  );
}
```

Add this to the dashboard page (`apps/web/src/app/(dashboard)/dashboard/page.tsx`) or the rules page where it's most visible.

#### 5.5 Executions Explainer Tooltip
**File**: `apps/web/src/components/billing/executions-explainer.tsx` (new)

Reusable tooltip for the word "executions" wherever it appears:

```tsx
export function ExecutionsExplainer({ children }: { children?: React.ReactNode }) {
  return (
    <Tooltip content="An execution happens each time TinyOps checks one of your rules. With 3 repos and 5 rules, expect roughly 15-45 executions per day.">
      <span className="underline decoration-dotted decoration-content-tertiary/40 cursor-help">
        {children ?? 'executions'}
      </span>
    </Tooltip>
  );
}
```

Wire into:
- Billing tab usage meters (label "Executions today")
- Pricing page feature matrix ("Executions per day" row)
- Execution limit banner
- PlanLimitError when resource === 'executions'

### Tests (write alongside implementation — TDD)

#### Unit Tests
- `usage-nudge.test.tsx`: Shows when usage is 80-99%, hides below 80%, hides at/above 100%
- `usage-nudge.test.tsx`: Hides when limit is -1 (unlimited)
- `execution-limit-banner.test.tsx`: Shows when used >= limit, hides when under
- `execution-limit-banner.test.tsx`: Calculates hours until reset correctly

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] `pnpm --filter @tinyops/web build` succeeds

#### Manual Verification
- [ ] Rules page: at 4/5 rules on Free, see soft nudge with "4 of 5 rules used"
- [ ] Rules page: at 5/5 rules on Free, trying to create shows enhanced PlanLimitError with "Pro gives you 50 rules"
- [ ] Dashboard: when execution limit is hit, see execution limit banner with countdown
- [ ] Hovering "executions" anywhere shows explainer tooltip
- [ ] Nudges disappear when user upgrades (billing status updates)

---

## Phase 6: Post-Purchase Experience & Recovery Improvements

### Overview
Enhance the "Welcome to [Plan]" success screen, improve the recovery confirmation to show what was restored, add billing tab improvements (next billing date, threshold markers, quick actions), and add empty states.

### Implementation

#### 6.1 Enhanced Recovery Confirmation
**File**: `apps/web/src/components/billing/recovery-confirmation.tsx` (rewrite)

Replace generic "Payment successful" with plan-specific welcome:

```tsx
<h3 className="text-lg font-semibold text-content-primary mb-1">
  Welcome to {planLabel}
</h3>
<p className="text-sm text-content-tertiary mb-4">
  Your limits just expanded. Here's what changed:
</p>

{/* Before/After limits */}
<div className="inline-grid grid-cols-2 gap-x-8 gap-y-2 text-left text-xs mb-6">
  <span className="text-content-tertiary">Rules</span>
  <span className="text-accent font-mono">{limits.maxRules === -1 ? 'Unlimited' : limits.maxRules}</span>
  <span className="text-content-tertiary">Executions/day</span>
  <span className="text-accent font-mono">{limits.maxExecutionsPerDay === -1 ? 'Unlimited' : limits.maxExecutionsPerDay.toLocaleString()}</span>
  <span className="text-content-tertiary">Integrations</span>
  <span className="text-accent font-mono">{limits.integrations === -1 ? 'Unlimited' : limits.integrations}</span>
</div>

<Button onClick={() => { setShow(false); router.push('/dashboard'); }}>
  Back to Dashboard
</Button>
```

#### 6.2 Billing Tab Improvements
**File**: `apps/web/src/components/settings/billing-tab.tsx`

**6.2a — Quick Actions Section**:
Add below the detailed usage section:

```tsx
{plan !== 'business' && (
  <div className="rounded-xl border border-edge p-4">
    <p className="text-xs text-content-tertiary mb-3">Quick actions</p>
    <div className="flex flex-wrap gap-2">
      {nextTier && billingStatus.stripeConfigured && (
        <Button size="sm" onClick={() => upgrade(nextTier)}>Upgrade to {capitalize(nextTier)}</Button>
      )}
      {hasStripeCustomer && (
        <Button variant="ghost" size="sm" onClick={handleManageBilling}>Update payment method</Button>
      )}
      <Button variant="ghost" size="sm" asChild>
        <Link href="/pricing">Compare all plans</Link>
      </Button>
    </div>
  </div>
)}
```

**6.2b — Current Plan Indicator Enhancement**:
Update plan comparison cards to show gradient top edge + "Your plan" badge:

```tsx
{isCurrent && (
  <div className="absolute top-0 left-2 right-2 h-0.5 rounded-full bg-gradient-to-r from-transparent via-accent to-transparent" />
)}
// ... card content ...
{isCurrent && (
  <span className="inline-flex items-center gap-1 mt-2 text-2xs text-accent">
    <Check className="h-2.5 w-2.5" /> Your plan
  </span>
)}
```

**6.2c — Usage Meter Threshold Markers**:
Update `UsageMeter` to show a subtle marker at the 80% point:

```tsx
// Inside the progress bar container:
{!isUnlimited && (
  <div className="absolute top-0 h-full w-px bg-content-tertiary/20" style={{ left: '80%' }} />
)}
```

#### 6.3 Empty State for Never-Subscribed Users
**File**: `apps/web/src/components/settings/billing-tab.tsx`

When `plan === 'free'` and `!hasStripeCustomer`, show an inviting empty state instead of the "Manage Billing" button:

```tsx
{plan === 'free' && !hasStripeCustomer && (
  <p className="text-xs text-content-tertiary">
    You're on the Free plan. <Link href="/pricing" className="text-accent hover:underline">Compare plans</Link> to unlock more rules, faster polling, and team features.
  </p>
)}
```

#### 6.4 Cancellation Flow Guidance
When a user clicks "Manage Billing" (Stripe Portal), show a brief tooltip or inline note:

```tsx
<Tooltip content="Opens Stripe to manage your subscription, update payment method, or download invoices.">
  <Button variant="ghost" size="sm" onClick={handleManageBilling} disabled={portalLoading}>
    Manage Billing
  </Button>
</Tooltip>
```

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] `pnpm --filter @tinyops/web build` succeeds

#### Manual Verification
- [ ] After upgrading to Pro, see "Welcome to Pro" with expanded limits shown
- [ ] After upgrading to Team, see "Welcome to Team" with correct limits
- [ ] Billing tab shows "Your plan" badge on current plan card with gradient top edge
- [ ] Usage meters show 80% threshold marker
- [ ] Quick actions section shows contextual buttons (upgrade, manage, compare)
- [ ] Free user with no Stripe customer sees "Compare plans" link, not "Manage Billing"
- [ ] "Manage Billing" button has tooltip explaining what it opens

---

## Phase 7: Consumer Polish & Accessibility

### Overview
Final polish: mobile responsiveness audit, accessibility pass, Stripe checkout branding, invoice access, and the "Live Limit Ruler" unique touch on the pricing page.

### Implementation

#### 7.1 Pricing Page Mobile Responsiveness
**File**: `apps/web/src/app/(marketing)/pricing/page.tsx`

- Plan cards: `grid-cols-1 md:grid-cols-2 lg:grid-cols-4`
- Trust bar: `flex-col gap-6 md:flex-row md:gap-12`
- Feature matrix: `overflow-x-auto` wrapper, inner content `min-w-[640px]`
- FAQ: Full width, no changes needed
- Enterprise CTA: `p-6 md:p-10`
- Nav pill: Already responsive from existing marketing nav pattern

#### 7.2 Accessibility Audit
Across all new components:

- All interactive elements keyboard-navigable (Tab order)
- Focus indicators use design system `--focus-ring` token
- `role="alert"` on limit warnings and grace period banners
- `role="progressbar"` with `aria-valuenow/min/max` on usage meters (already done)
- FAQ accordion uses `button` elements with `aria-expanded`
- Color not the only means of conveying state (icons + text accompany every colored indicator)
- `prefers-reduced-motion`: Skip animations in ScrollFadeIn, billing toggle, price counter
- Billing toggle: `aria-pressed` on active option
- Plan cards: semantic headings (h3) for plan names

#### 7.3 Stripe Checkout Metadata
**File**: `apps/api/src/modules/billing/billing.service.ts` — `createCheckoutSession()`

Enhance the checkout session with branding metadata:

```typescript
const session = await stripe.checkout.sessions.create({
  customer: customerId,
  mode: 'subscription',
  line_items: [{ price: priceId, quantity: 1 }],
  success_url: `${appConfig.frontendUrl}/settings?tab=billing&status=success`,
  cancel_url: `${appConfig.frontendUrl}/settings?tab=billing&status=cancelled`,
  metadata: { orgId },
  // NEW: Pre-fill customer email for trust
  customer_email: undefined, // Let Stripe use the customer's email on file
  allow_promotion_codes: true,
});
```

Note: Stripe Checkout branding (logo, colors) is configured in the Stripe Dashboard settings, not in code.

#### 7.4 Invoice Access Link
**File**: `apps/web/src/components/settings/billing-tab.tsx`

Add an "Invoices & receipts" link that opens Stripe Portal:

```tsx
{hasStripeCustomer && (
  <button onClick={handleManageBilling} className="text-2xs text-content-tertiary hover:text-content-secondary transition-colors">
    View invoices & receipts
  </button>
)}
```

Stripe Customer Portal already includes invoice history — no additional API work needed.

#### 7.5 Live Limit Ruler (Unique Touch)
**File**: `apps/web/src/components/pricing/usage-ruler.tsx` (new)

For logged-in users on the pricing page, add a vertical line visualization across the feature comparison matrix showing where the user's current usage sits relative to plan limits.

This is a **deferred enhancement** — implement the core functionality first, then add this as a polish pass. The component will:
- Read usage from billing status context
- Calculate position as percentage for each numeric row
- Draw a continuous `motion.div` vertical line with gradient opacity
- Animate in with `whileInView: { scaleY: 0->1, duration: 0.6 }`
- Only render for authenticated users

Implementation deferred to after the core pricing page is working because it depends on the feature matrix component structure.

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] `pnpm --filter @tinyops/web typecheck` passes

#### Manual Verification
- [ ] Pricing page at 375px width: cards stack, no horizontal scroll on main content
- [ ] Feature matrix scrolls horizontally on mobile with visible scroll indicator
- [ ] All FAQ items keyboard-accessible (Tab + Enter/Space)
- [ ] Screen reader reads plan names, prices, and features correctly
- [ ] Reduced motion preference: no animations on pricing page
- [ ] Billing tab invoice link opens Stripe Portal to invoices section
- [ ] All warning/error banners have `role="alert"` for screen reader announcement

---

## Testing Strategy

Tests are integrated into each phase above. Summary:

| Phase | Test Type | Coverage |
|-------|-----------|----------|
| 1 | Unit | PRICE_MAP builder, isStripeConfigured, getBillingStatus |
| 2 | Unit + Integration | Execution limit enforcement, repo limit, pack rule limit, once-per-day notification |
| 3 | Unit | Price ID utilities |
| 5 | Unit | UsageNudge visibility logic, ExecutionLimitBanner |
| 4, 6, 7 | Manual | UI flows, responsive design, accessibility |

Use the `manage-tests` skill when implementing test files for Phases 1, 2, 3, and 5.

## Performance Considerations

- **Execution limit check** (Phase 2) adds one `COUNT(*)` query per rule execution. For free plan (100 exec/day max), this is negligible. For team plan (25K/day), consider caching the count in Redis with a 1-minute TTL to avoid hitting the DB on every execution.
- **Pricing page** (Phase 4) is mostly static content. No heavy data fetching for logged-out users. Logged-in users get billing status from the existing context (one API call).
- **Feature matrix** (Phase 4) renders ~25 rows x 5 columns. No virtualization needed.
- **Usage nudges** (Phase 5) read from billing status context which is already fetched and cached. No additional API calls.

## Migration Notes

- No database migrations required. All schema columns already exist.
- PRICE_MAP change (Phase 1) is backwards compatible — if no env vars are set, the map is empty and checkout gracefully fails with a clear error.
- New frontend env vars (Phase 3) are optional — if not set, upgrade buttons are hidden.
- Pricing page redesign (Phase 4) replaces the existing page in-place. No URL changes.

## Audit Findings (Incorporated)

An audit was run against this plan on 2026-05-02. All findings have been incorporated into the plan above. Full audit report: `.context/issue-34-5-plan-audit.md`

| Finding | Severity | Fix Applied |
|---------|----------|-------------|
| Webhook handlers silently default to Pro when PRICE_MAP empty | CRITICAL | Added Phase 1.1b — reject with warning log instead of defaulting |
| ExecutorService missing NotificationsService/RecipientResolver DI | CRITICAL | Added DI spec to Phase 2.1 with constructor and module updates |
| onModuleInit in BillingModule can't access PRICE_MAP (not exported) | BUG | Moved startup check to BillingService.onModuleInit instead |
| payment-failure-banner.tsx hardcodes Pro price ID, not in Phase 3 | BUG | Added Phase 3.5 to update banner with useUpgrade hook |
| OptionalBillingProvider not implemented, pricing page crashes for logged-out | BUG | Added implementation code to Phase 4.8 |
| Homepage Pricing section (page.tsx:229-281) not synced with pricing page | BUG | Added Phase 4.10 — shared pricing data constant |
| integrations.service.ts enforceIntegrationLimit is at line 308, not 254 | Cosmetic | Fixed line reference in Current State Analysis |
| Silent execution skip — no logging when limit hit | WARNING | Added log.debug to Phase 2.1 skip path |
| Execution limit banner hardcodes "midnight UTC" — confusing for non-UTC | WARNING | Changed to "when the daily limit resets" |
| COUNT(*) per execution at scale (25K/day for team plan) | GAP | Acknowledged in Performance Considerations, Redis cache recommended |
| Annual-to-monthly switch not warned on reactivation | GAP | Noted — low risk pre-revenue, address when annual billing is active |
| No previous plan tracking for recovery flow | GAP | Noted — TODO in Phase 3.6, track when users exist |
| Checkout endpoint authorization | FALSE POSITIVE | Verified — JwtGuard + OrgGuard + RolesGuard already applied |

## References

- Issue #34: [Pricing strategy](https://github.com/Okekejr/tinyops/issues/34)
- Issue #5: [Stripe billing setup](https://github.com/Okekejr/tinyops/issues/5)
- Business review: `.context/issue-34-5-business-review.md`
- UX review: `.context/issue-34-5-ux-review.md`
- Consumer review: `.context/issue-34-5-consumer-review.md`
- Brand identity: `.context/brand-identity.md`
- Billing service: `apps/api/src/modules/billing/billing.service.ts`
- Pricing page: `apps/web/src/app/(marketing)/pricing/page.tsx`
- Plan limits: `packages/shared/src/constants/limits.ts`
- Dashboard layout: `apps/web/src/app/(dashboard)/layout.tsx`
