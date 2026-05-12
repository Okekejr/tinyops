## AI Context Summary

- **Purpose**: Fix silent failure states by adding notifications, fallbacks, timeouts, observability, and UX for critical failure paths
- **Use When**: Implementing issue #389 — missing user notifications and observability for critical failures
- **Key Components**: BillingService, ExecutionsService, IntegrationsService, PrHealthService, NotificationTriggerProcessor, worker-main.ts, frontend notification center, billing UI, observability dashboard
- **Critical Dependencies**: NotificationsService, BullMQ queues, RecipientResolver, PLAN_PRICING constant, integrations health transitions schema
- **Common Patterns**: BullMQ queue + processor, @Cron decorator scheduling, NotificationsService.notify(), Promise.race timeout, fire-and-forget with .catch(log.error)
- **Related Files**: docs/context/quality-rules.md, docs/context/audit-baseline.md, .context/issue-389-reviews.md

# Critical Failure Notifications & Observability — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 1-6

## Overview

Issue #389 identifies six critical failure paths where users receive no notification or the system silently degrades. This plan addresses all six backend fixes plus full frontend UX enhancements from the business, UX, and consumer reviews. Nothing is deferred.

## Current State Analysis

### Key Discoveries:

- `billing.service.ts:568-570` — Dunning queue scheduling wrapped in try-catch that logs at WARN level (violates QR-009). If BullMQ is unavailable, day 3/7/12 reminders silently vanish.
- `billing.service.ts:722` — `PLAN_PRICING[org.plan] ?? 19` hardcodes fallback. If a new plan is added without updating the map, emails show wrong price.
- `billing.service.ts:773-781` — `reconciliationJobs` Map has no size limit. Under DoS, grows unbounded.
- `worker-main.ts:414-422` — Timeout notification queuing uses `.catch(logger.warn)` (violates QR-009). If notification-triggers queue is unavailable, users never learn their rules timed out.
- `integrations.service.ts:223-226` — `fetchData()` has no timeout wrapper. Delegates directly to provider without any timeout mechanism.
- `integrations.service.ts:141` — `recipients: []` on "Integration connected" notification means nobody receives it.
- `pr-health.service.ts:437-442` — `fetchData()` for PR list has no individual request timeout. Can hang indefinitely before the 90s scan timeout triggers.
- `pr-health.module.ts` does NOT register the `notification-triggers` queue — any attempt to inject it into PrHealthService will fail at compile time.
- `worker-main.ts` does NOT import `notifications` table from `@tinyops/db` — direct DB insert fallback requires adding this import.
- Notification infrastructure is mature (categories, preferences, suppression, quiet hours, digests, delivery logs) but specific failure paths bypass it or rely solely on BullMQ.

### Known Limitations:

- **Dunning verification cron depends on BullMQ availability**: If BullMQ is the thing that's down, both `getJob()` and `add()` calls will fail. The cron is a compensation mechanism that works when BullMQ recovers within the 6-hour window. If BullMQ is down for >6 hours continuously, dunning emails will be delayed until recovery. This is acceptable — extended BullMQ outage is a separate infrastructure incident.
- **Health sweep cron may overlap**: NestJS `@Cron` doesn't guarantee non-overlapping execution. An in-memory guard flag is required.
- **Direct DB notification fallback is degraded mode**: It bypasses suppression, preferences, quiet hours, and email delivery. This is intentionally documented — the fallback prioritizes "user sees something" over "user sees the perfect thing."

## What We're NOT Doing

- Full OpenTelemetry / Prometheus metrics infrastructure (using structured logs instead)
- Slack notification channel (separate feature — would require OAuth scope changes)
- WebSocket-based real-time notifications (polling at 60s is sufficient)
- Changes to the notification preferences schema (existing category system works)
- New database tables (leveraging existing `integrationHealthTransitions`, `notifications` tables)

---

## Phase 1: Dunning Queue Fallback & Persistent Banner (P0)

### Overview
Fix the revenue-critical silent failure where BullMQ unavailability causes day 3/7/12 dunning emails to never send. Add a verification cron and a persistent past-due billing banner.

### Implementation:

#### 1a. Upgrade dunning queue failure to ERROR + direct fallback
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Replace warn-level catch with ERROR log + fallback DB record for retry verification

```typescript
// Replace lines 551-571 with:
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
    log.error({ error: String(error), orgId: org.id }, 'Failed to schedule billing reminder emails — dunning verification cron will catch this');
  }
}
```

#### 1b. Dunning verification cron
**File**: `apps/api/src/modules/billing/dunning-verification.cron.ts` (new)
**Changes**: New @Cron job that runs every 6 hours, checks for orgs in `past_due` that are missing BullMQ jobs, and re-enqueues them. Includes an overlap guard and prioritizes longest-unpaid orgs.

```typescript
import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { getDb, organizations } from '@tinyops/db';
import { eq, and, isNotNull, asc } from 'drizzle-orm';
import { logger as rootLogger } from '../../common/logger';

const log = rootLogger.child({ service: 'DunningVerificationCron' });

@Injectable()
export class DunningVerificationCron {
  private sweepInProgress = false;

  constructor(
    @InjectQueue('payment-failure-emails') private readonly paymentFailureQueue: Queue,
  ) {}

  @Cron('0 */6 * * *') // Every 6 hours
  async verify() {
    if (this.sweepInProgress) {
      log.info('Dunning verification: previous sweep still running, skipping');
      return;
    }
    this.sweepInProgress = true;

    try {
      log.info('Running dunning verification sweep');
      const db = getDb();

      // Prioritize longest-unpaid orgs first. Limit 100 per sweep.
      // Known limitation: if >100 orgs are past_due, some won't be checked this cycle.
      // At current scale this is acceptable. Add pagination if org count grows significantly.
      const pastDueOrgs = await db
        .select({ id: organizations.id, paymentFailedAt: organizations.paymentFailedAt, plan: organizations.plan })
        .from(organizations)
        .where(and(
          eq(organizations.paymentStatus, 'past_due'),
          isNotNull(organizations.paymentFailedAt),
        ))
        .orderBy(asc(organizations.paymentFailedAt))
        .limit(100);

      // Early exit: test BullMQ availability with a single getJob call
      try {
        await this.paymentFailureQueue.getJob('__health-check-probe__');
      } catch (probeErr) {
        log.error({ error: String(probeErr) }, 'Dunning verification: BullMQ unavailable, skipping sweep');
        return;
      }

      let reEnqueued = 0;

      for (const org of pastDueOrgs) {
        if (!org.paymentFailedAt) continue;
        // Guard: skip free-plan orgs that may have stale paymentStatus
        if (org.plan === 'free') continue;

        const daysSinceFailure = (Date.now() - org.paymentFailedAt.getTime()) / 86400000;

        const emailTypes = [
          { type: 'day3', delay: 3 },
          { type: 'day7', delay: 7 },
          { type: 'day12', delay: 12 },
        ];

        for (const { type, delay } of emailTypes) {
          if (daysSinceFailure >= delay) continue; // Already past this stage

          const jobId = `${org.id}-${type}`;
          const existingJob = await this.paymentFailureQueue.getJob(jobId).catch(() => null);
          if (existingJob) continue; // Job exists, skip

          const remainingDelay = Math.max(0, (delay - daysSinceFailure) * 86400000);
          try {
            await this.paymentFailureQueue.add(
              type,
              { orgId: org.id, emailType: type },
              { delay: remainingDelay, removeOnComplete: { count: 10 }, removeOnFail: { count: 5 }, jobId },
            );
            reEnqueued++;
          } catch (err) {
            log.error({ error: String(err), orgId: org.id, emailType: type }, 'Dunning verification: failed to re-enqueue');
          }
        }
      }

      if (reEnqueued > 0) {
        log.warn({ reEnqueued, totalChecked: pastDueOrgs.length }, 'Dunning verification: re-enqueued missing reminder jobs');
      } else {
        log.info({ totalChecked: pastDueOrgs.length }, 'Dunning verification: all jobs present');
      }
    } finally {
      this.sweepInProgress = false;
    }
  }
}
```

#### 1c. Register cron in billing module
**File**: `apps/api/src/modules/billing/billing.module.ts`
**Changes**: Add `DunningVerificationCron` to providers.

#### 1d. Payment resolution notification
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: In `handlePaymentSucceeded` (after line 624), send a success notification confirming payment received.

```typescript
// After logBillingEvent call in handlePaymentSucceeded:
const [owner] = await db
  .select({ email: users.email, name: users.name })
  .from(users)
  .where(eq(users.id, org.ownerId))
  .limit(1);

if (owner?.email) {
  const planName = org.plan.charAt(0).toUpperCase() + org.plan.slice(1);
  await this.notificationsService.notify({
    orgId: org.id,
    category: 'billing',
    title: 'Payment received',
    body: `Your ${planName} subscription is active. All features have been restored.`,
    actionUrl: `${appConfig.frontendUrl}/settings?tab=billing`,
    resourceType: 'billing',
    resourceId: org.id,
    severity: 'success',
    recipients: await this.recipientResolver.resolve(org.id, 'billing'),
    emailTemplateId: 'payment-succeeded',
    emailSubject: `Payment received — your ${planName} account is active`,
    emailData: {
      firstName: owner.name ?? 'there',
      planName,
      appUrl: appConfig.frontendUrl,
    },
  }).catch((err) => log.error({ error: String(err), orgId: org.id }, 'Failed to send payment success notification'));
}
```

#### 1e. Persistent past-due billing banner (frontend)
**File**: `apps/web/src/components/billing/payment-failure-banner.tsx`
**Changes**: Make the banner non-dismissible when `paymentStatus === 'past_due'` and add a timeline progress bar showing position between Day 0 and Day 14.

The banner currently allows dismissal for single failures. Enhancement:
- Add a `GracePeriodTimeline` sub-component showing visual progress toward downgrade
- When `paymentFailAttempts > 1` OR days since failure > 3, banner becomes non-dismissible
- Show "Day X of 14" with a progress bar that combines:
  - Gradient fill (amber → red) for visual urgency
  - Discrete tick marks at Day 3, Day 7, Day 12, Day 14 with labels ("Retry", "Features limited", "Final warning", "Downgrade") — ensures accessibility beyond color alone
  - Text label "Day X of 14" always visible — not color-dependent
- Add reassurance copy: "Your data is safe. Update your payment method to keep all features."
- Add "What happens next" expandable section showing the degradation timeline
- Scoped to current org only (check `org.id` in billing context)
- Respects `prefers-reduced-motion`: progress bar renders immediately without animation

#### 1f. Dunning modal (final warning, Day 12+)
**File**: `apps/web/src/components/billing/dunning-final-warning-modal.tsx` (new)
**Changes**: Modal shown once per 24h when days since payment failure >= 12.

- Shows countdown ring (SVG `stroke-dashoffset` via framer-motion `motion.circle` — no new animation library)
- Lists exactly what user will lose (rule count, repo count, features)
- Primary CTA: "Update payment — takes 30 seconds" (receives initial focus)
- Secondary: "Remind me tomorrow" (honest about consequences — shows "Your account will be downgraded in X days if payment isn't updated")
- Uses `framer-motion` for entrance (opacity + scale 0.96 → 1)
- Dismissal persisted in localStorage with 24h TTL; **cleared when billingStatus.paymentStatus transitions to 'active'** (listen to billing context)
- Countdown ring has subtle pulse at active segment endpoint (`scale 1.0 → 1.02 → 1.0`, 2s interval) when `prefers-reduced-motion: no-preference`

**Accessibility requirements:**
- `role="dialog" aria-modal="true" aria-labelledby="dunning-warning-title"`
- Focus trap via existing focus-trap pattern (wrap content, return focus on close)
- Initial focus on primary CTA
- Escape key dismisses (same as "Remind me tomorrow")
- Body scroll lock via `overflow: hidden` on `document.body` while open
- `inert` attribute on sibling content

#### 1g. Payment recovery slide-over panel
**File**: `apps/web/src/components/billing/payment-recovery-panel.tsx` (new)
**Changes**: Slide-over from right when "Update payment method" is clicked.

- Shows card that failed with decline reason in plain language
- Stripe Elements card input (existing Stripe integration)
- Timeline showing current position + "What happens next"
- "Save and retry" button with loading → success/error states

**Error states (explicit):**
- **Card declined**: Show decline reason mapped to plain language:
  - `insufficient_funds` → "Your bank declined the charge. Try a different card or contact your bank."
  - `card_declined` → "This card was declined. Please try another card."
  - `expired_card` → "This card has expired. Please use a different card."
  - `processing_error` → "We couldn't process this card right now. Please try again in a moment."
- **Card incomplete**: "Save and retry" button disabled with helper text "Complete your card details"
- **Network error during tokenization**: "We couldn't reach our payment processor. Check your connection and try again." + Retry button
- **3D Secure required**: Use Stripe's `confirmCardPayment` with inline iframe (panel stays open)
- **Stripe.js fails to load** (ad blocker, CSP): Fall back immediately to billing portal link with message "Payment form unavailable. You'll be redirected to our secure billing portal."
- **Retry fails**: Show specific reason + "Try another card" prompt + "Contact support" as secondary path
- Input validation error: subtle horizontal shake animation (2px, 300ms, framer-motion)

**Responsive behavior:**
- Desktop (>640px): slide-over from right (`translateX(100%) → 0`, 300ms)
- Mobile (<640px): full-screen bottom sheet (matching existing notification center mobile pattern)

**Navigation behavior:**
- Push history state on open; popstate (browser back) closes panel
- Click outside with unsaved Stripe input: show inline confirmation "You have unsaved changes. Close anyway?"
- Escape key closes (unless 3DS iframe is active)

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `dunning-verification.cron.spec.ts`: Verify re-enqueue logic for missing jobs, skip already-scheduled, respect day boundaries, overlap guard prevents concurrent runs, BullMQ probe failure short-circuits sweep, free-plan orgs skipped
- `billing.service.spec.ts`: Verify ERROR log on queue failure, payment success notification fires, `.limit(1)` on owner query

#### Integration Tests:
- Dunning verification cron finds org with `past_due` + missing jobs → re-enqueues correctly
- `handlePaymentSucceeded` sends success notification when transitioning from `past_due` → `active`

### Success Criteria:

#### Automated Verification:
- [ ] Tests written and passing
- [ ] Linting passes
- [ ] Type checking passes
- [ ] Dunning cron correctly identifies and re-enqueues missing jobs
- [ ] Overlap guard prevents concurrent sweep execution

#### Manual Verification:
- [ ] Payment failure banner shows timeline progress bar with tick marks
- [ ] Banner non-dismissible after 3+ days
- [ ] Banner scoped to affected org only (switching orgs hides it)
- [ ] Final warning modal appears at day 12+ (once per 24h)
- [ ] Modal dismissed state clears when payment succeeds
- [ ] Payment recovery panel slides in correctly with Stripe Elements
- [ ] Recovery panel shows specific decline reasons in plain language
- [ ] Stripe.js load failure falls back to billing portal link
- [ ] Payment success toast/notification appears after successful payment update
- [ ] "Remind me tomorrow" copy clearly states consequences
- [ ] All animations respect prefers-reduced-motion

---

## Phase 2: Remove Hardcoded $19 Fallback (P0)

### Overview
Replace silent-corruption `?? 19` fallback with explicit error handling. Use a shared utility with configurable behavior (throw vs fallback) to maintain consistency.

### Implementation:

#### 2a. Add shared plan price utility
**File**: `packages/shared/src/constants/limits.ts`
**Changes**: Add a `getPlanPrice` utility alongside `PLAN_PRICING`.

```typescript
/**
 * Returns the price for a plan. In contexts where execution must continue
 * (async processors), use { fallback: true } to get the pro price with error logging.
 * In synchronous notification-sending contexts, omit options to throw on missing plan.
 */
export function getPlanPrice(plan: string, options?: { fallback?: boolean }): number {
  const price = PLAN_PRICING[plan];
  if (price !== undefined) return price;
  if (options?.fallback) return PLAN_PRICING['pro'];
  throw new Error(`No pricing defined for plan: ${plan}`);
}
```

#### 2b. Fix in billing.service.ts
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Replace line 722. The `sendPaymentFailureNotification` method is called in a context where failure prevents the notification from sending, so use throw behavior:

```typescript
// Before (line 722):
amount: `$${PLAN_PRICING[org.plan] ?? 19}`,

// After:
amount: `$${getPlanPrice(org.plan)}`,
```

Import `getPlanPrice` from `@tinyops/shared`.

#### 2c. Fix in payment-failure.processor.ts
**File**: `apps/api/src/modules/notifications/payment-failure.processor.ts`
**Changes**: Replace line 84. The processor runs async and the email must still send, so use fallback behavior with error logging:

```typescript
// Before:
amount: `$${PLAN_PRICING[org.plan ?? 'free'] ?? 19}`,

// After:
const planPrice = getPlanPrice(org.plan ?? 'free', { fallback: true });
if (!PLAN_PRICING[org.plan ?? 'free']) {
  log.error({ plan: org.plan, orgId: org.id }, 'PLAN_PRICING missing entry for plan in dunning processor — using pro price as fallback');
}
const amount = `$${planPrice}`;
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `getPlanPrice('pro')` returns 19
- `getPlanPrice('free')` returns 0
- `getPlanPrice('unknown')` throws Error
- `getPlanPrice('unknown', { fallback: true })` returns 19 (pro price)
- Payment failure processor uses fallback mode and logs error for unknown plans
- Test via public API surface: `sendPaymentFailureNotification` with valid plan succeeds; integration test confirms correct amount in email data

### Success Criteria:

#### Automated Verification:
- [ ] Tests written and passing
- [ ] Type checking passes
- [ ] No `?? 19` remaining in codebase (grep verification)

#### Manual Verification:
- [ ] If a plan key is missing, error appears in logs immediately (not silently wrong price)

---

## Phase 3: fetchData Timeout (P1)

### Overview
Wrap `fetchData()` in `Promise.race` with a 30-second timeout to prevent indefinite hangs in PR health scans and other callers. Add partial scan notification with a re-run mechanism.

### Implementation:

#### 3a. Add timeout to IntegrationsService.fetchData
**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Changes**: Wrap the fetchData call in Promise.race with timer pattern (matching existing checkHealth pattern at line 290).

```typescript
private static readonly FETCH_DATA_TIMEOUT_MS = 30_000;

async fetchData(orgId: string, provider: string, check: string, context?: ProviderContext): Promise<unknown> {
  const start = Date.now();
  const creds = await this.getCredentials(orgId, provider);
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`fetchData timed out after ${IntegrationsService.FETCH_DATA_TIMEOUT_MS}ms (provider=${provider}, check=${check})`)), IntegrationsService.FETCH_DATA_TIMEOUT_MS);
  });
  try {
    const result = await Promise.race([
      this.getProvider(provider).fetchData(creds, check, context),
      timeout,
    ]);
    log.info({ provider, check, durationMs: Date.now() - start, orgId }, 'integration.fetchData.success');
    return result;
  } catch (err) {
    const durationMs = Date.now() - start;
    const isTimeout = durationMs >= IntegrationsService.FETCH_DATA_TIMEOUT_MS;
    const isRateLimit = (err as Error).message?.includes('rate limit') || (err as Error).message?.includes('403');
    log.error({ provider, check, durationMs, orgId, isTimeout, isRateLimit, error: String(err) }, 'integration.fetchData.failure');
    throw err;
  } finally {
    clearTimeout(timer!);
  }
}
```

#### 3b. Wire notification-triggers queue into PrHealthService

**Pre-requisite step — this must be done first:**

**File**: `apps/api/src/modules/pr-health/pr-health.module.ts`
**Changes**: Register the `notification-triggers` queue in the module imports.

```typescript
imports: [
  BullModule.registerQueue({ name: 'pr-health-recovery' }),
  BullModule.registerQueue({ name: 'pr-health-digest' }),
  BullModule.registerQueue({ name: 'notification-triggers' }), // NEW
  // ... other imports
],
```

**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: Inject the queue in the constructor.

```typescript
constructor(
  // ... existing injections
  @InjectQueue('notification-triggers') private readonly notificationTriggersQueue: Queue,
) {}
```

Add import at top: `import { InjectQueue } from '@nestjs/bullmq'; import { Queue } from 'bullmq';`

#### 3c. Add partial scan notification trigger
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Changes**: After a scan completes partially (existing `timedOut` flag at line 542), queue a notification trigger.

In the scan completion logic, after partial results are saved:
```typescript
if (timedOut) {
  this.notificationTriggersQueue.add('partial-scan', {
    type: 'partial_scan',
    orgId,
    repo: repoFullName,
    scannedCount: scannedSoFar,
    totalCount: prs.length,
  }, { attempts: 3, removeOnComplete: { count: 50 }, removeOnFail: { count: 10 } })
    .catch((err) => log.error({ err, orgId }, 'Failed to queue partial scan notification'));
}
```

#### 3d. Handle partial_scan trigger in processor
**File**: `apps/api/src/modules/notifications/notification-trigger.processor.ts`
**Changes**: Add handler for `partial_scan` trigger type.

```typescript
interface PartialScanTrigger {
  type: 'partial_scan';
  orgId: string;
  repo: string;
  scannedCount: number;
  totalCount: number;
}

private async handlePartialScan(data: PartialScanTrigger): Promise<void> {
  const frontendUrl = appConfig.frontendUrl;
  await this.notificationsService.notify({
    orgId: data.orgId,
    category: 'pr_health',
    title: 'PR Health scan partially complete',
    body: `PR Health checked ${data.scannedCount} of ${data.totalCount} PRs for ${data.repo} before the connection slowed down. Results are partial — re-scan to get the full picture.`,
    actionUrl: `${frontendUrl}/pr-health?repo=${encodeURIComponent(data.repo)}&action=rescan`,
    resourceType: 'pr_health_scan',
    resourceId: data.repo,
    severity: 'warning',
    recipients: await this.recipientResolver.resolve(data.orgId, 'pr_health'),
    suppressionKey: `partial-scan:${data.orgId}:${data.repo}`,
    suppressionWindowMs: 30 * 60 * 1000, // 30 min suppression
  });
}
```

#### 3e. Add to trigger type routing
**File**: `apps/api/src/modules/notifications/notification-trigger.processor.ts`
**Changes**: Add `partial_scan` to the `process()` method switch/routing.

#### 3f. Re-scan mechanism (frontend)
**File**: `apps/web/src/app/(dashboard)/pr-health/page.tsx`
**Changes**: Handle `?action=rescan&repo=X` URL parameter to auto-trigger a scan for the specified repo on page load. Display a toast confirming "Re-scanning {repo}..." when triggered from notification link.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `fetchData` resolves normally within 30s → returns data with timing log
- `fetchData` exceeds 30s → throws timeout error with descriptive message
- `fetchData` cleans up timer on both success and failure paths
- Partial scan notification queued when `timedOut === true`
- Queue injection compiles correctly in PrHealthService

#### Integration Tests:
- PR health scan with slow provider → hits fetchData timeout → returns partial results + fires notification
- Notification `actionUrl` contains `?action=rescan&repo=X` for re-scan deep link

### Success Criteria:

#### Automated Verification:
- [ ] Tests written and passing
- [ ] Type checking passes (including new queue injection in pr-health)
- [ ] Timeout properly cleaned up (no memory leaks from dangling timers)

#### Manual Verification:
- [ ] Scan against a slow/hung endpoint times out after 30s per request
- [ ] Partial scan notification appears in notification center with "Re-scan" link
- [ ] Clicking notification navigates to PR Health page and triggers re-scan
- [ ] Re-scan toast confirms action to user

---

## Phase 4: Execution Timeout Notifications — Hardened with Fallback (P1)

### Overview
Fix the timeout notification path that currently fails silently when BullMQ is unavailable (`.catch(logger.warn)` at worker-main.ts:422). Add direct notification fallback and bell escalation UX.

### Implementation:

#### 4a. Add `notifications` and `orgMembers` imports to worker-main.ts
**File**: `apps/api/src/worker-main.ts`
**Changes**: Add `notifications` and `orgMembers` to the import from `@tinyops/db` at line 5.

```typescript
import { getDb, executions, rules, organizations, notifications, orgMembers, webhookDeliveries } from '@tinyops/db';
```

#### 4b. Upgrade notification queue failure to ERROR + direct fallback
**File**: `apps/api/src/worker-main.ts`
**Changes**: Replace `.catch(logger.warn)` at line 422 with ERROR log + direct notification insert as fallback.

**Important tradeoff documented**: The direct DB insert bypasses NotificationsService features (suppression, quiet hours, email delivery). This is intentional for the fallback path — the priority is "user sees something" over "perfect notification pipeline." Potential duplicate: if BullMQ recovers and processes the same trigger after the fallback already inserted, the user may see two notifications. This is acceptable — better two than zero. The notification-trigger processor's suppression window (1-6 hours) will prevent the normal path from re-notifying within that window regardless.

```typescript
for (const [, { orgId, ruleId, ruleName, count }] of byOrgRule) {
  notificationTriggersQueue.add('execution-timeout', {
    type: 'execution_timeout',
    orgId,
    ruleId,
    ruleName,
    timeoutCount: count,
  }, { attempts: 3, removeOnComplete: { count: 50 }, removeOnFail: { count: 10 } })
    .catch(async (err) => {
      logger.error({ err, ruleId, orgId }, 'Failed to queue timeout notification — sending direct fallback');
      try {
        const db = getDb();
        // Resolve org owner + admins for broader reach
        const members = await db.select({ userId: orgMembers.userId, role: orgMembers.role })
          .from(orgMembers)
          .where(and(eq(orgMembers.orgId, orgId), inArray(orgMembers.role, ['owner', 'admin'])))
          .limit(10);

        // Batch insert for all members at once (avoids QR-001 sequential loop pattern)
        await db.insert(notifications).values(
          members.map((member) => ({
            userId: member.userId,
            orgId,
            category: 'rule_alerts' as const,
            title: count >= 3 ? `Rule "${ruleName}" keeps timing out` : `Rule "${ruleName}" timed out`,
            body: count >= 3
              ? `This rule has timed out ${count} times recently. Your connected service may be slow or unresponsive. Check your integrations.`
              : `This rule didn't complete in time. It usually resolves on its own and will run again at its next scheduled time.`,
            actionUrl: `/rules/${ruleId}?tab=activity`,
            resourceType: 'rule' as const,
            resourceId: ruleId,
            severity: (count >= 3 ? 'danger' : 'warning') as 'danger' | 'warning',
          })),
        );
      } catch (fallbackErr) {
        logger.error({ fallbackErr, orgId, ruleId }, 'Direct notification fallback also failed');
      }
    });
}
```

**Note**: If existing tests assert `.catch(logger.warn)` behavior on this code path, update them to verify `.catch` logs at ERROR level and attempts DB insert.

#### 4b-2. Upgrade rule-recovered notification to ERROR logging (consistency)
**File**: `apps/api/src/worker-main.ts`
**Changes**: The `rule-recovered` notification at lines 330-337 uses the same `.catch(logger.warn)` pattern. Upgrade to ERROR for QR-009 consistency since this is the same file and same fix pattern.

```typescript
// Before (line 337):
.catch((err) => logger.warn({ err, ruleId }, 'Failed to queue recovery notification'));

// After:
.catch((err) => logger.error({ err, ruleId }, 'Failed to queue recovery notification'));
```

This is a one-line change that prevents the same QR-009 violation from existing right next to the code we're fixing.

#### 4c. Bell escalation animation (frontend)
**File**: `apps/web/src/components/notifications/notification-center.tsx`
**Changes**: Add severity-aware bell animation that increases intensity based on unread notification severity.

**Behavior specification** (not raw spring values — tune during implementation):
- **Danger (new danger-level notification arrives):** Bell shakes rapidly (4 oscillations over 600ms, decaying amplitude). Badge pulses with red glow every 2s until dropdown is opened. Only triggers on NEW arrivals, not every render.
- **Warning:** Bell rings once (existing 0.8s rotate animation is sufficient). Badge appears with spring entrance (existing behavior).
- **No escalation while dropdown is open** — preserve the existing `!isOpen` guard.
- **First-time danger tooltip**: On the first occurrence of a danger-level notification for a user, show a brief tooltip below the bell: "This alert needs your attention" (dismiss on click, stored in localStorage).

Badge glow CSS (add to Tailwind config under `keyframes` and `animation` — not a global CSS file):
```typescript
// tailwind.config.ts — extend keyframes
'badge-urgency': {
  '0%, 100%': { boxShadow: '0 0 0 0 rgba(239,68,68,0.4)' },
  '50%': { boxShadow: '0 0 0 4px rgba(239,68,68,0)' },
}
// animation: 'badge-urgency 2s ease-in-out 3' (plays 3 times then stops)
```

All bell animations respect `prefers-reduced-motion`: if enabled, badge appears instantly without pulse/shake.

#### 4d. Execution failure alert card on notifications page
**File**: `apps/web/src/components/notifications/active-failures-card.tsx` (new)
**Changes**: Persistent card at top of notification feed when active execution failures exist (grouped by type: timeouts, rate limited, connection errors).

- Renders only when unread `rule_alerts` with `severity: 'danger'` exist
- Shows breakdown cards: Timeouts (N), Rate Limited (N), Connection Errors (N)
- Number counters use framer-motion `animate` with `spring` transition (NOT GSAP — keep single animation runtime per component)
- **Visual treatment**: `border border-danger/20 bg-danger/[0.03]` with `StatusPulse status="critical"` (matches existing `SystemDegradationBanner` pattern — NO rotating gradient border)
- Actions:
  - "View all failures" — navigates to filtered notification list
  - "Re-run N timed-out rules" — shows confirmation popover: "This will re-run N rules. If the integration is still having issues, they'll likely fail again." + [Cancel] [Re-run]
  - "Mute" — dropdown with options: "Mute 1 hour", "Mute until resolved", "Mute until tomorrow"
- All animations respect `prefers-reduced-motion` (counters render final value immediately)
- Accessible: `aria-live="polite"` on count updates

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Queue failure triggers direct DB batch notification insert to owner + admins
- Fallback inserts correct severity based on timeout count
- Fallback uses single `db.insert().values([...])` call (not sequential loop)
- Bell animation selects correct intensity based on max severity
- Update existing worker-main tests that assert `.catch(logger.warn)` to verify new behavior
- Rule-recovered notification uses `.catch(logger.error)` (not warn)

#### Integration Tests:
- Worker detects stale executions → queues notification → if queue unavailable → direct DB batch insert succeeds for multiple recipients

### Success Criteria:

#### Automated Verification:
- [ ] Tests written and passing
- [ ] `notifications` import added to worker-main.ts
- [ ] No `logger.warn` for notification queue failures in worker-main.ts (all upgraded to error — both execution-timeout and rule-recovered)
- [ ] Type checking passes

#### Manual Verification:
- [ ] Bell animation intensity varies with notification severity
- [ ] Badge glow pulse visible for danger-level notifications (plays 3 times, stops)
- [ ] First-time danger tooltip appears and dismisses correctly
- [ ] Active failures card renders with danger tint (no rotating border)
- [ ] "Re-run" action shows confirmation before executing
- [ ] Mute options include "until resolved" and "until tomorrow"
- [ ] Fallback notification appears in bell dropdown even when BullMQ is down
- [ ] All animations disabled when prefers-reduced-motion is set

---

## Phase 5: Cap reconciliationJobs + Fix Integration Connected Recipients (P2)

### Overview
Add bounded size to the in-memory reconciliation Map and fix the empty recipients array on integration connection notifications.

### Implementation:

#### 5a. Cap reconciliationJobs Map
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Add size check at the start of `startReconciliation` method (line 783).

```typescript
private static readonly MAX_RECONCILIATION_JOBS = 50;

startReconciliation(orgId: string): { jobId: string } {
  if (this.reconciliationJobs.size >= BillingService.MAX_RECONCILIATION_JOBS) {
    throw new AppException({
      code: 'RATE_LIMITED',
      message: 'Too many reconciliation jobs in progress. Please try again later.',
      status: HttpStatus.TOO_MANY_REQUESTS,
    });
  }
  // ... existing logic
}
```

#### 5b. Fix empty recipients on integration connection
**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Changes**: Replace `recipients: []` at line 141 with resolved recipients.

```typescript
// Before (line 141):
recipients: [],

// After:
recipients: await this.recipientResolver.resolve(orgId, 'integration_issues'),
```

#### 5c. Improve timeout notification copy (plain language)
**File**: `apps/api/src/modules/notifications/notification-trigger.processor.ts`
**Changes**: In `handleExecutionTimeout` (line 484-486), rewrite body in plain language with actionable guidance:

```typescript
body: isEscalated
  ? `Your rule "${data.ruleName}" couldn't finish ${recentTimeouts} times in the last 24 hours. This usually means your connected service (like GitHub) is slow or rejecting requests. Check your integration connections to resolve this.`
  : `Your rule "${data.ruleName}" didn't complete in time. This usually resolves on its own — the rule will run again at its next scheduled time. If it keeps happening, check your integrations.`,
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `startReconciliation` throws when Map has 50 entries
- `startReconciliation` succeeds when Map has < 50 entries
- Integration "connected" notification resolves recipients correctly (owner + admins)

### Success Criteria:

#### Automated Verification:
- [ ] Tests written and passing
- [ ] Type checking passes
- [ ] Grep confirms no `recipients: []` in integrations service

#### Manual Verification:
- [ ] Connecting a new integration sends notification to org owner/admins
- [ ] Starting reconciliation when 50 jobs exist returns 429
- [ ] Timeout notification copy is plain language (no jargon)

---

## Phase 6: Integration Metrics, Observability & Dashboard (P2)

### Overview
Add structured logging for integration operations, a proactive health sweep cron with overlap guard, and a frontend observability dashboard with proper empty states, responsive behavior, and accessibility.

### Implementation:

#### 6a. Structured timing logs for integration operations
**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Changes**: Add timing logs to `checkHealth` and `executeAction` (fetchData already has timing from Phase 3a).

For `checkHealth` — add timing log after the health check resolves:
```typescript
const healthCheckStart = Date.now();
// ... existing health check logic ...
log.info({ provider: providerName, durationMs: Date.now() - healthCheckStart, healthy, orgId }, 'integration.checkHealth.complete');
```

For `executeAction`:
```typescript
async executeAction(...) {
  const start = Date.now();
  const creds = await this.getCredentials(orgId, provider);
  const result = await this.getProvider(provider).executeAction(creds, method, params, context);
  log.info({ provider, method, durationMs: Date.now() - start, orgId }, 'integration.executeAction.success');
  void this.recordIntegrationSuccess(orgId, provider, method);
  return result;
}
```

#### 6b. Proactive integration health sweep cron
**File**: `apps/api/src/modules/integrations/integration-health-sweep.cron.ts` (new)
**Changes**: New cron that checks all connected integrations every 30 minutes with overlap guard and limited concurrency.

```typescript
import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { getDb, integrations } from '@tinyops/db';
import { eq, and, isNotNull } from 'drizzle-orm';
import { IntegrationsService } from './integrations.service';
import { logger as rootLogger } from '../../common/logger';

const log = rootLogger.child({ service: 'IntegrationHealthSweep' });
const CONCURRENCY = 3; // Check 3 integrations in parallel to reduce sweep time

@Injectable()
export class IntegrationHealthSweepCron {
  private sweepInProgress = false;

  constructor(private readonly integrationsService: IntegrationsService) {}

  @Cron('*/30 * * * *') // Every 30 minutes
  async sweep() {
    if (this.sweepInProgress) {
      log.info('Health sweep: previous sweep still running, skipping');
      return;
    }
    this.sweepInProgress = true;

    try {
      log.info('Running integration health sweep');
      const db = getDb();

      // Only check active integrations (skips null status and 'connecting' state)
      const connected = await db
        .select({ orgId: integrations.orgId, provider: integrations.provider })
        .from(integrations)
        .where(and(
          eq(integrations.status, 'active'),
          isNotNull(integrations.status),
        ))
        .limit(200);

      let checked = 0;
      let unhealthy = 0;

      // Process in batches of CONCURRENCY to reduce total sweep time
      // while not overwhelming external APIs
      for (let i = 0; i < connected.length; i += CONCURRENCY) {
        const batch = connected.slice(i, i + CONCURRENCY);
        const results = await Promise.allSettled(
          batch.map(({ orgId, provider }) =>
            this.integrationsService.checkHealth(orgId, provider)
              .then((result) => {
                checked++;
                if (!result.healthy) unhealthy++;
              }),
          ),
        );
        for (const result of results) {
          if (result.status === 'rejected') {
            log.error({ error: String(result.reason) }, 'Health sweep: check failed');
          }
        }
      }

      log.info({ checked, unhealthy, total: connected.length }, 'Integration health sweep complete');
    } finally {
      this.sweepInProgress = false;
    }
  }
}
```

**Note on QR-001 compliance**: The health sweep loop calls `checkHealth()` which may internally write to `integrationHealthTransitions` on state transitions. This is not a QR-001 violation because: (a) each iteration processes a distinct org:provider pair, not batch-updating the same rows; (b) writes only occur on actual state changes, not every iteration.

#### 6c. Register health sweep in integrations module
**File**: `apps/api/src/modules/integrations/integrations.module.ts`
**Changes**: Add `IntegrationHealthSweepCron` to providers.

#### 6d. Integration health API endpoint
**File**: `apps/api/src/modules/integrations/integrations.controller.ts`
**Changes**: Add GET endpoint that returns aggregated health data for all integrations (for dashboard).

```typescript
@Get('health/overview')
async getHealthOverview(@Req() req: AuthenticatedRequest) {
  return this.integrationsService.getHealthOverview(req.orgId);
}
```

#### 6e. Health overview service method
**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Changes**: Add `gte`, `desc` to the drizzle-orm import at the top of the file. Add method to aggregate health data with full implementation.

```typescript
// Update existing import line:
import { eq, and, or, sql, inArray, gte, desc } from 'drizzle-orm';
```

```typescript
async getHealthOverview(orgId: string): Promise<{
  overall: 'healthy' | 'degraded' | 'critical';
  integrations: Array<{ provider: string; healthy: boolean; lastCheckedAt: number | null }>;
  recentIncidents: Array<{ provider: string; fromHealthy: boolean; toHealthy: boolean; createdAt: Date; trigger: string }>;
  uptimePercent30d: number;
}> {
  const db = getDb();

  // Get all connected integrations with cached health
  const connected = await db
    .select({ provider: integrations.provider })
    .from(integrations)
    .where(and(eq(integrations.orgId, orgId), eq(integrations.status, 'active')))
    .limit(20);

  // Get health status for each (from cache — no external calls)
  const integrationStatuses = await Promise.all(
    connected.map(async ({ provider }) => {
      const cached = await this.getCachedHealth(`${orgId}:${provider}`);
      return { provider, healthy: cached?.healthy ?? true, lastCheckedAt: cached?.checkedAt ?? null };
    }),
  );

  // Get recent transitions (last 30 days)
  const thirtyDaysAgo = new Date(Date.now() - 30 * 86400000);
  const recentIncidents = await db
    .select({
      provider: integrationHealthTransitions.provider,
      fromHealthy: integrationHealthTransitions.fromHealthy,
      toHealthy: integrationHealthTransitions.toHealthy,
      createdAt: integrationHealthTransitions.createdAt,
      trigger: integrationHealthTransitions.trigger,
    })
    .from(integrationHealthTransitions)
    .where(and(
      eq(integrationHealthTransitions.orgId, orgId),
      gte(integrationHealthTransitions.createdAt, thirtyDaysAgo),
    ))
    .orderBy(desc(integrationHealthTransitions.createdAt))
    .limit(50);

  // Calculate 30-day uptime: total healthy minutes / total minutes
  const totalMinutes = 30 * 24 * 60;
  let unhealthyMinutes = 0;
  const unhealthyTransitions = recentIncidents.filter(t => !t.toHealthy);
  // Sort recoveries ascending so .find() returns the NEAREST recovery after each incident
  const recoveryTransitions = recentIncidents
    .filter(t => t.toHealthy)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

  for (const incident of unhealthyTransitions) {
    // Find the closest recovery for the same provider after this incident
    const recovery = recoveryTransitions.find(r =>
      r.provider === incident.provider && r.createdAt.getTime() > incident.createdAt.getTime()
    );
    const downEnd = recovery ? recovery.createdAt.getTime() : Date.now();
    const downStart = incident.createdAt.getTime();
    unhealthyMinutes += (downEnd - downStart) / 60000;
  }

  const uptimePercent30d = Math.max(0, Math.min(100, ((totalMinutes - unhealthyMinutes) / totalMinutes) * 100));

  // Determine overall status
  const unhealthyCount = integrationStatuses.filter(i => !i.healthy).length;
  const overall = unhealthyCount === 0 ? 'healthy' : unhealthyCount >= 2 ? 'critical' : 'degraded';

  return { overall, integrations: integrationStatuses, recentIncidents, uptimePercent30d };
}
```

#### 6f. Frontend: Observability dashboard (bento grid)
**File**: `apps/web/src/components/integrations/observability-dashboard.tsx` (new)
**Changes**: Full bento-grid observability dashboard component.

Layout structure (reuse existing grid patterns from `deploy-safety/page.tsx` — `grid-cols-2 lg:grid-cols-4 gap-4`):
- **System Status card** — Large (48px) `StatusPulse` as hero visual anchor. When healthy: breathes slowly (one pulse per 3s). Degraded: faster (1.5s). Critical: rapid (0.8s). Shows overall status text and connection count.
- **Uptime card** — 30-day bar visualization + percentage with framer-motion counter
- **Integration Health cards** — Grid of cards per provider with sparkline + status dot + last checked time
- **Recent Incidents timeline** — Vertical timeline with colored dots and resolution status

**Copy that communicates action** (not generic status page language):
- Healthy: "GitHub, Slack, Linear — all connected" (lists actual providers)
- Degraded: "GitHub connection is slow" (specific, actionable)
- Critical: "GitHub and Slack are not responding" (names the providers)

**Empty states:**
- No integrations connected: Illustration (abstract node graph) + "Connect an integration to start tracking health" + CTA to `/integrations`
- Connected but < 1 hour of data: "Collecting data..." with subtle pulse animation + "Health metrics will appear after your first scheduled check (~30 minutes)"
- All healthy, zero incidents: Shield icon + "No incidents recorded — your integrations have been stable" (positive confirmation)

**Responsive behavior:**
- Desktop (>1200px): Full bento grid as designed
- Tablet (768-1199px): Status + Uptime stack full-width, Integration cards become 2-column
- Mobile (<768px): All cells stack vertically, uptime bars get larger touch targets

Uses:
- `framer-motion` only (no GSAP in this component — single animation runtime for performance)
- `motion.span` with `spring` transition for counter roll-up (replaces GSAP snap)
- Stagger: 80-100ms between bento cells (slightly slower than list items — cells are larger)
- Existing `StatusPulse` component (extended with `size="lg"` variant)
- Existing `Card` component (variant: `interactive`) for grid cells
- `usePoll()` hook for 60-second refresh
- All animations respect `prefers-reduced-motion` (render final values immediately, no stagger)

#### 6g. Uptime bar component
**File**: `apps/web/src/components/integrations/uptime-bar.tsx` (new)
**Changes**: 30 thin vertical bars representing daily uptime.

- Green: 100% uptime day
- Amber: Partial downtime (1-30min)
- Red: Significant downtime (30min+)
- Gray: No data / not connected
- Accessibility: Color paired with aria-label per bar ("May 5: 100% uptime", "May 8: 15 minutes downtime")
- Stagger animation on bars (80ms per bar, left to right) — respects prefers-reduced-motion

**Responsive behavior:**
- Desktop (>768px): 30 bars, hover tooltip with date + uptime % + incident details
- Tablet: 30 bars, tap-to-show tooltip (no hover on touch)
- Mobile (<640px): Collapse to 4 summary bars (Week 1, Week 2, Week 3, Week 4) with larger 44px touch targets, or horizontal scroll container with 16px-wide bars

#### 6h. Incident timeline component
**File**: `apps/web/src/components/integrations/incident-timeline.tsx` (new)
**Changes**: Vertical timeline component for recent incidents.

- Dot colors: resolved (green), active (red + pulse), investigating (amber + pulse)
- **Expand affordance**: Small chevron-right icon (12px, `text-content-tertiary`) that rotates to chevron-down on expand. Hover shows `bg-surface-tertiary/50` tint for interactivity signal.
- Expanded content: cause, duration, affected rules, resolution steps
- ARIA: `aria-expanded="true|false"` on each trigger element
- Expand animation: framer-motion `AnimatePresence` height animation (matching notification-center pattern)
- Empty state: shield icon + "No incidents recorded — your integrations have been stable"
- Uses existing `HealthTransitionHistory` data source

#### 6i. Add observability tab to integrations page
**File**: `apps/web/src/app/(dashboard)/integrations/page.tsx`
**Changes**: Add a "Health" tab that shows the observability dashboard alongside existing "Connections" tab. Tab label shows a warning badge when any integration is degraded.

#### 6j. Dashboard health indicator widget
**File**: `apps/web/src/components/dashboard/integration-health-widget.tsx` (new)
**Changes**: Compact widget for the main dashboard showing at-a-glance integration health.

- Copy uses specific provider names: "GitHub, Slack — all connected" or "GitHub connection is slow"
- Mini status dots per connected provider
- "Last checked: 3 min ago" timestamp
- Click navigates to `/integrations?tab=health` observability view
- Uses `StatusPulse` component with appropriate state
- **Actionable guidance when degraded**: Shows inline "Reconnect" or "Check status" link

#### 6k. Add health widget to dashboard page
**File**: `apps/web/src/app/(dashboard)/dashboard/page.tsx`
**Changes**: Import and render `IntegrationHealthWidget` in the dashboard grid.

#### 6l. Feature discovery for new capabilities
**File**: `apps/web/src/components/notifications/notification-center.tsx`
**Changes**: On first render after deployment (check a version flag in localStorage), show a brief "What's new" badge on the integrations tab and a one-time notification: "New: Integration health monitoring is now active. View your dashboard."

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `IntegrationHealthSweepCron`: Checks active integrations with concurrency limit, overlap guard prevents concurrent runs, skips null-status integrations
- `getHealthOverview`: Returns correct overall status (healthy/degraded/critical), calculates uptime correctly from transitions, limits query results
- Structured logs include correct fields (provider, durationMs, check, orgId)
- Uptime bar component renders correct colors and aria-labels for each day's health status
- Incident timeline renders expand chevron and responds to keyboard interaction

#### Integration Tests:
- Health sweep cron detects unhealthy integration → triggers notification via existing transition logic
- Health overview endpoint returns aggregated data correctly
- Health sweep overlap guard: second invocation during active sweep is no-op

### Success Criteria:

#### Automated Verification:
- [ ] Tests written and passing
- [ ] Type checking passes
- [ ] Health sweep cron registered and running with overlap guard
- [ ] All components pass accessibility lint (aria attributes, color contrast)

#### Manual Verification:
- [ ] Observability dashboard renders with bento grid layout
- [ ] Empty state shows when no integrations connected (with CTA)
- [ ] "Collecting data" state shows for newly connected integrations
- [ ] Counter rolls up on dashboard load (framer-motion, not GSAP)
- [ ] Uptime bars animate in with stagger on desktop; collapse to summaries on mobile
- [ ] Integration health widget visible on main dashboard with specific provider names
- [ ] Health sweep detects degraded integration within 30 minutes
- [ ] Incident timeline shows expand chevron + keyboard accessible
- [ ] Tab label shows warning badge when integration is degraded
- [ ] All animations disabled when prefers-reduced-motion is set
- [ ] "What's new" badge appears once for existing users

---

## Performance Considerations

1. **Dunning verification cron** — Limited to 100 orgs per sweep (ordered by oldest failure first). BullMQ availability probe at start short-circuits if Redis is down. Overlap guard prevents concurrent execution.
2. **Health sweep cron** — Limited to 200 integrations per sweep. Uses concurrency of 3 (not sequential) to reduce worst-case from 10 minutes to ~3.5 minutes. Overlap guard prevents concurrent execution. Each check has existing 3-second timeout.
3. **fetchData timeout** — 30s timeout prevents unbounded waits. Timer is cleaned up in `finally` block to prevent memory leaks.
4. **reconciliationJobs cap** — Simple Map.size check is O(1). Existing 90-second auto-cleanup means normal operation stays well under 50.
5. **Frontend polling** — Observability dashboard uses same 60s poll interval as existing health components. No WebSocket overhead.
6. **Structured logs** — Lightweight JSON fields appended to existing log calls. No external metrics infrastructure dependency.
7. **Single animation runtime** — Frontend components use framer-motion only (no GSAP mixing) to avoid dual-runtime paint competition and reduce bundle weight.

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | Dunning cron iterates orgs but only reads + conditionally enqueues (no batch DB update needed). Health sweep loop calls checkHealth which may write transition records — this is acceptable because each write is for a distinct org:provider pair (not batch-updating same rows). Direct notification fallback uses batch `db.insert(notifications).values([...])` for all recipients in a single query. |
| QR-002: All queries must have limits | Yes | Dunning cron: `.limit(100)`. Health sweep: `.limit(200)`. Health overview: `.limit(20)` for integrations, `.limit(50)` for transitions. Owner query: `.limit(1)`. Org members fallback: `.limit(10)`. |
| QR-003: No raw parseInt | No | N/A — no user input parsing in this work. |
| QR-004: JSONB typed access | No | N/A — no JSONB access introduced. |
| QR-005: Rate limiting fails closed | No | N/A — no new rate limiting introduced. Existing reconciliation cap throws, not fails open. |
| QR-006: Dedup/idempotency TTL | Yes | Notification suppression keys use TTL-based windows (1-6 hours). New partial_scan suppression uses 30-min window. Direct DB fallback notifications do not have built-in suppression but this is documented as a known tradeoff of the degraded fallback path. |
| QR-007: Token validation format | No | N/A — no token handling. |
| QR-008: Public endpoints rate limited | No | N/A — no new public endpoints. Health overview is authenticated. |
| QR-009: Fire-and-forget ERROR logging | Yes | All `.catch()` blocks upgraded from warn to error. Dunning queue failure: ERROR. Notification queue failure: ERROR + direct fallback. Partial scan queue: ERROR. Rule-recovered notification: upgraded to ERROR (Phase 4b-2). Integration notification: already uses `.catch(log.error)`. |
| QR-010: Loops/waits must have timeouts | Yes | fetchData now has 30s timeout via Promise.race. Health sweep uses existing 3s timeout per check + concurrency limit ensures bounded total time. Dunning cron iterates finite `.limit(100)` result set with BullMQ probe guard. |
| QR-011: DB commit before fallible side-effects | Yes | In `handlePaymentFailed`: DB update (line 536) precedes queue scheduling. This is acceptable because the dunning verification cron acts as a compensation mechanism — if queue fails, cron re-enqueues within 6 hours. Documented as intentional in "Known Limitations" section. |
| QR-012: No hardcoded string literals | Yes | Removed `?? 19` hardcoded fallback. Replaced with shared `getPlanPrice()` utility. Status strings like `'past_due'`, `'active'` already exist as patterns throughout billing module (accepted — tracked in #388). |
| QR-013: Centralized config | Yes | `FETCH_DATA_TIMEOUT_MS` defined as static class constant. `MAX_RECONCILIATION_JOBS` as static constant. Cron schedules use string literals (NestJS @Cron pattern — standard practice). No `process.env` usage. |
| QR-014: Distinct states | No | N/A — no new status fields. |
| QR-015: Bulk-load before loop | Yes | Dunning cron loads all orgs first, then iterates. Worker timeout handler already bulk-loads rule names before iterating (line 402-404). Health sweep loads all integrations first. |

## Migration Notes

- No database schema changes required. All data stored in existing tables (`notifications`, `integrationHealthTransitions`, `organizations`).
- New cron jobs (`DunningVerificationCron`, `IntegrationHealthSweepCron`) register automatically via NestJS module providers.
- New frontend components are additive — no breaking changes to existing UI.
- The `fetchData` timeout change may cause existing slow-but-successful calls to start timing out. The 30-second limit is generous enough to avoid false positives in normal operation.
- `notification-triggers` queue registration in pr-health module is additive (queue already exists globally, this just allows injection in a new service).
- Stripe Elements dark mode: pass `appearance: { theme: 'night' }` when user's color scheme is dark (detect via theme context or `window.matchMedia`).

## References

- Original ticket: GitHub Issue #389
- Reviews: `.context/issue-389-reviews.md`
- Quality rules: `docs/context/quality-rules.md`
- Audit baseline: `docs/context/audit-baseline.md`
- Dev workflow: `docs/context/dev-workflow.md`
- Similar pattern (health check timeout): `apps/api/src/modules/integrations/integrations.service.ts:289-301`
- Similar pattern (BullMQ cron): `apps/api/src/modules/billing/billing-reconciliation.cron.ts`
- Similar pattern (notification trigger): `apps/api/src/modules/notifications/notification-trigger.processor.ts:473-497`
- Similar pattern (cron overlap guard): N/A — this plan introduces the pattern
