## AI Context Summary

- **Purpose**: Fix race condition in approval retry that allows duplicate action execution, add proper state machine locking, retry limits, user-friendly error surfacing, accessible inline retry UX, and multi-user state sync
- **Use When**: Implementing the fix for issue #278 — approval retry duplicate execution
- **Key Components**: approvals.service.ts, approvals schema, ApprovalSummary type, approval-banner.tsx, approvals/page.tsx, api-client.ts
- **Critical Dependencies**: Drizzle ORM, PostgreSQL atomic UPDATE, shared types package
- **Common Patterns**: Atomic UPDATE-as-lock (same as approve/deny flows), optimistic UI locking, setTimeout-based polling for state sync
- **Related Files**: `apps/api/src/modules/approvals/approvals.service.ts:300-338`, `packages/db/src/schema/approvals.ts`, `packages/shared/src/types/approval.ts`, `apps/web/src/components/approvals/approval-banner.tsx`, `apps/web/src/app/(dashboard)/approvals/page.tsx`

# Fix Approval Retry Race Condition — Issue #278

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phase 4

## Overview

The `retryExecution` function uses `UPDATE SET status='approved_execution_failed' WHERE status='approved_execution_failed'` — an identity update that doesn't lock. Two concurrent retry requests both pass and execute the action twice, causing duplicate side effects.

The correct pattern already exists in the same file: `approve()` (line 116) uses `SET status='processing' WHERE status='pending'` — a proper state transition that only one concurrent caller can win. This fix mirrors that pattern by introducing a `'retrying'` status.

Beyond the backend fix, the frontend needs inline retry UX (replacing dismissible toasts), user-friendly error messages, retry count visibility, multi-user state sync via polling, accessible state announcements, and proper micro-interactions with reduced-motion support.

## Current State Analysis

### Backend (`approvals.service.ts:300-338`)
- Identity UPDATE: `SET status='approved_execution_failed' WHERE status='approved_execution_failed'` — always matches, no lock
- On success: sets `status='approved'`, `executedAt=now()`
- On failure: throws error but doesn't update DB — status stays as `approved_execution_failed` (good for re-retry, but no count tracking)
- No retry limit — infinite retries possible
- No error reason stored — user gets "action failed" with no detail
- No audit trail for retries

### Frontend
- **approval-banner.tsx (line 62-73)**: Retry lives inside a toast action button — dismissible, not persistent, no guard against double-click beyond toast disappearing
- **approvals/page.tsx (line 814-837)**: History tab has a retry button with `retryingId` state — better (disables button during request), but no polling, no multi-user sync, no retry count display
- No inline retry UI when `status === 'approved_execution_failed'`

### Schema (`packages/db/src/schema/approvals.ts`)
- `status` is declared `varchar(20)` in Drizzle but production column is wider (existing `'approved_execution_failed'` at 25 chars already works). Drizzle schema should be updated to `varchar(50)` for future headroom.
- No `retryCount`, `lastRetryAt`, or `lastError` columns

### Key Discoveries
- `approve()` at line 116-126 uses the correct lock pattern — proven reference
- Test at line 438-449 explicitly documents this as a "known limitation"
- Three retry call sites: approval-banner toast, approvals page history tab, approvals page batch approve toast
- `ApprovalSummary` type in shared package needs new fields
- The `approve()` flow at line 147 stores `executionError` into `ruleSnapshot` but not into a dedicated column — the initial execution failure has no `lastError` capture

## What We're NOT Doing

- WebSocket real-time updates (setTimeout-based polling is sufficient for now)
- "Retried by [Name]" attribution (would require tracking retry actor — future enhancement)
- Automated recovery of previously-duplicated executions (requires manual data audit)
- Changing the `approve()` flow itself (already correct)
- Adding a separate "retry history" table (retryCount + lastError on the approval row is sufficient)
- Undo/cancel for in-progress retries (actions are fast and admin-only; reversible via disable)

## Implementation Approach

Four phases, each independently testable:
1. **Schema + Types** — Add columns, widen status varchar, update shared types (foundation)
2. **Backend Fix** — Proper locking, retry limits, error capture + classification, stale recovery cron, expiry guard
3. **Frontend** — Inline retry UX, polling with backoff, user-friendly error display, accessibility, micro-interactions
4. **Tests** — Fix documented limitation test, add concurrency + limit + recovery tests

---

## Phase 1: Schema & Types

### Overview
Add `retryCount`, `lastRetryAt`, and `lastError` columns to the approvals table. Widen `status` varchar to match reality. Update the `ApprovalSummary` shared type to include new fields and the `'retrying'` status.

### Implementation

#### 1. Database Schema
**File**: `packages/db/src/schema/approvals.ts`
**Changes**: Widen `status` column to `varchar(30)` for schema accuracy (existing production column already stores 25-char values), add three new columns.

```typescript
import { pgTable, uuid, varchar, text, jsonb, timestamp, index, integer } from 'drizzle-orm/pg-core';
```

Update status column definition:
```typescript
status: varchar('status', { length: 50 }).notNull().default('pending'),
```

Add after `executedAt` field (line 26):
```typescript
retryCount: integer('retry_count').notNull().default(0),
lastRetryAt: timestamp('last_retry_at', { withTimezone: true }),
lastError: text('last_error'),
```

#### 2. Drizzle Migration
**Action**: Two-step migration process (same pattern as existing `0031_approval_expiry_index.sql`):

**Step 1**: Run `pnpm --filter @tinyops/db drizzle-kit generate` to produce the column migration. This will generate:
```sql
ALTER TABLE "approvals" ALTER COLUMN "status" TYPE varchar(50);
ALTER TABLE "approvals" ADD COLUMN "retry_count" integer NOT NULL DEFAULT 0;
ALTER TABLE "approvals" ADD COLUMN "last_retry_at" timestamp with time zone;
ALTER TABLE "approvals" ADD COLUMN "last_error" text;
```

**Step 2**: Create a separate hand-written raw SQL migration file (Drizzle's index API does NOT support partial indexes with WHERE clauses — confirmed by existing comment in `approvals.ts:32-34` and precedent in `0031_approval_expiry_index.sql`):

**File**: `packages/db/src/migrations/0033_approval_retrying_index.sql`
```sql
CREATE INDEX idx_approvals_retrying ON approvals(last_retry_at) WHERE status = 'retrying';
```

The partial index supports the stale recovery cron query (`WHERE status='retrying' AND last_retry_at < threshold`). It is lightweight since `'retrying'` rows should be extremely rare at any point in time.

**Deploy order**: Run migration first, then deploy new application code. Drizzle only includes fields explicitly set in `.values()`, so pre-deploy inserts without `retryCount` will use the column default (0).

#### 3. Shared Types
**File**: `packages/shared/src/types/approval.ts`
**Changes**: Add `'retrying'` to status union, add new fields

```typescript
export interface ApprovalSummary {
  id: string;
  orgId: string;
  ruleId: string;
  requestedBy: string;
  actionType: string;
  status: 'pending' | 'approved' | 'denied' | 'expired' | 'cancelled' | 'approved_execution_failed' | 'retrying';
  notes?: string | null;
  ruleSnapshot?: { name: string; mode?: string; yamlSource?: string } | null;
  expiresAt: string;
  createdAt: string;
  resolvedAt?: string | null;
  resolvedBy?: string | null;
  retryCount?: number;
  lastRetryAt?: string | null;
  lastError?: string | null;
}
```

#### 4. Update `getApproval` Return Type in API Client
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Ensure `getApproval` returns typed data for polling:

```typescript
getApproval: (id: string) =>
  request<ApprovalSummary>(`/api/approvals/${id}`),
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- Type compilation test: verify `ApprovalSummary` accepts `'retrying'` status

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/db drizzle-kit generate` produces migration without errors
- [ ] Migration SQL applies cleanly (run `db:migrate`)
- [ ] TypeScript compilation passes across all packages (`pnpm build`)

#### Manual Verification
- [ ] New columns visible in database after migration
- [ ] Existing approval operations still work (approve, deny, cancel)

---

## Phase 2: Backend Fix

### Overview
Fix the race condition with proper state transition locking. Add atomic retry limit enforcement, error classification for user-friendly messages, audit logging, notifications, expiry guard, stale retry recovery cron, and post-execution failure resilience.

### Implementation

#### 1. Error Classification Utility
**File**: `apps/api/src/modules/approvals/classify-retry-error.ts` (new file)
**Changes**: Map raw error messages to user-friendly descriptions. Store raw error in audit metadata for debugging; store classified message in `lastError` for user display.

**Design decision**: Classification is done at write-time (server stores user-friendly text in `lastError`). The raw error is preserved in the audit log's `metadata.rawError` field. This means re-classifying existing errors requires a data migration, but is simpler than runtime classification which would need the raw error stored alongside. Accepted trade-off: classification improvements only apply to new errors going forward.

```typescript
export function classifyRetryError(rawError: string): string {
  const lower = rawError.toLowerCase();

  if (lower.includes('econnrefused') || lower.includes('enotfound') || lower.includes('socket hang up'))
    return 'Could not reach the integration service. It may be temporarily unavailable.';

  if (lower.includes('timeout') || lower.includes('timedout'))
    return 'The action took too long to complete. Try again in a moment.';

  if (lower.includes('403') || lower.includes('forbidden') || lower.includes('insufficient_scope'))
    return 'Permission denied. Your integration credentials may have expired or lack the required scope.';

  if (lower.includes('401') || lower.includes('unauthorized'))
    return 'Authentication failed. Your integration token may need to be refreshed.';

  if (lower.includes('404') || lower.includes('not found'))
    return 'The target resource was not found. It may have been deleted or renamed.';

  if (lower.includes('rate limit') || lower.includes('429'))
    return 'Rate limit exceeded. Wait a few minutes before retrying.';

  return 'Something went wrong. If this continues after retrying, check your integration settings.';
}
```

#### 2. Fix `retryExecution` Method
**File**: `apps/api/src/modules/approvals/approvals.service.ts`
**Changes**: Replace the identity UPDATE with proper locking. Make retry limit atomic in the WHERE clause. Add error classification, expiry guard, post-execution write resilience, and proper status code consistency (409 for all state conflicts).

Replace lines 300-338 with:

```typescript
private static readonly MAX_RETRIES = 3;
private static readonly RETRY_STALE_MINUTES = 15;

async retryExecution(approvalId: string, orgId: string, actorId: string) {
  const db = getDb();

  // Pre-check for user-friendly error messages (not relied on for correctness)
  const [existing] = await db
    .select({
      retryCount: approvals.retryCount,
      status: approvals.status,
      expiresAt: approvals.expiresAt,
    })
    .from(approvals)
    .where(and(eq(approvals.id, approvalId), eq(approvals.orgId, orgId)))
    .limit(1);

  if (!existing) {
    throw new AppException({
      code: 'NOT_FOUND',
      message: 'Approval not found',
      status: HttpStatus.NOT_FOUND,
      recoverable: false,
    });
  }

  if (existing.status === 'retrying') {
    throw new AppException({
      code: 'CONFLICT',
      message: 'A retry is already in progress',
      status: HttpStatus.CONFLICT,
    });
  }

  if (existing.status !== 'approved_execution_failed') {
    throw new AppException({
      code: 'CONFLICT',
      message: 'Approval is not in a retryable state',
      status: HttpStatus.CONFLICT,
    });
  }

  if (existing.retryCount >= ApprovalsService.MAX_RETRIES) {
    throw new AppException({
      code: 'CONFLICT',
      message: `Maximum retry attempts (${ApprovalsService.MAX_RETRIES}) exceeded. Check your integration settings.`,
      status: HttpStatus.CONFLICT,
      recoverable: false,
    });
  }

  if (existing.expiresAt < new Date()) {
    throw new AppException({
      code: 'CONFLICT',
      message: 'This approval has expired and can no longer be retried',
      status: HttpStatus.CONFLICT,
    });
  }

  // Atomic lock — only one concurrent caller wins.
  // retryCount < MAX_RETRIES in WHERE makes the limit atomic (prevents TOCTOU gap).
  const [claimed] = await db
    .update(approvals)
    .set({ status: 'retrying', lastRetryAt: new Date() })
    .where(
      and(
        eq(approvals.id, approvalId),
        eq(approvals.orgId, orgId),
        eq(approvals.status, 'approved_execution_failed'),
        sql`${approvals.retryCount} < ${ApprovalsService.MAX_RETRIES}`,
      ),
    )
    .returning();

  if (!claimed) {
    throw new AppException({
      code: 'CONFLICT',
      message: 'Approval is not in a retryable state or is already being retried',
      status: HttpStatus.CONFLICT,
    });
  }

  try {
    await this.executeApprovedAction(claimed);

    // Success write — include WHERE status='retrying' to guard against cron interference.
    const [updated] = await db
      .update(approvals)
      .set({
        status: 'approved',
        executedAt: new Date(),
        retryCount: claimed.retryCount + 1,
        lastError: null,
      })
      .where(and(eq(approvals.id, approvalId), eq(approvals.status, 'retrying')))
      .returning();

    if (!updated) {
      // Cron recovered this row while execution was in flight.
      // The action succeeded but the row was reset. Log and force-correct.
      // Guard: only correct if retryCount hasn't been bumped by another concurrent retry.
      log.warn({ approvalId }, 'Retry succeeded but row was already recovered by stale cron — action was executed successfully');
      const [corrected] = await db
        .update(approvals)
        .set({ status: 'approved', executedAt: new Date(), retryCount: claimed.retryCount + 1, lastError: null })
        .where(and(eq(approvals.id, approvalId), eq(approvals.retryCount, claimed.retryCount)))
        .returning();
      if (!corrected) {
        // Another retry already progressed — our execution was redundant (idempotent, so harmless)
        log.warn({ approvalId }, 'Force-correct skipped — another retry already advanced the state');
        const [current] = await db.select().from(approvals).where(eq(approvals.id, approvalId)).limit(1);
        if (!current) {
          throw new AppException({ code: 'NOT_FOUND', message: 'Approval was deleted during retry', status: HttpStatus.NOT_FOUND, recoverable: false });
        }
        return current;
      }
      return corrected;
    }

    await this.auditWriter.write({
      orgId, actorId, action: 'approval.retry_succeeded', resourceType: 'approval',
      resourceId: approvalId, resourceName: (claimed.ruleSnapshot as any)?.name ?? null,
      metadata: { actionType: claimed.actionType, ruleId: claimed.ruleId, attempt: claimed.retryCount + 1 },
    });

    const ruleName = (claimed.ruleSnapshot as any)?.name ?? 'a rule';
    this.notificationsService.notify({
      orgId,
      category: 'approvals',
      title: `Retry succeeded: ${ruleName}`,
      body: `The action was successfully retried and is now active.`,
      actionUrl: `${appConfig.frontendUrl}/approvals/${approvalId}`,
      resourceType: 'approval',
      resourceId: approvalId,
      severity: 'success',
      recipients: await this.recipientResolver.resolve(orgId, 'approvals'),
    }).catch((error) => log.warn({ error: String(error) }, 'Failed to send retry success notification'));

    return updated;
  } catch (error) {
    const rawError = error instanceof Error ? error.message : String(error);
    const userFriendlyError = classifyRetryError(rawError);

    // Failure write — wrap in try/catch to avoid masking the original error.
    // Include WHERE status='retrying' to guard against cron interference.
    try {
      await db
        .update(approvals)
        .set({
          status: 'approved_execution_failed',
          retryCount: claimed.retryCount + 1,
          lastError: userFriendlyError,
        })
        .where(and(eq(approvals.id, approvalId), eq(approvals.status, 'retrying')));
    } catch (dbError) {
      log.error({ dbError: String(dbError), originalError: rawError, approvalId }, 'Failed to write retry failure state');
    }

    await this.auditWriter.write({
      orgId, actorId, action: 'approval.retry_failed', resourceType: 'approval',
      resourceId: approvalId, resourceName: (claimed.ruleSnapshot as any)?.name ?? null,
      metadata: { actionType: claimed.actionType, ruleId: claimed.ruleId, attempt: claimed.retryCount + 1, rawError },
    }).catch(() => {});

    // Send notification (with email) when max retries reached after this failure
    if (claimed.retryCount + 1 >= ApprovalsService.MAX_RETRIES) {
      const ruleName = (claimed.ruleSnapshot as any)?.name ?? 'a rule';
      this.notificationsService.notify({
        orgId,
        category: 'approvals',
        title: `Max retries reached: ${ruleName}`,
        body: `The action failed after ${ApprovalsService.MAX_RETRIES} attempts. Please check your integration settings.`,
        actionUrl: `${appConfig.frontendUrl}/settings/integrations`,
        resourceType: 'approval',
        resourceId: approvalId,
        severity: 'danger',
        recipients: await this.recipientResolver.resolve(orgId, 'approvals'),
        emailTemplateId: 'approval-response',
        emailSubject: `Action failed: ${ruleName} — max retries reached`,
        emailData: {
          status: 'approved',
          ruleName,
          responderName: 'System',
          respondedAt: new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }),
          executionStatus: 'max_retries_reached',
          approvalId,
          appUrl: appConfig.frontendUrl,
        },
      }).catch((err) => log.warn({ error: String(err) }, 'Failed to send max-retries notification'));
    }

    throw new AppException({
      code: 'SERVICE_UNAVAILABLE',
      message: userFriendlyError,
      status: HttpStatus.BAD_GATEWAY,
    });
  }
}
```

#### 3. Capture `lastError` on Initial Execution Failure (in `approve()`)
**File**: `apps/api/src/modules/approvals/approvals.service.ts`
**Changes**: In the `approve()` method's catch block (around line 147), write `lastError` to the DB alongside `approved_execution_failed` status so the first failure also has error context.

In the `approve()` method, update the `executionError` handling (around line 155-167):
```typescript
const [updated] = await db
  .update(approvals)
  .set({
    status: finalStatus,
    resolvedAt: new Date(),
    resolvedBy: responderId,
    executedAt,
    lastError: executionError ? classifyRetryError(executionError) : null,
    ...(executionError && {
      ruleSnapshot: { ...(existing.ruleSnapshot as any), executionError },
    }),
  })
  .where(eq(approvals.id, approvalId))
  .returning();
```

#### 4. Stale Retry Recovery Cron
**File**: `apps/api/src/modules/approvals/approvals.service.ts`
**Changes**: Add a new cron method after `sendExpiryReminders` (line 563). Use 15-minute threshold to avoid interfering with legitimately running retries.

```typescript
@Cron('*/5 * * * *')
async recoverStaleRetries() {
  const db = getDb();
  const staleThreshold = new Date(Date.now() - ApprovalsService.RETRY_STALE_MINUTES * 60 * 1000);

  const recovered = await db
    .update(approvals)
    .set({
      status: 'approved_execution_failed',
      retryCount: sql`${approvals.retryCount} + 1`,
      lastError: 'The retry timed out. You can try again.',
    })
    .where(
      and(
        eq(approvals.status, 'retrying'),
        lt(approvals.lastRetryAt, staleThreshold),
      ),
    )
    .returning();

  if (recovered.length > 0) {
    log.warn({ count: recovered.length, ids: recovered.map((r) => r.id) }, 'Recovered stale retrying approvals');
  }

  return recovered.length;
}
```

#### 5. Idempotency Requirement Documentation
**File**: `apps/api/src/modules/approvals/approvals.service.ts`
**Changes**: Add a comment above `executeApprovedAction` documenting the idempotency requirement:

```typescript
// All action handlers MUST be idempotent. The retry mechanism and stale recovery cron
// mean an action could execute more than once in edge cases (e.g., action succeeds but
// DB write fails, cron resets row, user retries again). Current action (setMode) is
// idempotent. Future action types must maintain this guarantee.
private async executeApprovedAction(approval: {
  orgId: string;
  ruleId: string;
  actionType: string;
}) {
  if (approval.actionType === 'enable_production_rule') {
    await this.rulesService.setMode(approval.ruleId, approval.orgId, 'live');
  }
}
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- `retryExecution` sets status to `'retrying'` before executing action
- `retryExecution` rejects with 409 + `code: 'CONFLICT'` when status is already `'retrying'`
- `retryExecution` rejects with 409 + `code: 'CONFLICT'` when status is not `'approved_execution_failed'`
- `retryExecution` rejects with 409 + `code: 'CONFLICT'` when `retryCount >= 3` (atomic in WHERE clause)
- `retryExecution` rejects with 409 when approval has expired (atomic expiry check)
- `retryExecution` rejects with 409 when approval has expired
- `retryExecution` increments `retryCount` on both success and failure
- `retryExecution` stores classified (user-friendly) `lastError` on failure, clears it on success
- `retryExecution` stores raw error in audit metadata
- `retryExecution` sets `lastRetryAt` timestamp
- `retryExecution` writes audit event on success and failure
- `retryExecution` sends notification to all approvers on success (not just requester)
- `retryExecution` sends max-retries notification with email template when limit reached
- `retryExecution` returns 502 + `code: 'SERVICE_UNAVAILABLE'` on execution failure (not 400)
- `retryExecution` force-correct fallback guards against concurrent retryCount advancement
- `retryExecution` handles failure-path DB write error gracefully (logs, still throws original)
- `retryExecution` success write includes `WHERE status='retrying'` (guards against cron)
- `classifyRetryError` maps ECONNREFUSED to friendly message
- `classifyRetryError` maps timeout to friendly message
- `classifyRetryError` maps 403/401 to credential-related message
- `classifyRetryError` returns generic fallback for unknown errors
- `recoverStaleRetries` resets `'retrying'` rows older than 15 minutes back to `'approved_execution_failed'`
- `recoverStaleRetries` increments `retryCount` on recovered rows (counts as a spent attempt)
- `recoverStaleRetries` sets user-friendly `lastError` ("The retry timed out...")
- `recoverStaleRetries` does not touch `'retrying'` rows younger than 15 minutes
- `recoverStaleRetries` returns the count of recovered rows
- `getFailedForRule` returns the most recent `approved_execution_failed` or `retrying` approval for a rule
- `getFailedForRule` returns null when no failed approval exists

#### Test Factory Update
**File**: `apps/api/src/test/factories/approval.factory.ts`
**Changes**: Add default values for new columns so tests don't get `undefined`:
```typescript
retryCount: 0,
lastRetryAt: null,
lastError: null,
```

### Success Criteria

#### Automated Verification
- [ ] All unit tests pass
- [ ] TypeScript compilation passes
- [ ] Linting passes

#### Manual Verification
- [ ] Retry endpoint returns 409 when called while another retry is in progress
- [ ] Retry endpoint returns 409 when approval has expired
- [ ] After 3 failed retries, endpoint returns 409 with "Maximum retry attempts exceeded"
- [ ] Successful retry sets status to `'approved'` and clears `lastError`
- [ ] Failed retry stores user-friendly error message (not raw ECONNREFUSED)
- [ ] Audit log contains raw error for debugging

---

## Phase 3: Frontend

### Overview
Replace toast-based retry with inline retry UI. Add polling with backoff (setTimeout-based, not setInterval), user-friendly error display, accessibility announcements, consistent retry button patterns, and proper micro-interactions with reduced-motion support.

### Implementation

#### 1. Shared `RetryButton` Component
**File**: `apps/web/src/components/approvals/retry-button.tsx` (new file)
**Changes**: Extract a shared retry button atom used in both the banner and history tab for consistency.

```tsx
'use client';

import { RotateCcw, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface RetryButtonProps {
  isRetrying: boolean;
  onClick: () => void;
  size?: 'sm' | 'default';
}

export function RetryButton({ isRetrying, onClick, size = 'sm' }: RetryButtonProps) {
  return (
    <Button
      size={size}
      variant="ghost"
      disabled={isRetrying}
      className="transition-transform active:scale-[0.97]"
      onClick={onClick}
      aria-label={isRetrying ? 'Retrying action' : 'Retry failed action'}
    >
      {isRetrying ? (
        <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Retrying...</>
      ) : (
        <><RotateCcw className="h-3.5 w-3.5" /> Retry</>
      )}
    </Button>
  );
}
```

#### 2. New `ApprovalRetryBanner` Component (Separate from Pending Banner)
**File**: `apps/web/src/components/approvals/approval-retry-banner.tsx` (new file)
**Why**: The existing `ApprovalBanner` is only mounted for pending approvals (the parent in `rules/[id]/page.tsx` uses `getPendingApprovalForRule` which filters `WHERE status='pending'`). After approval + execution failure, the parent calls `onResolved()` → sets `pendingApproval = null` → unmounts the banner. Therefore, the inline retry UI CANNOT live inside `ApprovalBanner`. It needs a separate component mounted by the parent based on a different query (`getApproval` or a new `getFailedApprovalForRule` endpoint).

**Mounting strategy**: The rule detail page (`rules/[id]/page.tsx`) will:
1. Keep the existing `pendingApproval` state for the pending banner (no change)
2. Add a new `failedApproval` state for the retry banner
3. Fetch `failedApproval` via `apiClient.getFailedApprovalForRule(ruleId)` (new API method)
4. When `handleApprove` returns `approved_execution_failed`, set `failedApproval` from the response and call `onResolved()` (which correctly unmounts the pending banner)
5. Render `{failedApproval && <ApprovalRetryBanner approval={failedApproval} ... />}`

**New API method** (add to api-client.ts):
```typescript
getFailedApprovalForRule: (ruleId: string) =>
  request<ApprovalSummary | null>(`/api/approvals/for-rule/${ruleId}/failed`),
```

**New controller endpoint** (add to approvals.controller.ts):
```typescript
@Get('for-rule/:ruleId/failed')
async getFailedForRule(
  @Req() req: AuthenticatedRequest,
  @Param('ruleId') ruleId: string,
) {
  return this.approvalsService.getFailedForRule(ruleId, req.user.orgId) ?? {};
}
```

**New service method** (add to approvals.service.ts):
```typescript
async getFailedForRule(ruleId: string, orgId: string) {
  const db = getDb();
  const [failed] = await db
    .select()
    .from(approvals)
    .where(
      and(
        eq(approvals.ruleId, ruleId),
        eq(approvals.orgId, orgId),
        sql`${approvals.status} IN ('approved_execution_failed', 'retrying')`,
      ),
    )
    .orderBy(desc(approvals.createdAt))
    .limit(1);
  return failed ?? null;
}
```

**The new `ApprovalRetryBanner` component** (dedicated to retry states):

New imports (none assumed to "already exist"):
```typescript
'use client';

import { useState, useEffect, useRef } from 'react';
import { useReducedMotion, motion } from 'framer-motion';
import { Check, Loader2 } from 'lucide-react';
import Link from 'next/link';
import { apiClient, ApiError } from '@/lib/api-client';
import { showErrorToast } from '@/lib/error-toast';
import { RetryButton } from './retry-button';
```

Props interface for the new `ApprovalRetryBanner`:
```typescript
interface ApprovalRetryBannerProps {
  approval: {
    id: string;
    status: string;
    actionType: string;
    retryCount?: number;
    lastRetryAt?: string | null;
    lastError?: string | null;
    ruleSnapshot?: { name?: string } | null;
  };
  ruleName: string;
  onResolved?: () => void; // Called when retry succeeds (parent can clear failedApproval state)
}
```

**State and reduced-motion setup**:
```typescript
const [polledStatus, setPolledStatus] = useState(approval.status);
const [polledRetryCount, setPolledRetryCount] = useState(approval.retryCount ?? 0);
const [polledError, setPolledError] = useState(approval.lastError ?? null);
const [isRetrying, setIsRetrying] = useState(false);
const [showSuccess, setShowSuccess] = useState(false);
const [shouldShake, setShouldShake] = useState(false);
const prefersReducedMotion = useReducedMotion(); // from framer-motion (already imported)
const activeRef = useRef(true);
const successTimerRef = useRef<NodeJS.Timeout | null>(null);
```

**Polling logic** (setTimeout-based with ref-based lifecycle, backoff, visibility-aware):

The polling effect uses a `shouldPoll` state (derived from polledStatus) as a dependency. This ensures polling starts when status transitions to `'retrying'` (including after a 409) and stops when it leaves that state:

```typescript
const shouldPoll = polledStatus === 'retrying';

useEffect(() => {
  if (!shouldPoll) return;
  activeRef.current = true;
  let failCount = 0;

  const poll = async () => {
    if (!activeRef.current) return;
    if (document.visibilityState === 'hidden') {
      setTimeout(poll, 5000);
      return;
    }
    try {
      const latest = await apiClient.getApproval(approval.id);
      if (!activeRef.current) return;
      failCount = 0;
      if (latest.status !== 'retrying') {
        setPolledStatus(latest.status);
        setPolledRetryCount(latest.retryCount ?? 0);
        setPolledError(latest.lastError ?? null);
        if (latest.status === 'approved') {
          setShowSuccess(true);
          successTimerRef.current = setTimeout(() => {
            if (activeRef.current) onResolved?.();
          }, 2000);
        }
        return; // Stop polling — terminal state reached
      }
    } catch {
      failCount++;
    }
    if (!activeRef.current) return;
    const delay = Math.min(3000 * Math.pow(2, failCount), 15000);
    setTimeout(poll, delay);
  };

  const handleVisibility = () => {
    if (document.visibilityState === 'visible' && activeRef.current) poll();
  };
  document.addEventListener('visibilitychange', handleVisibility);
  setTimeout(poll, 3000);

  return () => {
    activeRef.current = false;
    document.removeEventListener('visibilitychange', handleVisibility);
    if (successTimerRef.current) clearTimeout(successTimerRef.current);
  };
}, [shouldPoll, approval.id]);
// shouldPoll is a boolean derived from polledStatus — effect only re-runs on
// false→true or true→false transitions, not on every render. This ensures:
// - Polling activates when 409 handler sets polledStatus to 'retrying'
// - Polling stops cleanly when terminal state is reached
// - No re-subscription loops (boolean is stable within each polling session)
```

**Refetch on focus** (handles navigation-away and return with fresh data):
```typescript
useEffect(() => {
  const refetchOnFocus = async () => {
    if (document.visibilityState !== 'visible') return;
    try {
      const latest = await apiClient.getApproval(approval.id);
      if (!activeRef.current) return;
      setPolledStatus(latest.status);
      setPolledRetryCount(latest.retryCount ?? 0);
      setPolledError(latest.lastError ?? null);
    } catch {}
  };
  document.addEventListener('visibilitychange', refetchOnFocus);
  return () => document.removeEventListener('visibilitychange', refetchOnFocus);
}, [approval.id]);
```

**Inline retry banner** (renders when `polledStatus === 'approved_execution_failed'`):

Design decisions:
- Single banner replaces pending banner (never stacks)
- Error message truncated with `line-clamp-2` and full text in `title` attribute
- Counter reads "X of 3 retries used" (not "Attempt 0 of 3")
- `aria-live="polite"` on status region for screen reader announcements
- `aria-busy` during retry
- Shake animation uses framer-motion `variants` gated by `prefersReducedMotion`

```tsx
{polledStatus === 'approved_execution_failed' && (
  <div
    className="rounded-xl border border-danger/30 bg-danger/[0.03] p-4 mb-6"
    aria-live="polite"
    aria-busy={isRetrying}
    role="status"
  >
    <div className="flex items-start gap-3">
      <div className="h-2.5 w-2.5 rounded-full bg-danger mt-0.5 shrink-0" />
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-content-primary">
          Execution failed {polledRetryCount > 0 && `— ${polledRetryCount} of 3 retries used`}
        </p>
        {polledError && (
          <p
            className="text-xs text-content-tertiary mt-1 line-clamp-2"
            title={polledError}
          >
            {polledError}
          </p>
        )}
        {!polledError && polledRetryCount === 0 && (
          <p className="text-xs text-content-tertiary mt-1">
            The triggered action could not complete. Try retrying.
          </p>
        )}
        <div className="flex items-center gap-3 mt-3 flex-wrap">
          {polledRetryCount < 3 ? (
            <RetryButton isRetrying={isRetrying} onClick={handleRetry} />
          ) : (
            <p className="text-xs text-content-tertiary">
              Max retries reached.{' '}
              <Link
                href={`/settings/integrations`}
                className="text-accent hover:underline"
              >
                Check your {actionTypeToIntegration(approval.actionType)} settings
              </Link>
            </p>
          )}
        </div>
      </div>
    </div>
  </div>
)}
```

**Success state** (brief inline confirmation, replaces banner, auto-dismisses):
```tsx
{showSuccess && (
  <motion.div
    initial={{ opacity: 0, scale: 0.95 }}
    animate={{ opacity: 1, scale: 1 }}
    className="rounded-xl border border-success/30 bg-success/[0.03] p-4 mb-6"
    role="status"
    aria-live="polite"
  >
    <div className="flex items-center gap-3">
      <Check className="h-4 w-4 text-success" />
      <p className="text-sm font-medium text-content-primary">
        Rule &ldquo;{approval.ruleSnapshot?.name ?? 'rule'}&rdquo; is now active
      </p>
    </div>
  </motion.div>
)}
```

**Retrying state** (shows when `polledStatus === 'retrying'`):
```tsx
{polledStatus === 'retrying' && (
  <div
    className="rounded-xl border border-edge bg-surface-secondary/30 p-4 mb-6"
    aria-live="polite"
    aria-busy="true"
    role="status"
  >
    <div className="flex items-center gap-3">
      <Loader2 className="h-4 w-4 animate-spin text-content-tertiary" />
      <p className="text-sm text-content-secondary">Retrying action...</p>
    </div>
  </div>
)}
```

**`handleRetry` function** with 409 handling (no optimistic status, avoids flicker on fast failures):
```typescript
const handleRetry = async () => {
  setIsRetrying(true);
  try {
    const result = await apiClient.retryApprovalExecution(approval.id);
    // Immediate local update from API response
    setPolledStatus(result.status);
    setPolledRetryCount(result.retryCount ?? 0);
    setPolledError(result.lastError ?? null);
    if (result.status === 'approved') {
      setShowSuccess(true);
      successTimerRef.current = setTimeout(() => {
        if (activeRef.current) onResolved?.();
      }, 2000);
    } else if (result.status === 'retrying') {
      // Should not happen (API waits for execution), but handle gracefully
      setPolledStatus('retrying');
    }
  } catch (err) {
    // Handle 409: another user is already retrying — show inline retrying state (no toast)
    if (err instanceof ApiError && err.status === 409) {
      setPolledStatus('retrying'); // Shows inline "Retrying..." banner, starts polling
    } else {
      // Refresh from server to get latest state (retryCount may have incremented)
      try {
        const latest = await apiClient.getApproval(approval.id);
        setPolledStatus(latest.status);
        setPolledRetryCount(latest.retryCount ?? 0);
        setPolledError(latest.lastError ?? null);
      } catch {
        setPolledStatus('approved_execution_failed');
      }
      if (!prefersReducedMotion) {
        setShouldShake(true);
        setTimeout(() => setShouldShake(false), 500);
      }
      showErrorToast(err); // showErrorToast is imported from '@/lib/error-toast'
    }
  } finally {
    setIsRetrying(false);
  }
};
```

**Shake animation** (reduced-motion safe, using framer-motion — `shouldShake` and `prefersReducedMotion` are defined in the state setup above):

Applied via framer-motion on the failure banner container:
```tsx
<motion.div
  animate={shouldShake ? { x: [0, -4, 4, -2, 2, 0] } : {}}
  transition={{ duration: 0.4, ease: 'easeOut' }}
  className="rounded-xl border border-danger/30 bg-danger/[0.03] p-4 mb-6"
  aria-live="polite"
  aria-busy={isRetrying}
  role="status"
>
```

When `prefersReducedMotion` is true, `setShouldShake(true)` is never called (gated in `handleRetry` catch block), so the `animate` prop stays as `{}` — no motion occurs.

**Helper for integration-specific guidance**:
```typescript
function actionTypeToIntegration(actionType: string): string {
  if (actionType === 'enable_production_rule') return 'GitHub';
  return 'integration';
}
```

#### 3. Update `handleApprove` in `approval-banner.tsx` (the PENDING banner)
**File**: `apps/web/src/components/approvals/approval-banner.tsx`
**Changes**: Remove the toast-based retry entirely. Call `onResolved()` which unmounts this pending banner. The separate `ApprovalRetryBanner` component (mounted by parent) takes over from here.

```typescript
if (result.status === 'approved_execution_failed') {
  toast.warning('Approved, but the action failed to execute.');
  onResolved?.(); // Unmounts THIS banner; parent will mount ApprovalRetryBanner
}
```

**Parent (`rules/[id]/page.tsx`) change**: In the `onResolved` callback, after setting `pendingApproval = null`, also fetch the failed approval:
```typescript
onResolved={() => {
  setPendingApproval(null);
  // Fetch the (now-failed) approval so the retry banner appears
  apiClient.getFailedApprovalForRule(ruleId).then((failed) => {
    if (failed && 'id' in failed) setFailedApproval(failed);
  }).catch(() => {});
}}
```

And in the JSX:
```tsx
{pendingApproval && <ApprovalBanner ... />}
{failedApproval && (
  <ApprovalRetryBanner
    approval={failedApproval}
    ruleName={rule.name}
    onResolved={() => setFailedApproval(null)}
  />
)}
```

#### 4. Update `approvals/page.tsx` — History Tab Retry
**File**: `apps/web/src/app/(dashboard)/approvals/page.tsx`
**Changes**: Update the retry button in the history tab (line 814-837) to use the shared `RetryButton`, show attempt count, respect max retries, display truncated error, and handle 409.

```tsx
{item.status === 'approved_execution_failed' && (
  <div className="flex items-center gap-2">
    {(item.retryCount ?? 0) < 3 ? (
      <RetryButton
        isRetrying={retryingId === item.id}
        onClick={async () => {
          setRetryingId(item.id);
          try {
            const updated = await apiClient.retryApprovalExecution(item.id);
            toast.success('Action retried successfully');
            setHistory((prev) => prev.map((a) =>
              a.id === item.id ? { ...a, ...updated } : a
            ));
          } catch (err) {
            if (err instanceof ApiError && err.status === 409) {
              setHistory((prev) => prev.map((a) =>
                a.id === item.id ? { ...a, status: 'retrying' } : a
              ));
            } else {
              showErrorToast(err);
            }
            try {
              const refreshed = await apiClient.getApproval(item.id);
              setHistory((prev) => prev.map((a) =>
                a.id === item.id ? { ...a, ...refreshed } : a
              ));
            } catch {}
          } finally {
            setRetryingId(null);
          }
        }}
      />
    ) : (
      <span className="text-2xs text-content-tertiary">Max retries reached</span>
    )}
    <span className="text-2xs text-content-tertiary">
      {(item.retryCount ?? 0)}/3
    </span>
  </div>
)}
{item.status === 'approved_execution_failed' && item.lastError && (
  <p className="text-2xs text-danger/70 mt-1 truncate max-w-[300px]" title={item.lastError}>
    {item.lastError}
  </p>
)}
```

#### 5. Remove Toast-Based Retry from `approvals/page.tsx` Batch Approve
**File**: `apps/web/src/app/(dashboard)/approvals/page.tsx`
**Changes**: In the batch approve flow (around line 278-285), remove the toast retry action. The user can retry from the history tab.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- `RetryButton` renders spinner when `isRetrying=true`
- `RetryButton` renders RotateCcw icon when `isRetrying=false`
- `ApprovalRetryBanner` renders inline failure UI when status is `'approved_execution_failed'`
- `ApprovalRetryBanner` renders retrying state with spinner when status is `'retrying'`
- `ApprovalRetryBanner` renders success state when showSuccess is true
- `ApprovalRetryBanner` is a separate component from `ApprovalBanner` (independent lifecycle)
- Retry button is disabled during API call
- Counter shows "X of 3 retries used" (not "Attempt 0 of 3")
- When `retryCount === 0` and no `lastError`: shows generic "Try retrying" message
- Max retries reached shows integration-specific link ("Check your GitHub settings")
- Polling starts (setTimeout) when shouldPoll becomes true (`polledStatus === 'retrying'`)
- Polling stops when status changes from `'retrying'`
- Polling pauses when document is hidden
- Error message displays with `line-clamp-2` and `title` attribute
- 409 response transitions to inline "retrying" state (no toast) and starts polling
- `aria-live="polite"` is present on status region
- `aria-busy` is true during retrying state
- Shake animation does not fire when `prefersReducedMotion` is true
- Rule detail page fetches `getFailedApprovalForRule` after approve+execution failure
- Rule detail page mounts `ApprovalRetryBanner` when `failedApproval` is set
- Rule detail page unmounts `ApprovalRetryBanner` on successful retry (`onResolved`)

### Success Criteria

#### Automated Verification
- [ ] TypeScript compilation passes
- [ ] Linting passes
- [ ] Component tests pass

#### Manual Verification
- [ ] Clicking retry disables the button immediately (no double-click possible)
- [ ] Retry button shows spinner and "Retrying..." during API call
- [ ] On success: inline green confirmation "Rule [name] is now active" for 2s, then banner disappears
- [ ] On failure: user-friendly error message appears (not raw ECONNREFUSED), retry count increments
- [ ] After 3 failures: retry button replaced with "Max retries reached. Check your GitHub settings" link
- [ ] Opening approvals page in two browser tabs: first user clicks retry, second user sees "Retrying..." state within 3 seconds
- [ ] Second user sees "Retrying..." banner if another user is already retrying (409 handled silently)
- [ ] After approve+execution failure on rule page: pending banner unmounts and retry banner appears
- [ ] `lastError` text displays under failed approval items in history tab (truncated)
- [ ] Screen reader announces state changes (test with VoiceOver)
- [ ] With `prefers-reduced-motion`: no shake animation, no scale press effect
- [ ] On mobile: error messages truncate properly, action row wraps cleanly
- [ ] Navigating away and back: page re-fetches fresh state (no stale "retrying" display)

---

## Phase 4: Tests

### Overview
Fix the documented limitation test, add proper concurrency verification tests, retry limit tests, error classification tests, expiry guard tests, and stale recovery tests.

### Implementation

#### 1. Fix Limitation Test
**File**: `apps/api/src/modules/approvals/approvals.service.test.ts`
**Changes**: Replace the test at line 438-449 that documents the limitation with a test that proves the lock works.

```typescript
it('uses atomic state transition to prevent concurrent retries', async () => {
  // Pre-check returns retryable state
  queryResults = [
    [{ retryCount: 0, status: 'approved_execution_failed', expiresAt: new Date(Date.now() + 86400000) }],
    // Lock attempt: first caller wins
    [buildApproval({ status: 'approved_execution_failed', retryCount: 0, actionType: 'enable_production_rule' })],
    // Success write
    [buildApproval({ status: 'approved', retryCount: 1 })],
  ];
  const firstCall = service.retryExecution('approval-1', 'org-1', 'user-actor');

  // Second caller: pre-check sees retrying (set by first caller)
  queryResults = [
    [{ retryCount: 0, status: 'retrying', expiresAt: new Date(Date.now() + 86400000) }],
  ];
  await expect(service.retryExecution('approval-1', 'org-1', 'user-actor-2'))
    .rejects.toMatchObject({ status: 409, message: expect.stringContaining('already in progress') });

  await expect(firstCall).resolves.toBeDefined();
});
```

#### 2. Retry Count Tests (Atomic in WHERE)
```typescript
it('rejects when retryCount >= MAX_RETRIES (atomic in WHERE clause)', async () => {
  queryResults = [
    [{ retryCount: 3, status: 'approved_execution_failed', expiresAt: new Date(Date.now() + 86400000) }],
  ];

  await expect(service.retryExecution('approval-1', 'org-1', 'user-actor'))
    .rejects.toMatchObject({ status: 409, message: expect.stringContaining('Maximum retry attempts') });
});

it('atomic WHERE prevents 4th retry even if pre-check is stale', async () => {
  // Pre-check says retryCount=2 (under limit)
  queryResults = [
    [{ retryCount: 2, status: 'approved_execution_failed', expiresAt: new Date(Date.now() + 86400000) }],
    // But atomic UPDATE returns empty (another request already bumped to 3)
    [],
  ];

  await expect(service.retryExecution('approval-1', 'org-1', 'user-actor'))
    .rejects.toMatchObject({ status: 409 });
});

it('increments retryCount on success', async () => {
  queryResults = [
    [{ retryCount: 1, status: 'approved_execution_failed', expiresAt: new Date(Date.now() + 86400000) }],
    [buildApproval({ status: 'approved_execution_failed', retryCount: 1, actionType: 'enable_production_rule' })],
    [buildApproval({ status: 'approved', retryCount: 2 })],
  ];

  const result = await service.retryExecution('approval-1', 'org-1', 'user-actor');
  expect(result.retryCount).toBe(2);
});

it('increments retryCount and stores user-friendly lastError on failure', async () => {
  mockRulesService.setMode.mockRejectedValueOnce(new Error('connect ECONNREFUSED 10.0.0.4:443'));
  queryResults = [
    [{ retryCount: 0, status: 'approved_execution_failed', expiresAt: new Date(Date.now() + 86400000) }],
    [buildApproval({ status: 'approved_execution_failed', retryCount: 0, actionType: 'enable_production_rule' })],
    [buildApproval({ status: 'approved_execution_failed', retryCount: 1, lastError: 'Could not reach the integration service. It may be temporarily unavailable.' })],
  ];

  await expect(service.retryExecution('approval-1', 'org-1', 'user-actor'))
    .rejects.toThrow('Could not reach the integration service');
});
```

#### 3. Expiry Guard Test
```typescript
it('rejects retry on expired approval', async () => {
  queryResults = [
    [{ retryCount: 0, status: 'approved_execution_failed', expiresAt: new Date(Date.now() - 1000) }],
  ];

  await expect(service.retryExecution('approval-1', 'org-1', 'user-actor'))
    .rejects.toMatchObject({ status: 409, message: expect.stringContaining('expired') });
});
```

#### 4. Error Classification Tests
```typescript
describe('classifyRetryError', () => {
  it('classifies ECONNREFUSED as connection error', () => {
    expect(classifyRetryError('connect ECONNREFUSED 10.0.0.4:443'))
      .toBe('Could not reach the integration service. It may be temporarily unavailable.');
  });

  it('classifies timeout errors', () => {
    expect(classifyRetryError('timeout of 30000ms exceeded'))
      .toBe('The action took too long to complete. Try again in a moment.');
  });

  it('classifies 403 as permission error', () => {
    expect(classifyRetryError('403 Forbidden: insufficient_scope'))
      .toBe('Permission denied. Your integration credentials may have expired or lack the required scope.');
  });

  it('classifies 401 as auth error', () => {
    expect(classifyRetryError('Request failed with status 401'))
      .toBe('Authentication failed. Your integration token may need to be refreshed.');
  });

  it('classifies rate limit errors', () => {
    expect(classifyRetryError('API rate limit exceeded (429)'))
      .toBe('Rate limit exceeded. Wait a few minutes before retrying.');
  });

  it('returns generic message for unknown errors', () => {
    expect(classifyRetryError('something completely unknown'))
      .toBe('Something went wrong. If this continues after retrying, check your integration settings.');
  });
});
```

#### 5. Stale Recovery Tests
```typescript
describe('recoverStaleRetries', () => {
  it('resets retrying approvals older than 15 minutes and increments retryCount', async () => {
    queryResults = [
      [buildApproval({ status: 'retrying', retryCount: 1, lastRetryAt: new Date(Date.now() - 16 * 60 * 1000).toISOString() })],
    ];

    const count = await service.recoverStaleRetries();
    expect(count).toBe(1);
    // Verify set() includes retryCount increment and user-friendly lastError
  });

  it('does not touch retrying approvals younger than 15 minutes', async () => {
    queryResults = [[]];

    const count = await service.recoverStaleRetries();
    expect(count).toBe(0);
  });

  it('sets user-friendly lastError and increments retryCount on recovered rows', async () => {
    queryResults = [
      [buildApproval({ status: 'retrying', retryCount: 2, lastRetryAt: new Date(Date.now() - 20 * 60 * 1000).toISOString() })],
    ];

    await service.recoverStaleRetries();
    // Verify: status='approved_execution_failed', retryCount=3, lastError='The retry timed out...'
  });
});
```

#### 6. Post-Execution DB Failure Resilience Test
```typescript
it('still throws original error if failure-path DB write also fails', async () => {
  mockRulesService.setMode.mockRejectedValueOnce(new Error('GitHub API timeout'));
  queryResults = [
    [{ retryCount: 0, status: 'approved_execution_failed', expiresAt: new Date(Date.now() + 86400000) }],
    [buildApproval({ status: 'approved_execution_failed', retryCount: 0, actionType: 'enable_production_rule' })],
  ];
  // Simulate DB failure on the failure-path update
  mockDb.update.mockRejectedValueOnce(new Error('DB connection lost'));

  await expect(service.retryExecution('approval-1', 'org-1', 'user-actor'))
    .rejects.toThrow(); // Should still throw (original or wrapped)
});
```

#### 7. 409 Conflict Test (verifies `code: 'CONFLICT'` for frontend error-action mapping)
```typescript
it('returns 409 with code CONFLICT when approval is already being retried', async () => {
  queryResults = [
    [{ retryCount: 0, status: 'retrying', expiresAt: new Date(Date.now() + 86400000) }],
  ];

  await expect(service.retryExecution('approval-1', 'org-1', 'user-actor'))
    .rejects.toMatchObject({ status: 409, code: 'CONFLICT', message: expect.stringContaining('already in progress') });
});

it('returns 502 with code SERVICE_UNAVAILABLE when execution fails', async () => {
  mockRulesService.setMode.mockRejectedValueOnce(new Error('ECONNREFUSED'));
  queryResults = [
    [{ retryCount: 0, status: 'approved_execution_failed', expiresAt: new Date(Date.now() + 86400000) }],
    [buildApproval({ status: 'approved_execution_failed', retryCount: 0, actionType: 'enable_production_rule' })],
    [buildApproval({ status: 'approved_execution_failed', retryCount: 1 })],
  ];

  await expect(service.retryExecution('approval-1', 'org-1', 'user-actor'))
    .rejects.toMatchObject({ status: 502, code: 'SERVICE_UNAVAILABLE' });
});
```

#### 8. Integration Test Note
Unit tests prove code paths are correct, but true concurrency safety can only be fully verified against a real PostgreSQL instance. An integration test using `Promise.all([retry(), retry()])` against a seeded DB row should be added when the integration test suite is available.

### Success Criteria

#### Automated Verification
- [ ] All existing tests still pass (no regressions)
- [ ] New tests pass
- [ ] Test coverage for `retryExecution` includes: happy path, concurrent rejection, max retries (atomic), expiry guard, error classification, stale recovery, DB failure resilience
- [ ] `pnpm test` passes across the workspace

#### Manual Verification
- [ ] The old "NOTE: documents current limitation" test is removed and replaced with proper verification

---

## Performance Considerations

- **Polling**: setTimeout-based (not setInterval) — schedules next poll only after current completes. Exponential backoff on failures (3s → 6s → 12s → 15s max). Pauses when tab is hidden via `visibilitychange` event. Minimal battery/bandwidth impact.
- **Stale recovery cron** runs every 5 minutes — lightweight query with index on `status` column (`idx_approvals_org_status`). 15-minute threshold is generous for all current action types.
- **Pre-check SELECT before UPDATE**: Adds one extra query per retry call. Worth it for user-friendly error messages. Not relied on for correctness — the atomic WHERE clause handles that.
- **Rate limiting**: Global rate limit (1000 req/60s) + auth requirement + max 3 retries per approval makes targeted rate limiting unnecessary. The atomic lock prevents any amplification beyond 1 execution per retry attempt.

## Migration Notes

- Migration is additive (new columns with defaults) — zero downtime, no backfill needed
- `varchar(50)` widening is a no-op if column is already wider in production (which it must be for existing 25-char values to work). Using 50 provides ample headroom for future status values
- `retryCount` defaults to 0 — existing rows are immediately correct
- `lastRetryAt` and `lastError` are nullable — no issues with existing rows
- `'retrying'` status is new — no existing rows will have it
- Frontend changes are backward-compatible: new fields are optional in `ApprovalSummary`
- **Deploy order**: Run migration first, then deploy application code. This ensures the NOT NULL DEFAULT 0 column exists before new code references it.

## References

- Original issue: GitHub #278
- Correct lock pattern: `apps/api/src/modules/approvals/approvals.service.ts:116-126` (approve flow)
- Documented limitation test: `apps/api/src/modules/approvals/approvals.service.test.ts:438-449`
- Existing retry UI (history tab): `apps/web/src/app/(dashboard)/approvals/page.tsx:814-837`
- Existing retry UI (toast): `apps/web/src/components/approvals/approval-banner.tsx:62-73`
- Error classification pattern: maps raw technical errors to consumer-friendly messages
