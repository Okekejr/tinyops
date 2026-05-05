## AI Context Summary

- **Purpose**: Fix 4 TOCTOU race conditions in billing, PR Health, organizations, and export modules
- **Use When**: Implementing fixes for issue #292
- **Key Components**: billing.service.ts, pr-health.service.ts, organizations.service.ts, export.service.ts, export-card.tsx, alert-card.tsx, snooze-popover.tsx, organization-tab.tsx
- **Critical Dependencies**: BullMQ queue infrastructure, Drizzle ORM, PostgreSQL partial unique indexes, NotificationsModule
- **Common Patterns**: @InjectQueue DI, SQL CASE expressions in onConflictDoUpdate, database constraint catch-and-convert, optimistic UI state transitions
- **Related Files**: Issue #292, packages/db/src/schema/findings.ts, packages/db/src/schema/data-exports.ts, packages/db/src/schema/organizations.ts

# Fix Race Conditions in Critical Paths — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing unit tests for the backend service fixes (Phases 1-4)

## Overview

Issue #292 identifies 4 TOCTOU (time-of-check-time-of-use) race conditions in critical paths. This plan fixes all four in priority order, incorporating findings from the Business Architect, UX Strategist, and Consumer Advocate reviews.

**Total estimated effort: ~2-3 hours**

## Current State Analysis

### Key Discoveries:

1. **Billing Redis** (`billing.service.ts:380-398`): Creates a new IORedis connection and Queue per webhook call. `PaymentFailureProcessor` already exists in NotificationsModule, and `payment-failure-emails` queue is already registered there. BillingModule already imports NotificationsModule. Fix is pure DI wiring.

2. **PR Health Snooze** (`pr-health.service.ts:625-635`): `onConflictDoUpdate` unconditionally sets `status: 'active'` and `snoozedUntil: null`. The `snoozeFinding` method correctly sets status/date, but scans immediately undo it. Frontend removes snoozed findings from state entirely — no snoozed visual state exists.

3. **Org Slug** (`organizations.service.ts:76-102`): Unique constraint already exists at DB level (`.unique()` on schema). Frontend already catches 409 and shows "taken" toast. Service-level `isSlugAvailable` check is the pre-check; the real gap is that the `updateOrg` method doesn't catch the DB constraint violation thrown when the race occurs (it would bubble as 500).

4. **Export** (`export.service.ts:82-124`): Partial unique index `idx_data_exports_active_per_org` already prevents concurrent pending/processing exports. Line 107 catches the constraint violation. `getRateLimitInfo` provides 24h cooldown. The remaining gap is frontend double-click protection and dedup response handling.

## What We're NOT Doing

- Adding distributed locking (Redlock) — DB constraints are sufficient
- Changing the export rate limit window (24h is correct)
- Adding cross-tab BroadcastChannel (nice-to-have, not critical for race fix)
- Adding snooze history/audit trail (future enhancement)
- Adding a circuit breaker for Stripe webhooks (separate concern, out of scope)

## Implementation Approach

Fix in priority order (P0→P3). Each phase is independent and testable. Backend fixes come with corresponding frontend improvements where applicable.

---

## Phase 1: Billing Redis Connection Leak (P0)

### Overview
Replace manual Redis connection creation in `handlePaymentFailed` with injected BullMQ queue. Eliminates connection leak entirely.

### Implementation:

#### 1. Update BillingService to inject the queue
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Add `@InjectQueue('payment-failure-emails')` to constructor, remove manual IORedis/Queue creation

**Current code (lines 380-398):**
```typescript
if (isFirstFailure) {
  let connection: import('ioredis').default | undefined;
  let queue: Queue | undefined;
  try {
    const IORedis = (await import('ioredis')).default;
    connection = new IORedis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
      maxRetriesPerRequest: null,
    });
    queue = new Queue('payment-failure-emails', { connection });
    await queue.add('day3', { orgId: org.id, emailType: 'day3' }, { delay: 3 * 86400000 });
    await queue.add('day7', { orgId: org.id, emailType: 'day7' }, { delay: 7 * 86400000 });
    await queue.add('day12', { orgId: org.id, emailType: 'day12' }, { delay: 12 * 86400000 });
  } catch (error) {
    log.warn({ error: String(error) }, 'Failed to schedule billing reminder emails');
  } finally {
    await queue?.close().catch((error) => log.warn({ error: String(error) }, 'Failed to close billing email queue'));
    await connection?.quit().catch((error) => log.warn({ error: String(error) }, 'Failed to close billing Redis connection'));
  }
}
```

**Replace with:**
```typescript
if (isFirstFailure) {
  try {
    await this.paymentFailureQueue.add(
      'day3',
      { orgId: org.id, emailType: 'day3' },
      { delay: 3 * 86400000, removeOnComplete: { count: 10 }, removeOnFail: { count: 5 }, jobId: `${org.id}-day3` },
    );
    await this.paymentFailureQueue.add(
      'day7',
      { orgId: org.id, emailType: 'day7' },
      { delay: 7 * 86400000, removeOnComplete: { count: 10 }, removeOnFail: { count: 5 }, jobId: `${org.id}-day7` },
    );
    await this.paymentFailureQueue.add(
      'day12',
      { orgId: org.id, emailType: 'day12' },
      { delay: 12 * 86400000, removeOnComplete: { count: 10 }, removeOnFail: { count: 5 }, jobId: `${org.id}-day12` },
    );
  } catch (error) {
    log.warn({ error: String(error) }, 'Failed to schedule billing reminder emails');
  }
}
```

**Why `jobId`:** Stripe retries failed webhooks multiple times. Without a `jobId`, each retry would add duplicate day3/day7/day12 jobs. BullMQ treats `jobId` as an idempotency key — if a job with the same ID already exists (in any non-terminal state), the add is a no-op. This prevents duplicate reminder emails even under Stripe retry storms.

**Why `removeOnComplete: { count: 10 }` (not `true`):** Matches the codebase convention (see `email-queue.service.ts`, `usage-limit.scheduler.ts`). Keeps recent completed jobs for debugging visibility while freeing the `jobId` for reuse.

**Why `removeOnFail: { count: 5 }`:** If a job fails permanently, the `jobId` is freed after removal, allowing a future payment failure cycle to re-schedule reminders. Without this, a failed job blocks the ID permanently and the user never receives reminders.

**Constructor change:**
```typescript
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

constructor(
  @InjectQueue('payment-failure-emails') private readonly paymentFailureQueue: Queue,
  // ... existing dependencies
) {}
```

#### 2. Register queue in BillingModule
**File**: `apps/api/src/modules/billing/billing.module.ts`
**Changes**: Add BullModule.registerQueue for payment-failure-emails

```typescript
import { BullModule } from '@nestjs/bullmq';

@Module({
  imports: [
    BullModule.registerQueue({ name: 'payment-failure-emails' }),
    NotificationsModule,
  ],
  controllers: [BillingController],
  providers: [BillingService, StripeWebhookService],
  exports: [BillingService],
})
export class BillingModule {}
```

#### 3. Remove unused imports
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Remove `import { Queue } from 'bullmq'` if only used for the type (check if still needed for the `@InjectQueue` return type — it is, keep it). Remove any `import('ioredis')` type references that are no longer used.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `billing.service.spec.ts`: Mock `@InjectQueue` and verify `paymentFailureQueue.add()` is called with correct job names, data, and delays when `isFirstFailure` is true
- Verify queue is NOT called when `isFirstFailure` is false
- Verify error in queue.add is caught and logged (doesn't throw)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api build` succeeds (no type errors)
- [ ] `pnpm --filter @tinyops/api lint` passes
- [ ] No `new IORedis` or manual Queue instantiation in billing.service.ts

#### Manual Verification:
- [ ] Trigger payment failure webhook via Stripe CLI test → reminder jobs appear in BullMQ dashboard
- [ ] No new Redis connections created per webhook (check Redis `CLIENT LIST`)
- [ ] Sending the same webhook twice → no duplicate jobs (jobId idempotency prevents it)

---

## Phase 2: PR Health Snooze Data Loss (P1)

### Overview
Preserve active snooze state during scan upserts. Add snoozed findings visual state in the frontend.

### Implementation:

#### 1. Fix the onConflictDoUpdate to respect active snoozes
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Use SQL CASE expression in the upsert's `set` clause (around line 625-635)

**Current code:**
```typescript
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
})
```

**Replace with:**
```typescript
.onConflictDoUpdate({
  target: [findings.orgId, findings.repo, findings.prNumber, findings.rule],
  set: {
    lastSeenAt: now,
    detail: f.detail,
    value: f.value,
    // Preserve user-applied statuses (snoozed with future expiry, dismissed)
    status: sql`CASE
      WHEN ${findings.status} = 'snoozed' AND ${findings.snoozedUntil} > NOW()
      THEN ${findings.status}
      WHEN ${findings.status} = 'dismissed'
      THEN ${findings.status}
      ELSE 'active'
    END`,
    snoozedUntil: sql`CASE
      WHEN ${findings.status} = 'snoozed' AND ${findings.snoozedUntil} > NOW()
      THEN ${findings.snoozedUntil}
      ELSE NULL
    END`,
    resolvedAt: null,
  },
})
```

**Logic:**
- If the finding is currently snoozed with a future expiration, preserve both `status` and `snoozedUntil`.
- If the finding was dismissed by the user, preserve that status (user intent takes precedence over automated scans).
- Otherwise, reset to active as before. Expired snoozes (past date) are correctly cleared.
- Note: In PostgreSQL's `ON CONFLICT DO UPDATE SET`, `${findings.status}` references the existing row's value (the target table), not the proposed insert value (`EXCLUDED`). This is the desired behavior.

#### 1b. Add expired snooze cleanup after resolve query
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: After the existing resolve query (which marks unseen active findings as resolved), add a cleanup step for expired snoozes that are no longer detected.

```typescript
// After the existing resolve query (line ~645):
// Clean up expired snoozes that were not re-detected in this scan
await db
  .update(findings)
  .set({ status: 'resolved', resolvedAt: now, snoozedUntil: null })
  .where(
    and(
      eq(findings.orgId, orgId),
      eq(findings.repo, repo),
      eq(findings.status, 'snoozed'),
      lt(findings.snoozedUntil, now),
    ),
  );
```

**Why:** Without this, a snoozed finding whose snooze expires AND is no longer detected by scans would remain in 'snoozed' status forever (orphaned). This cleanup resolves them.

#### 2. Add endpoint to fetch snoozed findings count
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: First, add `gt` to the existing drizzle-orm import (line 3):
```typescript
import { eq, and, lt, gt, max, isNotNull, sql } from 'drizzle-orm';
```

Then add method to get snoozed findings for an org:

```typescript
async getSnoozedFindings(orgId: string) {
  const db = getDb();
  return db
    .select()
    .from(findings)
    .where(
      and(
        eq(findings.orgId, orgId),
        eq(findings.status, 'snoozed'),
        gt(findings.snoozedUntil, new Date()),
      ),
    )
    .orderBy(findings.snoozedUntil);
}
```

#### 3. Add controller endpoint for snoozed findings
**File**: `apps/api/src/modules/pr-health/pr-health.controller.ts`
**Changes**: Add GET endpoint for snoozed findings

```typescript
@Get('findings/snoozed')
@UseGuards(RoleFreshnessGuard, RolesGuard)
@Roles('owner', 'admin', 'member')
async getSnoozedFindings(@Req() req: AuthenticatedRequest) {
  return this.prHealthService.getSnoozedFindings(req.user.orgId);
}
```

#### 4. Add wake (un-snooze) endpoint
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Add method to wake a snoozed finding early

```typescript
async wakeFinding(orgId: string, findingId: string) {
  const db = getDb();
  await db
    .update(findings)
    .set({ status: 'active', snoozedUntil: null })
    .where(and(eq(findings.id, findingId), eq(findings.orgId, orgId)));
}
```

**File**: `apps/api/src/modules/pr-health/pr-health.controller.ts`
**Changes**: Add POST endpoint

```typescript
@Post('findings/:id/wake')
@UseGuards(RoleFreshnessGuard, RolesGuard)
@Roles('owner', 'admin')
@Audit({ action: 'pr-health.finding_woken', resourceType: 'finding' })
async wake(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
  await this.prHealthService.wakeFinding(req.user.orgId, id);
  return { success: true };
}
```

#### 5. Update shared Finding type to include snoozedUntil
**File**: `packages/shared/src/types/pr-health.ts`
**Changes**: Add `snoozedUntil` to the Finding interface so the frontend can access it without TypeScript errors.

```typescript
export interface Finding {
  // ... existing fields ...
  snoozedUntil?: string | null;
}
```

**Why:** The frontend code references `f.snoozedUntil` in the AlertCard snoozed badge and the handleWake handler. Without this type update, the build will fail.

#### 6. Add API client methods
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add snoozed findings fetch and wake methods

```typescript
getSnoozedFindings: () =>
  request<Finding[]>('/api/pr-health/findings/snoozed'),
wakeFinding: (id: string) =>
  request<{ success: boolean }>(`/api/pr-health/findings/${id}/wake`, { method: 'POST' }),
```

#### 7. Update snooze confirmation toast with trust language
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
**Changes**: Update the success toast in `handleSnooze`

**Current:**
```typescript
toast.success(finding ? `PR #${finding.prNumber} snoozed for ${days}d` : `Snoozed for ${days}d`);
```

**Replace with:**
```typescript
const until = new Date(Date.now() + days * 86400000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
toast.success(
  finding
    ? `PR #${finding.prNumber} snoozed until ${until}. It won't come back until then.`
    : `Snoozed until ${until}. It won't come back until then.`,
);
```

**Why this wording:** The original "won't reappear even if scans re-detect it" assumes users know what scans are. "It won't come back until then" is shorter, clearer, and conveys the same trust signal without introducing jargon. The reassurance is included in BOTH branches (with or without PR number) to ensure consistent trust messaging regardless of which path executes.

**Also add aria announcement in the snooze handler's success path:**
```typescript
setAriaAnnouncement(`Finding snoozed until ${until}`);
setTimeout(() => setAriaAnnouncement(''), 3000);
```

#### 8. Add snoozed findings section to PR Health page
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`

**Required import additions (at top of file):**
```typescript
// Add to the framer-motion import (line 5):
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';

// Add to the lucide-react import (line 6 or 38):
import { Moon, ChevronDown, Loader2, ShieldCheck, ... } from 'lucide-react';
```

**Changes**: Fetch snoozed findings and render a collapsible section

Add state and fetch:
```typescript
const [snoozedFindings, setSnoozedFindings] = useState<Finding[]>([]);
const [ariaAnnouncement, setAriaAnnouncement] = useState('');
const [showSnoozed, setShowSnoozed] = useState(() => {
  if (typeof window !== 'undefined') return localStorage.getItem('tinyops-show-snoozed') === 'true';
  return false;
});

// Inside the existing loadData() function (alongside getPrHealthFindings):
// NOTE: getPrHealthFindings requires a repo argument — preserve existing signature
const [activeData, snoozedData] = await Promise.all([
  apiClient.getPrHealthFindings(status.repo),
  apiClient.getSnoozedFindings().catch(() => [] as Finding[]),
]);
setFindings(activeData);
setSnoozedFindings(snoozedData);
```

**Also update `handleRefresh` and `handleSwitchComplete`:** Both functions re-fetch findings after a scan/switch. Add `getSnoozedFindings` to their `Promise.all` calls and update `setSnoozedFindings` so the snoozed section doesn't show stale data after manual refresh or repo switch.

**Why `catch(() => [])`:** If the snoozed endpoint fails (network issue, cold start), it must not prevent active findings from displaying. The snoozed section is supplementary — graceful degradation to empty is acceptable.

Add UI section after active findings list:
```typescript
{snoozedFindings.length > 0 && (
  <div className="mt-4">
    <button
      onClick={() => {
        const next = !showSnoozed;
        setShowSnoozed(next);
        localStorage.setItem('tinyops-show-snoozed', String(next));
      }}
      className="flex items-center gap-2 text-sm text-content-secondary hover:text-content-primary transition-colors"
    >
      <Moon className="h-3.5 w-3.5" />
      <span>{snoozedFindings.length} snoozed</span>
      <ChevronDown className={cn("h-3 w-3 transition-transform", showSnoozed && "rotate-180")} />
    </button>
    <AnimatePresence>
      {showSnoozed && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: 0 }}
          className="mt-3 space-y-2 overflow-hidden"
        >
          {snoozedFindings.map((f, i) => (
            <AlertCard
              key={f.id}
              finding={f}
              index={i}
              onWake={canManagePacks ? handleWake : undefined}
              pending={pendingIds.has(f.id ?? '')}
              snoozed
            />
          ))}
        </motion.div>
      )}
    </AnimatePresence>
  </div>
)}
```

**Accessibility notes:**
1. Do NOT use `opacity-50` on the snoozed container. It halves the contrast of all text (dropping `text-content-tertiary` below WCAG AA 4.5:1 threshold) and signals "disabled" to users despite containing interactive Restore buttons. Instead, differentiation is achieved through:
   - A subtle `bg-surface-secondary/30` background tint on each snoozed `AlertCard` (via `snoozed` prop)
   - The Moon icon + "Resumes [date]" badge as the visual signal

2. Add `useReducedMotion` support for the animation (import from `framer-motion`):
   ```typescript
   import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
   const shouldReduceMotion = useReducedMotion();
   // In the motion.div:
   <motion.div
     initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
     animate={shouldReduceMotion ? { opacity: 1 } : { opacity: 1, height: 'auto' }}
     exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
     className="mt-3 space-y-2 overflow-hidden"
   >
   ```
   This skips the height animation for users with `prefers-reduced-motion: reduce`, consistent with the pattern used in `export-card.tsx` and other components.

3. Add `aria-expanded` to the toggle button and `aria-live` for screen readers:
   ```typescript
   <button
     onClick={...}
     aria-expanded={showSnoozed}
     aria-controls="snoozed-findings-list"
     className="..."
   >
   ```
   And on the animated container: `id="snoozed-findings-list" role="region" aria-label="Snoozed findings"`

4. Add a visually-hidden `aria-live="polite"` region that announces state transitions:
   ```typescript
   <span className="sr-only" aria-live="polite" aria-atomic="true">
     {ariaAnnouncement}
   </span>
   ```
   Set `ariaAnnouncement` to strings like "Finding restored to active alerts" or "Finding snoozed until May 12" after snooze/restore actions. Clear after 3 seconds to avoid repeated announcements.

#### 9. Add wake handler to PR Health page
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`

```typescript
const handleWake = async (findingId: string) => {
  if (pendingIds.has(findingId)) return;
  // Capture the finding BEFORE async work to avoid stale closure if multiple wakes fire quickly
  const woken = snoozedFindings.find((f) => f.id === findingId);
  setPendingIds((prev) => new Set(prev).add(findingId));
  try {
    await apiClient.wakeFinding(findingId);
    setSnoozedFindings((prev) => prev.filter((f) => f.id !== findingId));
    if (woken) setFindings((prev) => [...prev, { ...woken, status: 'active', snoozedUntil: null }]);
    toast.success('Moved back to active alerts');
    setAriaAnnouncement('Finding restored to active alerts');
    setTimeout(() => setAriaAnnouncement(''), 3000);
  } catch (e) {
    showErrorToast(e, { onRetry: () => handleWake(findingId) });
  } finally {
    setPendingIds((prev) => { const next = new Set(prev); next.delete(findingId); return next; });
  }
};
```

**Why capture before async:** If `handleWake` is called rapidly for multiple findings, `snoozedFindings` may be stale by the time the `await` resolves. Capturing `woken` synchronously before the API call ensures correct data regardless of React's batching behavior.

#### 10. Update empty state to be context-aware
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
**Changes**: When active findings are empty but snoozed findings exist, show a neutral message instead of the misleading "your repo is healthy!" victory state.

```typescript
{findings.length === 0 ? (
  <div className="text-center py-8">
    <ShieldCheck className="h-8 w-8 text-success mx-auto mb-2" />
    <p className="text-sm text-content-secondary">
      {snoozedFindings.length > 0
        ? 'No active alerts right now'
        : 'No open PRs — your repo is healthy!'}
    </p>
    <p className="text-xs text-content-tertiary">
      {snoozedFindings.length > 0
        ? `${snoozedFindings.length} finding${snoozedFindings.length > 1 ? 's' : ''} snoozed`
        : "We'll notify you when a new PR needs attention."}
    </p>
  </div>
) : ( /* active findings list */ )}
```

**Why:** If all findings are snoozed, showing "your repo is healthy!" is misleading. The repo isn't healthy — alerts exist but are silenced. "No active alerts right now" + snoozed count is honest and avoids false confidence.

#### 11. Update AlertCard to show snoozed state and Restore button

**Required import additions for `alert-card.tsx`:**
```typescript
// Add to the lucide-react import (line 4):
import { AlertTriangle, ExternalLink, Moon, RotateCcw, Loader2 } from 'lucide-react';
```
**File**: `apps/web/src/components/pr-health/alert-card.tsx`
**Changes**: Add snoozed visual treatment and wake button

Add to interface:
```typescript
interface AlertCardProps {
  finding: Finding;
  index: number;
  onSnooze?: (findingId: string, days: number) => void;
  onDismiss?: (findingId: string) => void;
  onWake?: (findingId: string) => void;
  snoozed?: boolean;
  pending?: boolean;
}
```

**Add `aria-label` to action buttons** for screen reader context:
```typescript
// On Snooze popover trigger:
aria-label={`Snooze finding for PR #${f.prNumber}`}
// On Dismiss button:
aria-label={`Dismiss finding for PR #${f.prNumber}`}
// On Restore button:
aria-label={`Restore finding for PR #${f.prNumber} to active alerts`}
```

**Also remove the `stale_pr` gate on the snooze button.** The existing code (alert-card.tsx line 60) restricts snooze to `f.rule === 'stale_pr'` only. Since the backend `snoozeFinding` API already accepts any finding ID, this restriction is purely frontend. Remove it so users can snooze any finding type (large_pr, slow_review, friday_merge, etc.):

```typescript
// Before (line 60):
{onSnooze && f.rule === 'stale_pr' && f.id && ( <SnoozePopover ... /> )}

// After:
{onSnooze && f.id && ( <SnoozePopover ... /> )}
```

**Why:** The plan invests significant effort in snooze infrastructure (CASE preservation, snoozed section, restore flow). Gating it to one rule type limits the return on investment and confuses users who see Snooze on some cards but not others with no explanation.

Add snoozed state rendering:
```typescript
// Inside the card, show snoozed badge when status is 'snoozed'
{f.status === 'snoozed' && f.snoozedUntil && (
  <div className="flex items-center gap-1.5 text-2xs text-content-tertiary">
    <Moon className="h-3 w-3" />
    <span>Resumes {new Date(f.snoozedUntil).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>
  </div>
)}

// Show Restore button instead of Snooze for snoozed findings
{onWake && f.status === 'snoozed' && f.id && (
  <button
    onClick={() => onWake(f.id!)}
    disabled={pending}
    className="text-xs px-2.5 py-1 rounded-md bg-surface-secondary hover:bg-surface-tertiary text-content-secondary transition-colors flex items-center gap-1.5 focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none"
  >
    <RotateCcw className="h-3 w-3" />
    Restore
  </button>
)}
```

**Why "Restore" over "Wake":** "Wake" is metaphorical and unclear. "Restore" maps intuitively to "bring back to active list" and pairs well with the existing "Dismiss" action vocabulary. The `RotateCcw` icon reinforces the undo-like nature. Button is `text-xs` (not `text-2xs`) for better discoverability and includes a focus ring for keyboard accessibility.

**Restore button shows a spinner during pending state:**
```typescript
{onWake && f.status === 'snoozed' && f.id && (
  <button
    onClick={() => onWake(f.id!)}
    disabled={pending}
    className="text-xs px-2.5 py-1 rounded-md bg-surface-secondary hover:bg-surface-tertiary text-content-secondary transition-colors flex items-center gap-1.5 focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none"
  >
    {pending ? <Loader2 className="h-3 w-3 animate-spin" /> : <RotateCcw className="h-3 w-3" />}
    Restore
  </button>
)}
```

**Fix pending state accessibility (applies to ALL AlertCard action states):**

The existing AlertCard (line 28) uses `pending && "opacity-50 pointer-events-none"`. This halves contrast below WCAG AA — the same issue we fixed for the snoozed container. Replace globally in the AlertCard:

```typescript
// Before:
pending && "opacity-50 pointer-events-none"

// After:
pending && "pointer-events-none saturate-50"
```

**Why `saturate-50`:** Reduces color intensity without affecting text contrast ratios. Combined with `pointer-events-none`, it visually signals "in-flight" without breaking accessibility. This is consistent with the plan's reasoning for removing opacity-50 on snoozed cards.

When rendering with the `snoozed` prop, the AlertCard adds a subtle background tint to its existing list-item structure (NOT a new card shape — preserve the existing `border-b` separator layout):
```typescript
// At the motion.div container level (existing class at line 22-28):
<motion.div className={cn(
  "flex items-start gap-3 py-3 border-b border-edge last:border-0",
  pending && "pointer-events-none saturate-50",
  snoozed && "bg-surface-secondary/30 rounded-md px-2 -mx-2"
)}>
```
The `px-2 -mx-2` creates visual padding for the tinted background without affecting the outer layout alignment.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `pr-health.service.spec.ts`: Verify upsert preserves `snoozedUntil` when status is 'snoozed' and date is future
- Verify upsert preserves `dismissed` status when finding is re-detected
- Verify upsert clears expired snoozes (past date)
- Verify expired snooze cleanup resolves orphaned findings
- Verify `wakeFinding` sets status to 'active' and clears `snoozedUntil`
- Verify `getSnoozedFindings` only returns findings with future `snoozedUntil`

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api build` succeeds
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] `pnpm --filter @tinyops/api lint` and `pnpm --filter @tinyops/web lint` pass
- [ ] No unconditional `snoozedUntil: null` in the upsert logic

#### Manual Verification:
- [ ] Snooze a finding → trigger rescan → finding remains snoozed in DB
- [ ] Dismiss a finding → trigger rescan → finding remains dismissed
- [ ] Snoozed findings appear in collapsed section with resume date and subtle background tint
- [ ] "Restore" button un-snoozes and moves finding back to active list
- [ ] Restore failure shows error toast with retry action
- [ ] Snooze toast shows "It won't come back until then."
- [ ] Expired snoozes are correctly resolved on next scan
- [ ] When all active findings are snoozed, empty state says "No active alerts right now" (not "healthy")
- [ ] Snoozed section expansion persists across page navigations (localStorage)
- [ ] Snooze button is available on all finding types (not just stale_pr)
- [ ] Snoozed section animates in/out (Framer Motion)

---

## Phase 3: Org Slug Duplication (P2)

### Overview
Catch the database unique constraint violation in `updateOrg` and return a proper 409 with an alternative suggestion. The unique constraint already exists at the DB level — the gap is that the service doesn't handle the constraint error gracefully when the race occurs.

### Implementation:

#### 1. Catch constraint violation in updateOrg
**File**: `apps/api/src/modules/organizations/organizations.service.ts`
**Changes**: Wrap the update query in try/catch for unique violation

**Current code (lines 76-102):**
```typescript
async updateOrg(orgId: string, data: { name?: string; slug?: string; timezone?: string }) {
  const db = getDb();

  if (data.slug) {
    const available = await this.isSlugAvailable(data.slug, orgId);
    if (!available) {
      throw new AppException({
        code: 'CONFLICT',
        message: 'This slug is already in use',
        status: HttpStatus.CONFLICT,
      });
    }
  }

  const setValues: Record<string, unknown> = { updatedAt: new Date() };
  if (data.name !== undefined) setValues.name = data.name;
  if (data.slug !== undefined) setValues.slug = data.slug;
  if (data.timezone !== undefined) setValues.timezone = data.timezone;

  const [updated] = await db
    .update(organizations)
    .set(setValues)
    .where(eq(organizations.id, orgId))
    .returning();

  return updated;
}
```

**Replace with:**
```typescript
async updateOrg(orgId: string, data: { name?: string; slug?: string; timezone?: string }) {
  const db = getDb();

  if (data.slug) {
    const available = await this.isSlugAvailable(data.slug, orgId);
    if (!available) {
      throw new AppException({
        code: 'CONFLICT',
        message: 'This slug is already in use',
        status: HttpStatus.CONFLICT,
      });
    }
  }

  const setValues: Record<string, unknown> = { updatedAt: new Date() };
  if (data.name !== undefined) setValues.name = data.name;
  if (data.slug !== undefined) setValues.slug = data.slug;
  if (data.timezone !== undefined) setValues.timezone = data.timezone;

  try {
    const [updated] = await db
      .update(organizations)
      .set(setValues)
      .where(eq(organizations.id, orgId))
      .returning();

    return updated;
  } catch (err) {
    if (err instanceof Error && err.message.includes('organizations_slug_unique')) {
      throw new AppException({
        code: 'CONFLICT',
        message: 'This slug was just claimed by another organization',
        status: HttpStatus.CONFLICT,
      });
    }
    throw err;
  }
}
```

#### 2. Verify the frontend 409 handling is complete
**File**: `apps/web/src/components/settings/organization-tab.tsx`
**Changes**: The frontend already handles 409 well (sets `slugStatus('taken')` and shows toast). Verify and enhance the toast message for the race condition case.

**Current error handling (lines 181-190):**
```typescript
catch (e: unknown) {
  if (e instanceof Error && 'status' in e && (e as { status: number }).status === 409) {
    setSlugStatus('taken');
    toast.error('This slug was just taken by another organization. Try a different one.');
  } else {
    showErrorToast(e);
  }
}
```

This is already good. Enhance to show both the safe state AND an action prompt:

```typescript
catch (e: unknown) {
  if (e instanceof Error && 'status' in e && (e as { status: number }).status === 409) {
    setSlugStatus('taken');
    toast.error(`This URL was just claimed. Your workspace is still at ${initialSlug}. Try a different one.`);
  } else {
    showErrorToast(e);
  }
}
```

**Why both:** "Your workspace is still at X" reassures the user nothing broke. "Try a different one" tells them what to do next. The input retains their typed value (existing behavior) so they can immediately modify it. (`initialSlug` is the component's existing state variable, set from the org's current slug on mount and updated only on successful save.)

#### 3. Verify unique constraint name in schema
**File**: `packages/db/src/schema/organizations.ts`
**Changes**: None needed — confirm the constraint exists. Drizzle auto-generates constraint name as `organizations_slug_unique` from `.unique()`.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `organizations.service.spec.ts`: Verify that when the DB throws a unique violation containing 'organizations_slug_unique', the service throws AppException with status 409
- Verify non-unique-violation errors are re-thrown as-is
- Verify the pre-check still works for the non-race-condition case

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api build` succeeds
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] Lint passes for both packages

#### Manual Verification:
- [ ] Simulate race: two simultaneous slug updates → one succeeds, other gets 409 with clear message
- [ ] Frontend shows "Your workspace is still at [old-slug]" toast on conflict
- [ ] No 500 errors visible to user on slug conflict

---

## Phase 4: Export Rate Limit Hardening (P3)

### Overview
The export already has strong protection (partial unique index + constraint catch). Harden the frontend to prevent double-clicks and handle dedup gracefully.

### Implementation:

#### 1. Return existing export on constraint violation instead of error
**File**: `apps/api/src/modules/export/export.service.ts`
**Changes**: When catching `idx_data_exports_active_per_org` violation, find and return the existing active export

**Current code (line 107 area):**
```typescript
if (err instanceof Error && err.message.includes('idx_data_exports_active_per_org')) {
  throw new AppException({
    code: 'RATE_LIMITED',
    message: 'An export is already in progress for this organization',
    status: HttpStatus.TOO_MANY_REQUESTS,
    recoverable: true,
  });
}
```

**Replace with:**
```typescript
if (err instanceof Error && err.message.includes('idx_data_exports_active_per_org')) {
  const [existing] = await db
    .select()
    .from(dataExports)
    .where(
      and(
        eq(dataExports.orgId, orgId),
        inArray(dataExports.status, ['pending', 'processing']),
      ),
    )
    .limit(1);

  if (existing) {
    return { exportId: existing.id, status: existing.status, deduplicated: true };
  }

  throw new AppException({
    code: 'RATE_LIMITED',
    message: 'An export is already in progress for this organization',
    status: HttpStatus.TOO_MANY_REQUESTS,
    recoverable: true,
  });
}
```

**Note:** Update the method's return type annotation to include the optional flag:
```typescript
async requestExport(...): Promise<{ exportId: string; status: string; deduplicated?: boolean }>
```
The frontend type in `api-client.ts` should also be updated to `request<{ exportId: string; status: string; deduplicated?: boolean }>` so the field is accessible if needed for logging/analytics. The fallback throw handles the narrow race where the existing export completed between constraint violation and the SELECT query.

#### 2. Handle dedup response in controller
**File**: `apps/api/src/modules/export/export.controller.ts`
**Changes**: The controller passes through the service response directly. Since the return shape now matches (`{ exportId, status }`) regardless of dedup, no controller changes are needed. The HTTP status will be 201 (NestJS POST default) — semantically imperfect for dedup, but the frontend does not inspect status codes for this endpoint. The `deduplicated` field is informational only.

#### 3. Frontend: Immediate button disable on click with submitting sub-state
**File**: `apps/web/src/components/settings/export-card.tsx`
**Changes**: Add a `'submitting'` state to the state machine. This prevents double-clicks while avoiding a fake `exportId` that could break cancel/polling.

**Add ref for timeout cleanup and useEffect for unmount safety:**
```typescript
const submittingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
useEffect(() => () => { if (submittingTimeoutRef.current) clearTimeout(submittingTimeoutRef.current); }, []);
```

**Add to type definition:**
```typescript
type ExportCardState =
  | { status: 'loading' }
  | { status: 'idle' }
  | { status: 'selecting' }
  | { status: 'submitting' }  // ← NEW: button disabled, spinner shown, no cancel available
  | { status: 'processing'; exportId: string; progress: number; currentStep: string | null; startedAt: number }
  | { status: 'ready'; exportId: string; fileName: string; fileSize: number; expiresAt: string }
  | { status: 'rate-limited'; nextAvailableAt: string }
  | { status: 'failed'; error: string };
```

**Change the export handler (use existing error handling patterns, not undefined helpers):**
```typescript
async function handleStartExport(includes: string[]) {
  // Immediately disable button — no exportId yet, no polling, no cancel
  setState({ status: 'submitting' });

  // Timeout: if API doesn't respond within 15s, show failure with retry option
  // Store in ref to clear on unmount (see useEffect cleanup below)
  const timeout = setTimeout(() => {
    setState({ status: 'failed', error: 'Request timed out. Please try again.' });
  }, 15000);
  submittingTimeoutRef.current = timeout;

  try {
    const result = await apiClient.requestExport(includes);
    clearTimeout(timeout);
    // Transition to processing with real export ID, start polling
    setState({ status: 'processing', exportId: result.exportId, progress: 0, currentStep: null, startedAt: Date.now() });
    startPolling(result.exportId);
  } catch (err) {
    clearTimeout(timeout);
    // Match existing error handling pattern from current export-card.tsx
    const message = err instanceof Error ? err.message : '';
    if (message.includes('RATE_LIMITED') || message.includes('rate')) {
      loadInitialState(); // Re-fetches rate limit info and history
    } else {
      setState({ status: 'failed', error: err instanceof Error ? err.message : 'Failed to start export' });
    }
  }
}
```

**Why these choices:**
- Uses the same `message.includes('RATE_LIMITED')` pattern already in `export-card.tsx` (not undefined helpers)
- Adds a 15s timeout so users aren't stranded if the network drops silently during `'submitting'`
- `loadInitialState()` (existing function) handles re-fetching rate limit state on 429

**Render the submitting state** (in the component body, treat like processing but without cancel):
```typescript
{state.status === 'submitting' && (
  <div className="flex items-center gap-2 text-sm text-content-secondary">
    <Loader2 className="h-4 w-4 animate-spin" />
    <span>Requesting export...</span>
  </div>
)}
```

**Why:** Using `exportId: 'pending'` as a placeholder would break `handleCancel` (which sends the ID to the API) and could trigger polling with an invalid ID if any `useEffect` watches the `processing` state. A distinct `'submitting'` state avoids both issues while giving immediate UI feedback.

**Also:** Ensure the dialog's "Generate Export" button is disabled during submitting state to prevent re-clicks during the brief window before the dialog closes:
```typescript
<Button
  onClick={() => handleStartExport(Array.from(selected))}
  disabled={selected.size === 0 || previewLoading || state.status === 'submitting'}
>
  {state.status === 'submitting' ? 'Requesting...' : 'Generate Export'}
</Button>
```

#### 4. Add "Last exported" timestamp
**File**: `apps/web/src/components/settings/export-card.tsx`
**Changes**: Show last export time near the export button when in idle state. Use the project's existing `formatRelative` utility (from `@/lib/format-time`), NOT `date-fns` which is not a project dependency.

```typescript
import { formatRelative } from '@/lib/format-time';

// In the idle state render:
{state.status === 'idle' && lastExportedAt && (
  <p className="text-2xs text-content-tertiary mt-1">
    Last exported {formatRelative(new Date(lastExportedAt))}
  </p>
)}
```

The `lastExportedAt` is derived from the existing export history fetch that already runs on mount. Add state and derive from history:

```typescript
const [lastExportedAt, setLastExportedAt] = useState<string | null>(null);

// Inside loadInitialState (existing function), after fetching history:
const readyExports = history.exports.filter((e) => e.status === 'ready');
if (readyExports.length > 0) {
  setLastExportedAt(readyExports[0].completedAt);
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `export.service.spec.ts`: Verify constraint violation returns existing export with `deduplicated: true` instead of throwing
- Verify normal rate limit check still works

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api build` succeeds
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] Lint passes

#### Manual Verification:
- [ ] Double-click export button → only one export created, UI shows "Requesting export..." immediately
- [ ] Cancel button not available during submitting state (only after real export ID received)
- [ ] "Last exported" timestamp visible after export completes (uses project's formatRelative utility)
- [ ] Concurrent requests from multiple tabs → second request silently picks up existing export
- [ ] Rate-limited state still works correctly when 24h cooldown is active

---

## Testing Strategy

Tests are integrated into each phase above. The preferred approach is TDD:
- Write tests for the backend fix logic before or alongside implementation
- Each phase's tests verify the specific race condition is resolved
- Use the `manage-tests` skill (planning mode) when implementing test files

Key test scenarios across all phases:
1. **Concurrency simulation**: Use parallel async calls in tests to verify race conditions are handled
2. **Constraint violation handling**: Mock DB errors to verify correct catch-and-convert behavior
3. **State preservation**: Verify that existing user state (snoozes, slugs) is not lost during concurrent operations

## Performance Considerations

- **Phase 1**: Eliminating per-webhook Redis connections removes O(n) connection overhead during payment failure storms
- **Phase 2**: SQL CASE in onConflictDoUpdate adds negligible overhead (evaluated at DB level, no extra query)
- **Phase 3**: Try/catch on the update path adds no overhead on the happy path (exceptions are exceptional)
- **Phase 4**: Returning existing export avoids creating orphaned records

## Migration Notes

- **No database migrations required** — all constraints already exist at the schema level
- Phase 2's SQL CASE operates on existing columns
- Phase 3 relies on the existing `organizations_slug_unique` constraint
- Phase 4 relies on the existing `idx_data_exports_active_per_org` partial unique index

## References

- Original issue: GitHub #292
- Billing module: `apps/api/src/modules/billing/billing.service.ts`
- PR Health module: `apps/api/src/modules/pr-health/pr-health.service.ts`
- Organizations module: `apps/api/src/modules/organizations/organizations.service.ts`
- Export module: `apps/api/src/modules/export/export.service.ts`
- NotificationsModule queue registration: `apps/api/src/modules/notifications/notifications.module.ts`
- Findings schema: `packages/db/src/schema/findings.ts`
- Export schema: `packages/db/src/schema/data-exports.ts`
- Organizations schema: `packages/db/src/schema/organizations.ts`
