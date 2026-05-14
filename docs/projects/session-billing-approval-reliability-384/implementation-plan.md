## AI Context Summary

- **Purpose**: Fix three critical reliability bugs (session cleanup timeout, billing atomicity, approval notification logging) and add user-facing visibility/recovery UX for each
- **Use When**: Implementing issue #384 — session cleanup, billing transactions, and fire-and-forget logging violations
- **Key Components**: session-cleanup.processor.ts, billing.service.ts, approvals.service.ts, auth-health-indicator.tsx, billing-status-context.tsx, approval-card.tsx, ops-health-strip.tsx
- **Critical Dependencies**: BullMQ, Redis, Drizzle ORM transactions, notifications service, usePoll hook, StatusPulse component
- **Common Patterns**: usePoll (60s), StatusPulse variants, fire-and-forget with .catch(log.error), DB transactions via Drizzle, sonner toast notifications
- **Related Files**: docs/context/quality-rules.md (QR-009, QR-010, QR-011), docs/context/audit-baseline.md (#338, #339, #341)

# Session, Billing & Approval Reliability Fixes — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 1-6 to ensure tests follow established standards

## Overview

Three critical backend bugs that create silent failures affecting user trust:
1. **Session cleanup infinite loop** (QR-010 violation) — no timeout on batch processor
2. **Billing rule restoration non-atomic** (QR-011 violation) — rules restored before status update, no transaction boundary
3. **Approval notifications swallowed** (QR-009 violation) — 12 `.catch(log.warn)` blocks hide critical delivery failures

This plan fixes all three bugs AND adds the user-facing visibility/recovery mechanisms identified in reviews: session health indicators, billing restoration verification with retry, and approval notification delivery tracking with resend.

## Current State Analysis

### Session Cleanup (Bug #1)
- **File**: `apps/api/src/modules/auth/session-cleanup.processor.ts:14-22`
- `do-while` loop processes 10k batches with no escape condition
- If `cleanupOldSessions()` consistently returns 10,000 (backlog), loop runs forever
- BullMQ worker thread is blocked — no future cleanup jobs can execute
- Frontend `AuthHealthIndicator` only shows revocation store health, not cleanup health

### Billing Rule Restoration (Bug #2)
- **File**: `apps/api/src/modules/billing/billing.service.ts`
- `handleSubscriptionUpdated` (line 333): calls `reEnableDowngradeDisabledRules` BEFORE updating paymentStatus (line 338-348)
- `handlePaymentSucceeded` (line 569): calls `reEnableDowngradeDisabledRules` BEFORE status update (line 575-583)
- `handleCheckoutCompleted` (line 306): already correct order (status first, then restore) but lacks error handling for restoration failure
- If rule restoration succeeds but status update fails: rules are live but billing shows failed
- If restoration fails: plan shows "Pro" but rules remain disabled
- `rules-restored` cache in Redis has 300s TTL, read-once-then-delete — most users miss it

### Approval Notifications (Bug #3)
- **File**: `apps/api/src/modules/approvals/approvals.service.ts`
- 12 `.catch((error) => log.warn(...))` blocks at lines: 99, 204, 227, 301, 417, 450, 474, 498, 627, 649, 670, 806
- `log.warn` does NOT trigger alerting in standard observability stacks
- Critical notifications (approval requests, denials, expiry, cancellations) silently dropped
- Approvers never see pending requests → policies are security theater
- No notification delivery status visible in the UI
- Existing `notification_delivery_log` table tracks delivery but approval code doesn't use it

### Key Discoveries:
- `notification_delivery_log` schema already exists (`packages/db/src/schema/notification-delivery-log.ts`) — can store per-approval delivery results
- `OpsHealthStrip` has 4 indicators (scheduler, executions, policies, approvals) — session health can be added as a 5th
- `usePoll` hook supports exponential backoff and stale detection — reuse for all new polling
- `reEnableDowngradeDisabledRules` already uses a DB transaction internally (line 609-622) — the gap is between this call and the status update
- `notificationsService.notify()` already returns `{ sent, failed, failedRecipients }` — store result without blocking the approval response
- `BillingStatusContext` already handles `rulesRestored` toast — can be extended for failure state
- Approvals schema has no `notificationStatus` field — needs migration
- The audit-baseline "Accepted Pattern" (line 80) accepts fire-and-forget for approvals IF `.catch()` logs at error level per QR-009 — our change brings the code into compliance with this condition
- Audit-baseline #341 mentions "billing/org deletion" — this plan addresses billing; org deletion atomicity is out of scope (separate issue)

## What We're NOT Doing

- Billing Confidence Meter (premium UX enhancement — separate issue)
- Command palette "System Health" entry (separate enhancement)
- Approval notification audit trail with per-recipient delivery history (the existing `notification_delivery_log` already covers this at the system level)
- Billing event sparkline in header (cosmetic, not reliability)
- Ghost session warning card for admins (the session health indicator covers this)
- Full cursor-based pagination for expiry reminders (tracked in separate issue)
- Org deletion atomicity from #341 (separate scope — create issue if not already tracked)

## Implementation Approach

**Phase 1** fixes the three backend bugs (session timeout, billing atomicity, log escalation). Pure reliability work — no schema changes, no frontend.

**Phase 2** adds the database schema for approval notification status tracking and persisted billing restoration events.

**Phase 3** adds session cleanup health metrics (Redis storage + API endpoint + frontend indicator).

**Phase 4** adds billing restoration verification UX (failure state detection, retry button, persistent Rules-page banner, success confirmation).

**Phase 5** adds approval notification delivery tracking and resend capability with full feedback cycle.

**Phase 6** adds the "Sessions" indicator to OpsHealthStrip and extends AuthHealthIndicator with cleanup metrics.

### Design Principles (from reviews):
- All new status indicators MUST use the `StatusPulse` component (not hand-rolled dots)
- All new cards MUST use framer-motion `AnimatePresence` + `motion.div` for entrance/exit
- All new polling MUST use the `usePoll` hook (not raw `useEffect`)
- All navigation from toasts MUST use Next.js `router.push` (not `window.location.assign`)
- All new button interactions MUST have idle → loading → success/error state transitions
- All pulse animations MUST use `motion-safe:` prefix for reduced-motion compliance
- Resend/retry actions MUST show rate-limit feedback when suppressed

---

## Phase 1: Core Bug Fixes (Backend Only)

### Overview
Fix the three QR violations: add timeout to session cleanup, make billing restoration safe-state-first, escalate approval notification logging.

### Implementation:

#### 1. Session Cleanup Timeout (QR-010)
**File**: `apps/api/src/modules/auth/session-cleanup.processor.ts`
**Changes**: Add deadline-based timeout (5 minutes) and max-iterations cap (50 batches = 500k sessions max)

```typescript
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { SessionService } from './session.service';

const CLEANUP_TIMEOUT_MS = 300_000; // 5 minutes
const MAX_ITERATIONS = 50; // 500k sessions max per run

@Processor('session-cleanup')
export class SessionCleanupProcessor extends WorkerHost {
  private readonly logger = new Logger(SessionCleanupProcessor.name);

  constructor(private readonly sessionService: SessionService) {
    super();
  }

  async process(_job: Job): Promise<void> {
    let totalCleaned = 0;
    let batchCount: number;
    let iterations = 0;
    const deadline = Date.now() + CLEANUP_TIMEOUT_MS;

    do {
      batchCount = await this.sessionService.cleanupOldSessions();
      totalCleaned += batchCount;
      iterations++;
    } while (
      batchCount >= 10_000 &&
      Date.now() < deadline &&
      iterations < MAX_ITERATIONS
    );

    const hitTimeout = Date.now() >= deadline;
    const hitLimit = iterations >= MAX_ITERATIONS;

    if (hitTimeout || hitLimit) {
      this.logger.error(
        `Session cleanup exited early: ${hitTimeout ? 'timeout' : 'iteration limit'}. ` +
        `Cleaned ${totalCleaned} sessions in ${iterations} batches.`
      );
    } else {
      this.logger.log(`Cleaned up ${totalCleaned} expired sessions in ${iterations} batches`);
    }
  }
}
```

Note: The log message is conditional — either the error OR the summary, never both, to avoid redundant logging that confuses operators.

#### 2. Billing Rule Restoration Safe-State-First
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Reverse the order in `handleSubscriptionUpdated` and `handlePaymentSucceeded` — update payment status FIRST, then restore rules. Add error handling with failure flag to ALL three handlers (including `handleCheckoutCompleted`).

**Rationale**: This implements a saga/compensation pattern: commit the safe state (org marked active), then attempt the enhancement (rule restoration). If restoration fails, the user is in a recoverable state — plan shows "Pro" and they can retry restoration. This is a valid third pattern beyond QR-011's two remedies (transaction or side-effect-first) because `reEnableDowngradeDisabledRules` is itself a DB transaction, not an external side-effect. The ordering ensures the worst-case state is "active plan, rules need manual restore" rather than "rules restored, plan still shows failed."

**handleSubscriptionUpdated (lines 332-348)** — swap order:
```typescript
if (org.paymentStatus !== 'active' && subscription.status === 'active') {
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

  const restoreResult = await this.reEnableDowngradeDisabledRules(org.id).catch(async (err) => {
    log.error({ error: String(err), orgId: org.id }, 'Rule restoration failed after subscription update');
    await db.update(organizations)
      .set({ rulesRestorationFailedAt: new Date(), updatedAt: new Date() })
      .where(eq(organizations.id, org.id));
    return { restoredCount: 0, byMode: {} };
  });

  if (restoreResult.restoredCount > 0 && this.redis) {
    await this.redis.set(`rules-restored:${org.id}`, JSON.stringify(restoreResult), 'EX', 300).catch((e) => log.debug({ error: String(e) }, 'Redis set best-effort'));
  }
}
```

**handlePaymentSucceeded (lines 568-583)** — swap order. The `else` branch handles the `past_due` → `active` transition where no rules were disabled by downgrade (only the `unpaid` state triggers rule disabling), so no restoration is needed:
```typescript
// Early return if already active (line 565 — unchanged)
if (org.paymentStatus === 'active') return;

await db
  .update(organizations)
  .set({
    paymentStatus: 'active',
    paymentFailedAt: null,
    paymentFailAttempts: 0,
    updatedAt: new Date(),
  })
  .where(eq(organizations.id, org.id));

if (org.paymentStatus === 'unpaid') {
  const restoreResult = await this.reEnableDowngradeDisabledRules(org.id).catch(async (err) => {
    log.error({ error: String(err), orgId: org.id }, 'Rule restoration failed after payment succeeded');
    await db.update(organizations)
      .set({ rulesRestorationFailedAt: new Date(), updatedAt: new Date() })
      .where(eq(organizations.id, org.id));
    return { restoredCount: 0, byMode: {} };
  });

  if (restoreResult.restoredCount > 0 && this.redis) {
    await this.redis.set(`rules-restored:${org.id}`, JSON.stringify(restoreResult), 'EX', 300).catch((e) => log.debug({ error: String(e) }, 'Redis set best-effort'));
  }
}
```

**handleCheckoutCompleted (line 306)** — already correct order but add error handling:
```typescript
// After the existing db.update (line 294-303) and logBillingEvent (line 305):
const restoreResult = await this.reEnableDowngradeDisabledRules(orgId).catch(async (err) => {
  log.error({ error: String(err), orgId }, 'Rule restoration failed after checkout');
  const db = getDb();
  await db.update(organizations)
    .set({ rulesRestorationFailedAt: new Date(), updatedAt: new Date() })
    .where(eq(organizations.id, orgId));
  return { restoredCount: 0, byMode: {} };
});

if (restoreResult.restoredCount > 0 && this.redis) {
  await this.redis.set(`rules-restored:${orgId}`, JSON.stringify(restoreResult), 'EX', 300).catch((e) => log.debug({ error: String(e) }, 'Redis set best-effort'));
}
```

#### 3. Approval Notification Log Escalation (QR-009)
**File**: `apps/api/src/modules/approvals/approvals.service.ts`
**Changes**: Replace ALL 12 `log.warn` calls with `log.error` in `.catch()` blocks. Lines: 99, 204, 227, 301, 417, 450, 474, 498, 627, 649, 670, 806.

Before (all 12 locations):
```typescript
.catch((error) => log.warn({ error: String(error) }, '...'));
```

After (all 12 locations):
```typescript
.catch((error) => log.error({ error: String(error) }, '...'));
```

This brings the code into compliance with the audit-baseline accepted pattern (line 84): "Fire-and-forget for non-critical notifications | Pattern accepted IF `.catch()` logs at error level (per QR-009)."

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **SessionCleanupProcessor**: Verify loop exits after timeout (mock Date.now), verify loop exits after max iterations, verify normal completion when batch < 10_000, verify only ONE log message emitted (error XOR info, never both)
- **BillingService.handleSubscriptionUpdated**: Verify paymentStatus update DB call precedes `reEnableDowngradeDisabledRules` call
- **BillingService.handlePaymentSucceeded**: Verify paymentStatus update precedes restoration; verify `past_due` → `active` does NOT call restoration
- **BillingService.handleCheckoutCompleted**: Verify restoration failure sets `rulesRestorationFailedAt`
- **ApprovalsService**: Verify all 12 `.catch()` blocks use `log.error` (grep-based test or mock logger assertion)

#### Integration Tests:
- **Session cleanup**: Mock `cleanupOldSessions` to always return 10_000, verify processor exits within timeout
- **Billing atomicity**: Verify that if `reEnableDowngradeDisabledRules` throws, org paymentStatus is already 'active' and `rulesRestorationFailedAt` is set

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test` passes
- [ ] TypeScript compiles without errors: `pnpm --filter @tinyops/api tsc --noEmit`
- [ ] Grep confirms zero `log.warn` in `.catch()` blocks in approvals.service.ts
- [ ] Session cleanup processor has both `deadline` and `MAX_ITERATIONS` guards
- [ ] `handleSubscriptionUpdated` updates paymentStatus before calling `reEnableDowngradeDisabledRules`
- [ ] `handlePaymentSucceeded` updates paymentStatus before calling `reEnableDowngradeDisabledRules`
- [ ] `handleCheckoutCompleted` has `.catch()` wrapper around restoration call

#### Manual Verification:
- [ ] Code review confirms no double-logging in session cleanup
- [ ] Code review confirms `past_due` → `active` transition skips restoration (intentional — only `unpaid` disables rules)

---

## Phase 2: Schema Changes for Notification Tracking

### Overview
Add `notificationStatus` column to approvals table and `rulesRestorationFailedAt` to organizations. Both nullable for safe migration.

### Implementation:

#### 1. Approvals Schema: Add notificationStatus Column
**File**: `packages/db/src/schema/approvals.ts`
**Changes**: Add `notificationStatus` JSONB column. Column is nullable (Drizzle default) — do NOT add `| null` to `$type<>` since column nullability handles it.

```typescript
notificationStatus: jsonb('notification_status').$type<{
  delivered: number;
  failed: number;
  failedRecipients?: string[];
  sentAt: string;
}>(),
```

Note: `failedRecipients` stores user IDs (from `NotifyResult.failedRecipients: string[]`). The frontend can resolve these to display names via the org members list. Do NOT attempt to map `.role` on these strings — they are plain user ID strings, not objects.

#### 2. Organizations Schema: Add rulesRestorationFailedAt Column
**File**: `packages/db/src/schema/organizations.ts`
**Changes**: Add `rulesRestorationFailedAt` timestamp column for persistent failure tracking

```typescript
rulesRestorationFailedAt: timestamp('rules_restoration_failed_at', { withTimezone: true }),
```

#### 3. Generate Migration
Run `drizzle-kit generate` to produce the SQL migration file. Expected output: new migration adding `notification_status` to `approvals` and `rules_restoration_failed_at` to `organizations`.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **Schema validation**: Verify the new columns are nullable and have correct types
- **Type safety**: Verify `notificationStatus` type does not include `| null` in `$type<>` (column nullability handles it)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/db drizzle-kit generate` produces a valid migration SQL file
- [ ] TypeScript compiles with new schema types
- [ ] Migration SQL is reviewed for safety (nullable columns, no NOT NULL on existing tables)

#### Manual Verification:
- [ ] Migration file exists in `packages/db/src/migrations/`
- [ ] Column is nullable (safe for existing rows)
- [ ] No `ALTER TABLE ... SET NOT NULL` in the migration SQL

---

## Phase 3: Session Cleanup Health Metrics

### Overview
Store session cleanup metrics in Redis after each run. Expose via API endpoint. Extend `AuthHealthIndicator` frontend component to display cleanup health with `usePoll`.

### Implementation:

#### 1. Session Cleanup Processor: Store Metrics in Redis
**File**: `apps/api/src/modules/auth/session-cleanup.processor.ts`
**Changes**: After cleanup completes, write metrics to Redis with 25-hour TTL (survives between daily runs at 3AM)

```typescript
import { Inject } from '@nestjs/common';
import Redis from 'ioredis';

// In constructor:
constructor(
  private readonly sessionService: SessionService,
  @Inject('REDIS') private readonly redis: Redis | null,
) { super(); }

// After the do-while loop (inside process method):
if (this.redis) {
  await this.redis.set(
    'session-cleanup:last-run',
    JSON.stringify({
      completedAt: Date.now(),
      cleaned: totalCleaned,
      iterations,
      timedOut: hitTimeout,
      hitLimit,
    }),
    'EX',
    90_000, // 25-hour TTL — survives between daily 3AM runs
  ).catch(() => {});
}
```

#### 2. Auth Controller: Add Session Cleanup Health Endpoint
**File**: `apps/api/src/modules/auth/auth.controller.ts`
**Changes**: Add `GET /api/auth/cleanup-health` endpoint (admin/owner only)

```typescript
@Get('cleanup-health')
@UseGuards(JwtGuard, OrgGuard, RolesGuard)
@Roles('owner', 'admin')
async getCleanupHealth(@Req() req: AuthRequest) {
  return this.sessionService.getCleanupHealth();
}
```

#### 3. Session Service: Add Redis DI and Implement getCleanupHealth
**File**: `apps/api/src/modules/auth/session.service.ts`
**Changes**: First, inject Redis into the service constructor (currently has no DI — just uses `getDb()`):

```typescript
import { Inject } from '@nestjs/common';
import Redis from 'ioredis';

// Add constructor with Redis injection:
constructor(@Inject('REDIS') private readonly redis: Redis | null) {}
```

Then add method to read Redis metrics. Status logic accounts for daily cadence (job runs once per day at 3AM):
- `operational`: last run exists and completed normally
- `delayed`: last run timed out or hit iteration limit
- `unknown`: no data available (Redis down or first deploy — NOT assumed healthy)

```typescript
async getCleanupHealth(): Promise<{
  status: 'operational' | 'delayed' | 'unknown';
  lastRunAt: string | null;
  lastCleaned: number | null;
  timedOut: boolean;
  message: string;
}> {
  if (!this.redis) return { status: 'unknown', lastRunAt: null, lastCleaned: null, timedOut: false, message: 'Redis unavailable' };

  const raw = await this.redis.get('session-cleanup:last-run').catch(() => null);
  if (!raw) return { status: 'unknown', lastRunAt: null, lastCleaned: null, timedOut: false, message: 'No recent cleanup data' };

  let data: { completedAt: number; cleaned: number; iterations: number; timedOut: boolean; hitLimit: boolean };
  try {
    data = JSON.parse(raw);
  } catch {
    return { status: 'unknown', lastRunAt: null, lastCleaned: null, timedOut: false, message: 'Corrupted cleanup data' };
  }
  const timedOut = data.timedOut || data.hitLimit;
  const status = timedOut ? 'delayed' : 'operational';
  const message = timedOut
    ? 'Session cleanup is running slower than expected. Expired sessions may take longer to be revoked.'
    : `Last cleanup completed normally — ${data.cleaned} sessions removed.`;

  return {
    status,
    lastRunAt: new Date(data.completedAt).toISOString(),
    lastCleaned: data.cleaned,
    timedOut,
    message,
  };
}
```

Key design decisions:
- Removed the `'failing'` status with the 3-hour threshold — it was wrong for a daily job and would cause alert fatigue (showing red for 21 hours/day). The 25-hour Redis TTL means the key persists between daily runs. If the key expires (>25 hours since last run, implying the job didn't run), status returns `'unknown'`.
- Added `message` field so frontend can show user-facing impact context without guessing.

#### 4. Frontend: Extend AuthHealthIndicator with usePoll
**File**: `apps/web/src/components/settings/auth-health-indicator.tsx`
**Changes**: Replace raw useEffect with `usePoll` for live updates. Add cleanup health display with user-impact context.

```typescript
import { usePoll } from '@/hooks/use-poll';
import { StatusPulse } from '@/components/ui/status-pulse';

// Inside component:
const { data: cleanupHealth } = usePoll(
  () => apiClient.getCleanupHealth(),
  60_000,
);
```

While touching this file, also migrate the existing hand-rolled dots (`<span className="h-2 w-2 rounded-full bg-accent">`) to `StatusPulse` for consistency:
- Healthy: `<StatusPulse status="active" size="sm" />`
- Degraded: `<StatusPulse status="warning" size="sm" />`
- Error: `<StatusPulse status="inactive" size="sm" />`

Display: Add a second status line below existing revocation health:
- Operational: `<StatusPulse status="active" size="sm" /> Session cleanup operational — last run: X ago, Y cleaned`
- Delayed: `<StatusPulse status="warning" size="sm" /> Session cleanup delayed — expiration may take longer than normal`
- Unknown: `<StatusPulse status="inactive" size="sm" /> Session cleanup status unavailable`

For non-admin users: show a minimal line only when status is `'delayed'`: "Session expiration may be delayed. Consider manually signing out unused devices." This gives regular users actionable context without exposing admin-level metrics.

#### 5. API Client: Add getCleanupHealth
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add client method

```typescript
getCleanupHealth: () =>
  request<{ status: 'operational' | 'delayed' | 'unknown'; lastRunAt: string | null; lastCleaned: number | null; timedOut: boolean; message: string }>('/api/auth/cleanup-health'),
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **SessionService.getCleanupHealth**: Test `operational` when data present and not timed out; test `delayed` when timedOut=true; test `unknown` when Redis returns null; test `unknown` when Redis is null (DI is `@Inject('REDIS') Redis | null`); test `unknown` when Redis contains corrupted JSON (non-parseable string)
- **SessionCleanupProcessor**: Verify Redis write uses 90_000 EX; verify write happens after cleanup completes

#### Integration Tests:
- **GET /api/auth/cleanup-health**: Returns valid response for admin, 403 for member

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles
- [ ] Tests pass for getCleanupHealth logic (all three status states)
- [ ] Endpoint returns 200 for admin, 403 for member
- [ ] Redis TTL is 90_000 seconds (25 hours)

#### Manual Verification:
- [ ] AuthHealthIndicator shows cleanup status using `StatusPulse` component
- [ ] Status updates live via usePoll (no page refresh needed)
- [ ] Delayed status shows user-impact message
- [ ] Unknown status shows neutral indicator (not false-positive "healthy")

---

## Phase 4: Billing Restoration Verification UX

### Overview
Add failure state tracking for rule restoration. Show persistent indicators on BOTH the billing page AND the Rules page (where users actually look when rules are broken). Add retry button with full success/error feedback. Log manual retries for audit trail.

### Implementation:

#### 1. Billing Service: Track Restoration Failure
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: When `reEnableDowngradeDisabledRules` fails, set `rulesRestorationFailedAt` on the org. When it succeeds, clear it. (Error handling wrappers already added in Phase 1 for all three handlers.)

In `reEnableDowngradeDisabledRules` method — on success, clear failure flag:
```typescript
// After the transaction block (line 622), before the notification:
await db.update(organizations)
  .set({ rulesRestorationFailedAt: null, updatedAt: new Date() })
  .where(eq(organizations.id, orgId));
```

#### 2. Billing Service: Add Manual Restoration Endpoint with Audit Trail
**File**: `apps/api/src/modules/billing/billing.controller.ts`
**Changes**: Add `POST /api/billing/restore-rules` endpoint (owner/admin)

```typescript
@Post('restore-rules')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
@Roles('owner', 'admin')
async restoreRules(@Req() req: AuthenticatedRequest) {
  const result = await this.billingService.retryRuleRestoration(req.user.orgId, req.user.userId);
  return result;
}
```

#### 3. Billing Service: Implement retryRuleRestoration
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Public method with audit logging for manual retries

```typescript
async retryRuleRestoration(orgId: string, actorId: string): Promise<{ restoredCount: number; byMode: Record<string, number> }> {
  const db = getDb();
  const [org] = await db.select({ paymentStatus: organizations.paymentStatus, plan: organizations.plan })
    .from(organizations).where(eq(organizations.id, orgId)).limit(1);

  if (!org || org.paymentStatus !== 'active' || org.plan === 'free') {
    throw new AppException({ code: 'INVALID_STATE', message: 'Can only restore rules when plan is active and paid', status: HttpStatus.BAD_REQUEST, recoverable: false });
  }

  const result = await this.reEnableDowngradeDisabledRules(orgId);
  if (result.restoredCount > 0 && this.redis) {
    await this.redis.set(`rules-restored:${orgId}`, JSON.stringify(result), 'EX', 300).catch(() => {});
  }

  await this.logBillingEvent(orgId, 'rules.manual_restore', `Manual rule restoration: ${result.restoredCount} rules restored by admin`);

  return result;
}
```

#### 4. getBillingStatus: Include Restoration Failure State
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Include `rulesRestorationFailedAt` in the billing status response

In `getBillingStatus`, add to the query columns and return object:
```typescript
rulesRestorationFailedAt: org.rulesRestorationFailedAt?.toISOString() ?? null,
```

#### 5. Frontend: Extend BillingStatusContext for Failure Detection
**File**: `apps/web/src/contexts/billing-status-context.tsx`
**Changes**: Show failure toast when `rulesRestorationFailedAt` is set. Use `router.push` for navigation and smart detection of current page.

```typescript
import { useRouter, usePathname } from 'next/navigation';

// Inside provider:
const router = useRouter();
const pathname = usePathname();
const failureShown = useRef(false);

useEffect(() => {
  if (data?.rulesRestorationFailedAt && data.paymentStatus === 'active' && !failureShown.current) {
    failureShown.current = true;
    toast.warning('Some rules could not be restored after your upgrade', {
      description: 'Your plan is active but previously disabled rules may still be inactive.',
      action: {
        label: 'Restore now',
        onClick: () => {
          if (pathname?.includes('/settings')) {
            document.getElementById('rule-restoration-card')?.scrollIntoView({ behavior: 'smooth' });
          } else {
            router.push('/settings?tab=billing');
          }
        },
      },
      duration: 12000,
    });
  }
  if (!data?.rulesRestorationFailedAt) {
    failureShown.current = false;
  }
}, [data?.rulesRestorationFailedAt, data?.paymentStatus, pathname, router]);
```

#### 6. Frontend: Add Restore Rules Card to Billing Page
**File**: `apps/web/src/components/billing/rule-restoration-card.tsx` (new component)
**Changes**: Persistent card with motion entrance, icon, proper Button component, and full state feedback. Matches `GracePeriodCard` pattern.

```tsx
'use client';

import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { AlertTriangle, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { apiClient } from '@/lib/api-client';
import { useBillingStatus } from '@/contexts/billing-status-context';

export function RuleRestorationCard() {
  const { billingStatus, refresh } = useBillingStatus();
  const [state, setState] = useState<'idle' | 'restoring' | 'success' | 'error'>('idle');

  const showCard = billingStatus?.rulesRestorationFailedAt && billingStatus.paymentStatus === 'active';

  const handleRestore = async () => {
    setState('restoring');
    try {
      const result = await apiClient.restoreRules();
      setState('success');
      const breakdown = Object.entries(result.byMode).map(([mode, count]) => `${count} → ${mode}`).join(', ');
      toast.success(`${result.restoredCount} rules restored`, { description: breakdown });
      await refresh();
      setTimeout(() => setState('idle'), 3000);
    } catch {
      setState('error');
      toast.error('Failed to restore rules. Please try again or contact support.');
      setTimeout(() => setState('idle'), 4000);
    }
  };

  // AnimatePresence wraps the conditional render — NOT an early return — so exit animation fires
  return (
    <AnimatePresence>
      {showCard && (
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
              <p className="text-sm font-semibold text-content-primary">Rules could not be restored</p>
              <p className="text-xs text-content-tertiary mt-1">
                Some rules were paused when your previous payment failed. Now that your plan is active, we can restore them.
              </p>
              <div className="mt-3">
                {state === 'success' ? (
                  <span className="text-xs text-success flex items-center gap-1">
                    <Check className="h-3.5 w-3.5" /> Rules restored successfully
                  </span>
                ) : state === 'error' ? (
                  <span className="text-xs text-danger">Restoration failed. Please try again.</span>
                ) : (
                  <Button size="sm" onClick={handleRestore} disabled={state === 'restoring'}>
                    {state === 'restoring' ? 'Restoring...' : 'Restore rules'}
                  </Button>
                )}
              </div>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
```

#### 7. Frontend: Add Persistent Banner to Rules Page
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx` (or rules layout)
**Changes**: When `rulesRestorationFailedAt` is set, show a banner at the top of the Rules page — this is where users look when rules are broken. Uses `useBillingStatus` context and calls `apiClient.restoreRules()` directly.

```tsx
import { useBillingStatus } from '@/contexts/billing-status-context';
import { apiClient } from '@/lib/api-client';

// Inside the rules page component:
const { billingStatus, refresh: refreshBilling } = useBillingStatus();
const [restoring, setRestoring] = useState(false);

const handleRestore = async () => {
  setRestoring(true);
  try {
    const result = await apiClient.restoreRules();
    toast.success(`${result.restoredCount} rules restored`);
    await refreshBilling(); // Clears rulesRestorationFailedAt, banner disappears
  } catch {
    toast.error('Failed to restore rules');
  } finally {
    setRestoring(false);
  }
};

// In JSX:
{billingStatus?.rulesRestorationFailedAt && billingStatus.paymentStatus === 'active' && (
  <motion.div
    initial={{ opacity: 0, y: -8 }}
    animate={{ opacity: 1, y: 0 }}
    className="rounded-xl border border-warning/20 bg-warning/[0.03] px-4 py-3 flex items-center justify-between mb-4"
  >
    <div className="flex items-center gap-2">
      <AlertTriangle className="h-4 w-4 text-warning shrink-0" />
      <span className="text-sm text-content-secondary">
        Some rules were paused during a payment issue and need to be restored.
      </span>
    </div>
    <Button size="sm" variant="ghost" onClick={handleRestore} disabled={restoring}>
      {restoring ? 'Restoring...' : 'Restore now'}
    </Button>
  </motion.div>
)}
```

This ensures users discover the issue on the page they naturally visit when rules aren't working — not just in billing settings. The handler calls the same API endpoint as `RuleRestorationCard` and refreshes the billing context to dismiss both banners simultaneously.

#### 8. API Client: Add restoreRules Method
**File**: `apps/web/src/lib/api-client.ts`

```typescript
restoreRules: () =>
  request<{ restoredCount: number; byMode: Record<string, number> }>('/api/billing/restore-rules', { method: 'POST' }),
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **BillingService.retryRuleRestoration**: Verify it checks org state, calls reEnable, clears failure flag, writes audit event
- **BillingService.handlePaymentSucceeded**: Verify failure flag set on restoration error
- **BillingService.handleCheckoutCompleted**: Verify failure flag set on restoration error
- **RuleRestorationCard**: Verify idle → restoring → success state transitions; verify error state recovery

#### Integration Tests:
- **POST /api/billing/restore-rules**: Returns restored count, requires active plan, 400 for free plan
- **GET /api/billing/status**: Includes `rulesRestorationFailedAt` field

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles
- [ ] Tests pass for retry restoration flow
- [ ] `rulesRestorationFailedAt` included in billing status response type
- [ ] RuleRestorationCard renders with AnimatePresence + motion.div
- [ ] Audit event logged for manual restore

#### Manual Verification:
- [ ] After simulated restoration failure, billing page shows restore card with icon and Button component
- [ ] Rules page shows persistent banner when restoration failed
- [ ] Clicking "Restore rules" shows loading → success with toast → card disappears
- [ ] Clicking "Restore rules" on failure shows error state, recovers after 4s
- [ ] Toast "Restore now" action navigates correctly (smart: scrolls if on settings, routes if elsewhere)
- [ ] Card uses `motion.div` entrance animation matching `GracePeriodCard` pattern

---

## Phase 5: Approval Notification Delivery Tracking

### Overview
Track notification delivery in `requestApproval` WITHOUT blocking the approval response (fire-and-forget with immediate status write). Store result including failed recipient names. Add "Resend" button with full feedback cycle (loading, success, error, rate-limit). Use `StatusPulse` for all indicators. For non-blocking notifications (post-approval, expiry), keep fire-and-forget with error logging (Phase 1 escalation).

### Implementation:

#### 1. Approvals Service: Track Delivery in requestApproval (Non-Blocking)
**File**: `apps/api/src/modules/approvals/approvals.service.ts`
**Changes**: Fire-and-forget the notification but immediately write an initial "pending" status, then update asynchronously when delivery completes. This preserves the existing pattern (approval response is not blocked by notification service) while tracking delivery.

Replace lines 76-99:
```typescript
// Write initial pending status immediately
await db.update(approvals)
  .set({ notificationStatus: { delivered: 0, failed: 0, sentAt: new Date().toISOString() } })
  .where(eq(approvals.id, approval.id));

// Resolve recipients BEFORE fire-and-forget — if this fails, approval still succeeds
// but notification tracking shows "failed" immediately (intentional behavioral change from
// old code where resolution failure was silently swallowed inside the fire-and-forget chain)
let recipients: Array<{ userId: string; email?: string }>;
try {
  recipients = await this.recipientResolver.resolve(input.orgId, 'approvals');
} catch (err) {
  log.error({ error: String(err), approvalId: approval.id }, 'Failed to resolve notification recipients');
  await db.update(approvals)
    .set({ notificationStatus: { delivered: 0, failed: 0, failedRecipients: [], sentAt: new Date().toISOString() } })
    .where(eq(approvals.id, approval.id));
  return approval; // Approval created successfully — notification failed gracefully
}
this.notificationsService.notify({
  orgId: input.orgId,
  category: 'approvals',
  title: `Approval requested: ${rule.name}`,
  body: `Action: ${input.actionType}`,
  actionUrl: `${appConfig.frontendUrl}/approvals/${approval.id}`,
  resourceType: 'approval',
  resourceId: approval.id,
  severity: 'warning',
  recipients,
  emailTemplateId: 'approval-request',
  emailSubject: `Approval requested: ${rule.name}`,
  emailData: {
    requesterName: 'A team member',
    ruleName: rule.name,
    repoName: '',
    triggerEvent: input.actionType,
    requestedAt: new Date().toLocaleString('en-US'),
    notes: input.notes,
    expiryHours: APPROVAL_EXPIRY_HOURS,
    approvalId: approval.id,
    appUrl: appConfig.frontendUrl,
  },
}).then(async (result) => {
  // NotifyResult.failedRecipients is string[] (user IDs) — store directly
  await db.update(approvals)
    .set({
      notificationStatus: {
        delivered: result.sent ?? 0,
        failed: result.failed ?? 0,
        failedRecipients: result.failedRecipients.length > 0 ? result.failedRecipients : undefined,
        sentAt: new Date().toISOString(),
      },
    })
    .where(eq(approvals.id, approval.id));
}).catch(async (error) => {
  log.error({ error: String(error) }, 'Failed to send approval notification');
  // On total failure, all recipients failed — store their user IDs from the pre-resolved list
  const failedIds = recipients.map((r: { userId: string }) => r.userId);
  await db.update(approvals)
    .set({
      notificationStatus: {
        delivered: 0,
        failed: recipients.length,
        failedRecipients: failedIds,
        sentAt: new Date().toISOString(),
      },
    })
    .where(eq(approvals.id, approval.id)).catch(() => {});
});
```

This approach:
- Does NOT await the notification (approval response returns immediately)
- Writes an initial "pending" status synchronously (so the approval record always has tracking)
- Updates with actual delivery result asynchronously via `.then()`/`.catch()`
- Stores `failedRecipients` as user IDs (from `NotifyResult.failedRecipients: string[]`) — frontend resolves to display names via org members
- Conforms to the audit-baseline accepted pattern for fire-and-forget
- `recipientResolver.resolve()` is awaited BEFORE the fire-and-forget with a try/catch — if it throws, the approval still succeeds but notification is marked as failed immediately. This is intentionally different from the old code where resolution failure was silently swallowed inside the fire-and-forget chain. The new behavior surfaces the failure in the UI (via notificationStatus) rather than hiding it.

#### 2. Approvals Service: Add Resend Notification Method
**File**: `apps/api/src/modules/approvals/approvals.service.ts`
**Changes**: Add `resendNotification` method. Returns suppression info when rate-limited.

```typescript
async resendNotification(approvalId: string, orgId: string): Promise<{
  delivered: number;
  failed: number;
  failedRecipients?: string[];
  sentAt: string;
  suppressed?: boolean;
  retryAfter?: string;
}> {
  const db = getDb();
  const [approval] = await db.select().from(approvals)
    .where(and(eq(approvals.id, approvalId), eq(approvals.orgId, orgId), eq(approvals.status, 'pending')))
    .limit(1);

  if (!approval) {
    throw new AppException({ code: 'NOT_FOUND', message: 'Pending approval not found', status: HttpStatus.NOT_FOUND, recoverable: false });
  }

  // Check suppression before sending
  const suppressionKey = `approval-resend:${approvalId}`;
  if (this.redis) {
    const existing = await this.redis.get(suppressionKey).catch(() => null);
    if (existing) {
      const retryAfter = new Date(parseInt(existing) + 4 * 60 * 60 * 1000).toISOString();
      return { delivered: 0, failed: 0, sentAt: '', suppressed: true, retryAfter };
    }
    await this.redis.set(suppressionKey, String(Date.now()), 'EX', 4 * 60 * 60).catch(() => {});
  }

  const ruleName = approval.ruleSnapshot?.name || 'a rule';
  const recipients = await this.recipientResolver.resolve(orgId, 'approvals');
  const deliveryResult = await this.notificationsService.notify({
    orgId,
    category: 'approvals',
    title: `Reminder: Approval requested for ${ruleName}`,
    body: `Action: ${approval.actionType}`,
    actionUrl: `${appConfig.frontendUrl}/approvals/${approvalId}`,
    resourceType: 'approval',
    resourceId: approvalId,
    severity: 'warning',
    recipients,
    emailTemplateId: 'approval-request',
    emailSubject: `Reminder: Approval requested for ${ruleName}`,
    emailData: {
      requesterName: 'A team member',
      ruleName,
      repoName: '',
      triggerEvent: approval.actionType,
      requestedAt: new Date(approval.createdAt ?? new Date()).toLocaleString('en-US'),
      notes: approval.notes,
      expiryHours: APPROVAL_EXPIRY_HOURS,
      approvalId,
      appUrl: appConfig.frontendUrl,
    },
  }).catch((error) => {
    log.error({ error: String(error), approvalId }, 'Failed to resend approval notification');
    return { sent: 0, failed: recipients.length, failedRecipients: recipients.map((r: { userId: string }) => r.userId) };
  });

  // NotifyResult.failedRecipients is string[] (user IDs) — store directly
  const notificationStatus = {
    delivered: deliveryResult.sent ?? 0,
    failed: deliveryResult.failed ?? 0,
    failedRecipients: deliveryResult.failedRecipients.length > 0 ? deliveryResult.failedRecipients : undefined,
    sentAt: new Date().toISOString(),
  };

  await db.update(approvals)
    .set({ notificationStatus })
    .where(eq(approvals.id, approvalId));

  return notificationStatus;
}
```

Note: Uses `||` (not `??`) for `ruleName` to handle empty strings gracefully.

#### 3. Approvals Controller: Add Resend Endpoint with Role Guard
**File**: `apps/api/src/modules/approvals/approvals.controller.ts`
**Changes**: Add `POST /api/approvals/:id/resend-notification` with explicit role guard

```typescript
@Post(':id/resend-notification')
@UseGuards(JwtGuard, OrgGuard, RolesGuard)
@Roles('owner', 'admin')
async resendNotification(
  @Param('id') id: string,
  @Req() req: AuthenticatedRequest,
) {
  return this.approvalsService.resendNotification(id, req.user.orgId);
}
```

Restricted to owner/admin to prevent notification spam from any team member.

#### 4. Approvals List Endpoint: Include notificationStatus
Verify that existing approval list/detail queries return `notificationStatus`. Since approvals use `select()` without explicit column picking, the new column will be included automatically. Confirm this during implementation.

For existing pending approvals with `null` notificationStatus: the frontend enables the "Resend" button for null-status pending approvals (these are most likely to have had silent delivery failures under the old code).

#### 5. Frontend: Add Delivery Status to ApprovalCard with StatusPulse
**File**: `apps/web/src/components/approvals/approval-card.tsx`
**Changes**: Show delivery indicator using `StatusPulse`, add resend button with full state machine

```tsx
import { StatusPulse } from '@/components/ui/status-pulse';
import { motion } from 'framer-motion';

// State machine for resend button:
const [resendState, setResendState] = useState<'idle' | 'sending' | 'sent' | 'error' | 'suppressed'>('idle');
const [retryAfter, setRetryAfter] = useState<string | null>(null);

const handleResend = async () => {
  setResendState('sending');
  try {
    const result = await apiClient.resendApprovalNotification(approval.id);
    if (result.suppressed) {
      setResendState('suppressed');
      setRetryAfter(result.retryAfter ?? null);
      setTimeout(() => setResendState('idle'), 5000);
    } else {
      setResendState('sent');
      setTimeout(() => setResendState('idle'), 3000);
    }
  } catch {
    setResendState('error');
    setTimeout(() => setResendState('idle'), 4000);
  }
};

// Render (inside the card, after the expiry section):
{approval.status === 'pending' && (
  <motion.div
    initial={{ opacity: 0, y: -4 }}
    animate={{ opacity: 1, y: 0 }}
    transition={{ duration: 0.2, delay: 0.1 }}
    className="mt-2 flex items-center gap-2 text-2xs text-content-tertiary"
    role="status"
    aria-live="polite"
  >
    {approval.notificationStatus ? (
      approval.notificationStatus.failed === 0 ? (
        <>
          <StatusPulse status="active" size="sm" />
          <span>{approval.notificationStatus.delivered} approver(s) notified</span>
        </>
      ) : (
        <>
          <StatusPulse status="warning" size="sm" />
          <span>
            {approval.notificationStatus.delivered > 0
              ? `${approval.notificationStatus.delivered} notified, ${approval.notificationStatus.failed} failed`
              : 'Notification delivery failed'}
          </span>
          <ResendButton state={resendState} retryAfter={retryAfter} onClick={handleResend} />
        </>
      )
    ) : (
      // Null status = legacy approval, offer resend
      <>
        <StatusPulse status="inactive" size="sm" />
        <span>Notification status unknown</span>
        <ResendButton state={resendState} retryAfter={retryAfter} onClick={handleResend} />
      </>
    )}
  </motion.div>
)}
```

#### 6. Frontend: ResendButton Component with Full Feedback
```tsx
function ResendButton({ state, retryAfter, onClick }: {
  state: 'idle' | 'sending' | 'sent' | 'error' | 'suppressed';
  retryAfter: string | null;
  onClick: () => void;
}) {
  switch (state) {
    case 'idle':
      return (
        <button
          onClick={onClick}
          className="text-accent hover:underline ml-1"
          aria-label="Resend approval notification"
        >
          Resend
        </button>
      );
    case 'sending':
      return <span className="text-content-tertiary ml-1">Sending...</span>;
    case 'sent':
      return <span className="text-success ml-1">Sent</span>;
    case 'error':
      return <span className="text-danger ml-1">Failed to resend</span>;
    case 'suppressed':
      return (
        <span className="text-content-tertiary ml-1">
          Already sent recently{retryAfter ? `. Try again in ~${Math.ceil((new Date(retryAfter).getTime() - Date.now()) / 3_600_000)}h` : ''}
        </span>
      );
  }
}
```

#### 7. API Client: Add resendApprovalNotification
**File**: `apps/web/src/lib/api-client.ts`

```typescript
resendApprovalNotification: (approvalId: string) =>
  request<{ delivered: number; failed: number; failedRecipients?: string[]; sentAt: string; suppressed?: boolean; retryAfter?: string }>(`/api/approvals/${approvalId}/resend-notification`, { method: 'POST' }),
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **ApprovalsService.requestApproval**: Verify initial `notificationStatus` is written synchronously; verify async update after delivery completes; verify `failedRecipients` stores user IDs (strings from NotifyResult); verify recipientResolver failure doesn't crash the approval creation
- **ApprovalsService.resendNotification**: Verify rate limiting returns `suppressed: true` with `retryAfter`; verify successful delivery updates status; verify 404 for non-pending; verify only owner/admin can access
- **ResendButton**: Verify all 5 state renders; verify `aria-label` present on idle state

#### Integration Tests:
- **POST /api/approvals/:id/resend-notification**: Returns delivery status; returns `suppressed: true` on second call within 4h; returns 403 for member role

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles
- [ ] Tests pass for notification tracking and resend
- [ ] `notificationStatus` field returned in approval responses (verify in API client type)
- [ ] Resend endpoint restricted to owner/admin via `@Roles('owner', 'admin')`
- [ ] All status indicators use `StatusPulse` (not raw dots)
- [ ] Notification delivery section wrapped in `motion.div` with entrance animation
- [ ] `role="status"` and `aria-live="polite"` on delivery status container
- [ ] `aria-label` on resend button

#### Manual Verification:
- [ ] New approval shows "X approver(s) notified" with `StatusPulse active` after delivery
- [ ] Failed delivery shows recipient names (not just counts)
- [ ] Resend button shows idle → sending → sent cycle
- [ ] Resend within 4h shows "Already sent recently" (not a silent failure)
- [ ] Legacy approvals (null status) show "Notification status unknown" with resend option
- [ ] Reduced motion: no pulse animation on StatusPulse (respects `motion-safe:`)
- [ ] Approval response is NOT delayed by notification delivery (fire-and-forget preserved)

---

## Phase 6: OpsHealthStrip Session Indicator + Extended Auth Health

### Overview
Add a 5th "Sessions" indicator to `OpsHealthStrip`. Handle mobile grid gracefully. Ensure shared type change and backend ship together.

### Implementation:

#### 1. Shared Types: Add sessions to OpsHealthResponse
**File**: `packages/shared/src/types/system-health.ts`
**Changes**: Add `sessions` as an optional field initially for backwards compatibility, then make required once backend ships simultaneously.

Since both the shared type change and backend implementation ship in the same PR, make it required:

```typescript
export interface OpsHealthResponse {
  scheduler: OpsHealthIndicator;
  executions: OpsHealthIndicator;
  policies: OpsHealthIndicator;
  approvals: OpsHealthIndicator;
  sessions: OpsHealthIndicator;
}
```

Note: The type change and backend implementation MUST ship together in the same commit/deploy to avoid TypeScript errors in consumers.

#### 2. System Health Controller: Include Session Health
**File**: `apps/api/src/modules/system/system-health.controller.ts`
**Changes**: Add session cleanup health to ops health response. Inject `SessionService` and call `getCleanupHealth()`.

```typescript
const cleanupHealth = await this.sessionService.getCleanupHealth();
const sessionsIndicator: OpsHealthIndicator = {
  status: cleanupHealth.status === 'operational' ? 'healthy'
    : cleanupHealth.status === 'delayed' ? 'degraded'
    : 'healthy', // 'unknown' maps to 'healthy' — don't alarm users when there's simply no data
  metric: cleanupHealth.lastCleaned !== null
    ? `${cleanupHealth.lastCleaned} cleaned`
    : 'Scheduled',
  attentionCount: cleanupHealth.timedOut ? 1 : 0,
};
```

Design decision: `'unknown'` status maps to `'healthy'` in OpsHealthStrip (no alarm when there's no data — first deploy, Redis unavailable). The detailed AuthHealthIndicator in Settings shows the accurate `'unknown'` state for admins who want specifics.

#### 3. Frontend: Add Sessions Indicator to OpsHealthStrip
**File**: `apps/web/src/components/dashboard/ops-health-strip.tsx`
**Changes**: Add 5th indicator. Handle mobile grid by making the 5th item span full width when on a 2-column grid (avoiding orphan).

```typescript
const indicators = [
  { key: 'scheduler' as const, label: 'Scheduler', href: '/rules?filter=scheduler_failed' },
  { key: 'executions' as const, label: 'Executions', href: '/rules?filter=timeout' },
  { key: 'policies' as const, label: 'Policies', href: '/settings?tab=security&filter=evaluation_failed', degradedHref: '/policies/gaps' },
  { key: 'approvals' as const, label: 'Approvals', href: '/approvals?tab=history&status=approved_execution_failed' },
  { key: 'sessions' as const, label: 'Sessions', href: '/settings?tab=security' },
];
```

Update grid class and handle the 5th item:
```tsx
<div className="grid grid-cols-2 md:grid-cols-5 gap-3">
  {indicators.map(({ key, label, href, degradedHref }, index) => {
    const indicator = data[key];
    const isLast = index === indicators.length - 1;
    const isFailing = indicator.status === 'failing';
    const isDegraded = indicator.status === 'degraded';
    const resolvedHref = (isFailing || isDegraded) && degradedHref ? degradedHref : href;
    return (
      <Link
        key={key}
        href={resolvedHref}
        className={`
          rounded-xl border border-edge p-4 transition-all duration-300 min-w-0
          ${isLast ? 'col-span-2 md:col-span-1' : ''}
          ${isFailing ? 'bg-danger/[0.03] border-danger/20' : isDegraded ? 'bg-warning/[0.03] border-warning/20' : 'bg-surface-secondary'}
          hover:border-accent/30 hover:-translate-y-px
          focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none
        `}
        aria-label={`${label}: ${indicator.metric}. ${indicator.attentionCount > 0 ? `${indicator.attentionCount} need attention.` : 'All healthy.'} Click to view details.`}
      >
        {/* ... existing content ... */}
      </Link>
    );
  })}
</div>
```

The `col-span-2 md:col-span-1` on the last item makes it span full width on mobile (banner-style) while remaining a normal column on desktop. This avoids the orphan visual.

Also update skeleton count to 5:
```tsx
{Array.from({ length: 5 }).map((_, i) => (
  <div key={i} className={`h-16 rounded-xl border border-edge bg-surface-secondary motion-safe:animate-pulse ${i === 4 ? 'col-span-2 md:col-span-1' : ''}`} />
))}
```

#### 4. Sessions Indicator: Add Tooltip Context
Add a title/tooltip to the Sessions indicator explaining what it means:
```tsx
title={indicator.status === 'degraded'
  ? 'Session cleanup is running slower than normal. No action required.'
  : indicator.status === 'failing'
    ? 'Session cleanup has not run. Contact support if login issues persist.'
    : 'Session cleanup is operating normally.'}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **System health controller**: Verify sessions indicator included in response; verify `'unknown'` maps to `'healthy'` in indicator
- **OpsHealthStrip**: Verify 5 indicators render; verify last item has `col-span-2 md:col-span-1`

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles with updated `OpsHealthResponse` type (must include `sessions`)
- [ ] Backend health endpoint returns `sessions` field
- [ ] Tests pass
- [ ] Skeleton loading state has 5 placeholders
- [ ] `motion-safe:animate-pulse` used on skeletons (not raw `animate-pulse`)

#### Manual Verification:
- [ ] Dashboard shows 5 health indicators including "Sessions"
- [ ] Sessions indicator links to `/settings?tab=security`
- [ ] On mobile (2-col), Sessions card spans full width (no orphan)
- [ ] On desktop (5-col), all indicators are equal width
- [ ] Hover tooltip shows user-impact context
- [ ] When cleanup is unknown/no-data, indicator shows "Scheduled" not "failing"

---

## Testing Strategy

Tests are embedded in each phase above. The preferred approach is TDD — write tests before or alongside implementation.

**Test files to create/modify:**
- `apps/api/src/modules/auth/session-cleanup.processor.spec.ts` (new)
- `apps/api/src/modules/billing/billing.service.spec.ts` (extend)
- `apps/api/src/modules/approvals/approvals.service.spec.ts` (extend)
- `apps/web/src/components/billing/rule-restoration-card.spec.tsx` (new, if component tests exist)

**Key test scenarios:**
1. Session cleanup exits within 5 minutes even with infinite batches; logs ONE message (error XOR info)
2. Billing status update happens before rule restoration in all three handlers
3. Rule restoration failure sets `rulesRestorationFailedAt` and is logged at error level
4. Manual rule restoration writes audit event via `logBillingEvent`
5. Approval notification delivery result is persisted asynchronously without blocking response
6. `failedRecipients` names are stored (not just counts)
7. Resend endpoint rate-limits to 4-hour windows and returns `suppressed: true` with `retryAfter`
8. OpsHealthStrip renders 5 indicators; `'unknown'` maps to `'healthy'`

## Performance Considerations

- Session cleanup: 50 batches max = 500k sessions per run. At 10k per batch, this is bounded and predictable
- Session cleanup Redis write: single SET with 25-hour TTL, non-blocking (`.catch(() => {})`)
- Billing restoration retry: Single endpoint call, no loop — safe
- Approval notification tracking: fire-and-forget `.then()` — does NOT block the approval creation response
- Approval notification resend: Rate-limited to 1 per 4 hours per approval via Redis key
- OpsHealthStrip: 60s polling unchanged, one more field in the response (sessions indicator derived from single Redis GET)
- No new heavy queries introduced — all operations are O(1) or O(rules_per_org)

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | `reEnableDowngradeDisabledRules` already uses `inArray` batch updates inside a transaction — no change |
| QR-002: All queries must have limits | Yes | All new queries use `.limit(1)`. `getCleanupHealth` reads a single Redis key. Approvals resend queries by ID. |
| QR-003: No raw parseInt | No | No integer parsing in this plan |
| QR-004: JSONB typed access | Yes | `notificationStatus` column uses `.$type<T>()` in Drizzle schema definition (no `| null` in type — column nullability handles it) |
| QR-005: Rate limiting fail closed | No | No new rate limiting logic (resend suppression is a notification-spam guard, not a security rate limit) |
| QR-006: Dedup/idempotency TTL | Yes | Resend suppression uses Redis key with 4h EX TTL — properly bounded |
| QR-007: Token validation format | No | No token handling |
| QR-008: Public endpoints rate limited | No | No new public endpoints |
| QR-009: Fire-and-forget error-level | Yes | **Primary fix** — all 12 `log.warn` → `log.error` (lines 99, 204, 227, 301, 417, 450, 474, 498, 627, 649, 670, 806). Brings code into compliance with audit-baseline accepted pattern condition. |
| QR-010: Loops must have timeouts | Yes | **Primary fix** — session cleanup gets `CLEANUP_TIMEOUT_MS` (5 min) AND `MAX_ITERATIONS` (50) guards |
| QR-011: DB commit must not precede fallible side-effects | Yes | **Addressed via saga pattern** — billing status update (safe state) committed first, then rule restoration attempted. If restoration fails, org is in correct state (active) and failure is flagged for retry. This is a valid compensation pattern: the "side-effect" (`reEnableDowngradeDisabledRules`) is itself a DB transaction, not an external call, making ordering + error handling sufficient. |
| QR-012: No hardcoded string literals | Yes | Status values use existing patterns ('active', 'operational'). No new enum-like strings introduced. |
| QR-013: Centralized config | Yes | `CLEANUP_TIMEOUT_MS` and `MAX_ITERATIONS` are module-level constants in the processor file — appropriate for single-use values |
| QR-014: Distinct states | No | No new status fields that could conflate states |
| QR-015: Bulk-load before loop | No | No loop queries added |

## Migration Notes

- Schema migration adds two nullable columns — safe for existing data, no backfill required
- `notificationStatus` on approvals will be `null` for all existing approvals — frontend handles this with "Notification status unknown" + resend button (enables recovery for legacy approvals most likely affected by the old bug)
- `rulesRestorationFailedAt` on organizations will be `null` — meaning no known failure, which is the correct default
- The `OpsHealthResponse` type change and backend session health implementation MUST ship in the same commit — otherwise TypeScript consumers will break on the missing `sessions` field
- Migration order: generate → review → apply via `pnpm --filter @tinyops/db db:migrate`

## References

- Original ticket: GitHub Issue #384
- Quality rules: `docs/context/quality-rules.md` (QR-009, QR-010, QR-011)
- Audit baseline: `docs/context/audit-baseline.md` (tracked as #338, #339, #341)
- Audit baseline accepted pattern: Line 80, 84 — fire-and-forget accepted IF log.error
- Session cleanup processor: `apps/api/src/modules/auth/session-cleanup.processor.ts:14-22`
- Billing service: `apps/api/src/modules/billing/billing.service.ts:294-311, 332-348, 568-583`
- Approvals service: `apps/api/src/modules/approvals/approvals.service.ts:99,204,227,301,417,450,474,498,627,649,670,806`
- OpsHealthStrip: `apps/web/src/components/dashboard/ops-health-strip.tsx`
- AuthHealthIndicator: `apps/web/src/components/settings/auth-health-indicator.tsx`
- BillingStatusContext: `apps/web/src/contexts/billing-status-context.tsx`
- StatusPulse: `apps/web/src/components/ui/status-pulse.tsx`
- usePoll: `apps/web/src/hooks/use-poll.ts`
- GracePeriodCard: `apps/web/src/components/billing/grace-period-card.tsx` (pattern reference)
