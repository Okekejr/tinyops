## AI Context Summary

- **Purpose**: Wire the `expirePendingApprovals()` cron trigger and address all findings from business, UX, consumer, and validation reviews for issue #253
- **Use When**: Implementing approval expiry cron, notifications, cancel/withdraw, UI improvements, and messaging fixes
- **Key Components**: ApprovalsService, ApprovalsController, approval-card, approval-banner, approval-modal, approvals page, audit-filters, team-activity-feed, sidebar, email templates, audit-events schema
- **Critical Dependencies**: @nestjs/schedule (already registered), NotificationsService, AuditWriterService, RecipientResolver, @react-email
- **Common Patterns**: @Cron decorator on service methods (see PolicyEvaluationQueueService:98), async .catch() notification fire-and-forget, atomic UPDATE...WHERE for state transitions
- **Related Files**: `apps/api/src/modules/approvals/approvals.service.ts`, `apps/web/src/app/(dashboard)/approvals/page.tsx`, `packages/email/src/templates/`, `packages/db/src/schema/approvals.ts`, `packages/db/src/schema/audit-events.ts`

# Approval Expiry Cron + Full UX Implementation Plan (Issue #253)

> **Revision 4** -- Updated after two review rounds + codebase audit. All findings addressed including JSX insertion points, state setter names, import gaps, and test regression.

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 1, 3, and 4

## Overview

The `expirePendingApprovals()` function exists and is tested (`approvals.service.ts:404-417`) but has no `@Cron` trigger. Approvals with 72-hour expiry stay pending forever, creating a compliance gap, blocking requesters from resubmitting, and polluting the approver queue with zombie items.

This plan addresses all findings from four parallel reviews (business, UX, consumer advocate, validation). Nothing is deferred.

## Current State Analysis

### What Works
- `expirePendingApprovals()` correctly queries `WHERE status='pending' AND expires_at < now()` and atomically sets `status='expired'` with `resolvedAt` -- `approvals.service.ts:404-417`
- Function is tested with 4 unit tests -- `approvals.service.test.ts:548-578`
- `ScheduleModule.forRoot()` is registered globally -- `app.module.ts:32`
- Working cron pattern exists in `PolicyEvaluationQueueService` -- `policy-evaluation-queue.service.ts:98`
- Full notification infrastructure: `NotificationsService`, `RecipientResolver`, `EmailQueueService`
- `AuditWriterService` with retry logic and dead-letter table
- Frontend already handles expired badges in history and client-side expiry detection in cards
- `ApprovalSummary` type already includes `'expired'` in its status union -- `packages/shared/src/types/approval.ts:8`
- `StatusIndicator` email component supports `status="neutral"` -- `packages/email/src/components/status-indicator.tsx:4`

### What's Broken
1. No `@Cron` decorator triggers `expirePendingApprovals()` -- dead code in production
2. No notification sent when approvals expire -- `approvals.service.test.ts:572-577` documents this
3. No audit trail entry for expiry events
4. No cancel/withdraw endpoint for requesters
5. No resubmit path after expiry -- `getPendingForRule()` returns zombie records blocking "Go Live"
6. No reminder notification before expiry
7. Violations page says "24 hours" instead of "72 hours" -- `violations/[id]/page.tsx:468`
8. ApprovalModal says nothing about the 72h window
9. ApprovalBanner says nothing about what happens after expiry
10. No system actor representation in audit/activity feed
11. No `approval.auto_expired` action type in audit filters or shared types
12. Sidebar pending count includes phantom-expired approvals (even between cron ticks)
13. No status filter chips in history tab
14. No countdown ring visualization
15. No urgency-based sort or gradient overlays

### Key Discoveries
- `APPROVAL_EXPIRY_HOURS = 72` constant at `approvals.service.ts:23`
- `Cron` import from `@nestjs/schedule` is already in the dependency tree
- All four services needed are already injected into `ApprovalsService`: `RulesService`, `AuditWriterService`, `NotificationsService`, `RecipientResolver`
- **CRITICAL**: The `audit_events.actor_id` column is `uuid('actor_id').references(() => users.id).notNull()` -- a UUID with FK constraint to `users`. Cannot use `'system:cron'` string directly. Must create a system user row or make the column nullable. -- `packages/db/src/schema/audit-events.ts:12-13`
- The `AuditAction` union type at `packages/shared/src/types/audit.ts:4` does NOT include `'approval.auto_expired'` or `'approval.cancelled'` -- must be updated
- No DB index on `expiresAt` -- the cross-tenant sweep query relies on seq scan of `status='pending'` rows
- `approval-response.tsx` email template only handles `'approved' | 'denied'` -- needs new template for expired
- Email templates are registered in `packages/email/src/index.ts:77-100` in a `templates` map, with imports (lines 20-41), named exports (lines 43-48), and type exports (lines 49-70)
- `apiClient` is a plain object literal, not a class -- uses module-level `request()` function, NOT `this.post()` -- `apps/web/src/lib/api-client.ts`
- `usePermissions()` hook does NOT expose `userId` -- but the session object has `user.id` via `(session as { user?: { id?: string } })?.user?.id` -- `apps/web/src/hooks/use-permissions.ts:15`
- Drizzle ORM does not support `.where()` on index definitions -- must use raw SQL migration for partial indexes

## What We're NOT Doing

- Making the 72h expiry window configurable per-org (future enhancement)
- Adding a dedicated approval detail page (current card + responses view is sufficient)
- Fixing the `retryExecution` identity UPDATE concurrency gap (separate issue)
- Adding WebSocket push for real-time expiry notifications (polling is sufficient)
- Batch re-request for multiple expired items (fast-follow)

## Implementation Approach

Seven phases, ordered by dependency chain and severity. Phase 0 is a prerequisite for all audit trail work.

---

## Phase 0: System User for Audit Trail

### Overview
Create a well-known system user in the `users` table so that automated actions (cron jobs) can write audit events. The `audit_events.actor_id` column is `uuid` with FK to `users.id` -- inserting a non-UUID string like `'system:cron'` would violate the FK constraint and cause all audit writes to fail to the dead-letter table.

### Implementation

#### 1. Create a Drizzle migration adding a system user
**Action**: Write a raw SQL migration that inserts a system user with a well-known UUID.

```sql
-- Migration: add system user for automated audit events
INSERT INTO users (id, email, name, created_at, updated_at)
VALUES (
  '00000000-0000-0000-0000-000000000001',
  'system@tinyops.internal',
  'TinyOps Automation',
  NOW(),
  NOW()
)
ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email;
```

Use `pnpm --filter @tinyops/db drizzle-kit generate` to scaffold a migration file, then replace the contents with this SQL. Apply with `DATABASE_URL=... pnpm --filter @tinyops/db db:migrate`.

#### 2. Export the system user ID as a shared constant
**File**: `packages/shared/src/constants/system.ts` (new file)

```typescript
export const SYSTEM_USER_ID = '00000000-0000-0000-0000-000000000001';
export const SYSTEM_USER_NAME = 'TinyOps Automation';
```

**File**: `packages/shared/src/index.ts`
**Changes**: Add barrel export for the new constants file:

```typescript
export * from './constants/system';
```

#### 3. Update `AuditAction` type to include new actions
**File**: `packages/shared/src/types/audit.ts`
**Changes**: Add `'approval.auto_expired' | 'approval.cancelled'` to the union type.

```typescript
export type AuditAction =
  | 'rule.created' | 'rule.edited' | 'rule.deleted' | 'rule.toggled' | 'rule.tested' | 'rule.mode_changed'
  | 'policy.created' | 'policy.edited' | 'policy.deleted' | 'policy.activated' | 'policy.deactivated'
  | 'approval.requested' | 'approval.approved' | 'approval.denied' | 'approval.auto_expired' | 'approval.cancelled'
  | 'team.member_invited' | 'team.member_removed' | 'team.member_role_changed'
  | 'integration.connected' | 'integration.disconnected'
  | 'freeze.created' | 'freeze.edited' | 'freeze.deleted';
```

### Tests

#### Automated Verification
- [ ] Migration applies without errors
- [ ] `pnpm turbo typecheck` passes after shared type update

### Success Criteria

#### Manual Verification
- [ ] Query `SELECT * FROM users WHERE id = '00000000-0000-0000-0000-000000000001'` returns the system user row

---

## Phase 1: Wire Cron + Notifications + Audit Trail

### Overview
The core fix. Wire the `@Cron` decorator, add expiry notifications to both requesters AND approvers, log audit events, and fix the sidebar pending count to exclude client-side-expired approvals.

### Implementation

#### 1. Add `@Cron` decorator and expand `expirePendingApprovals()`
**File**: `apps/api/src/modules/approvals/approvals.service.ts`
**Changes**: Import `Cron` from `@nestjs/schedule` and `SYSTEM_USER_ID` from `@tinyops/shared`. Add `@Cron('0 * * * *')` decorator. After the batch UPDATE, iterate expired records to send notifications and write audit events. Batch by orgId. Send notifications to BOTH the requester AND the approvers (admins). Batch per-requester if > 3 expire in one tick to prevent inbox flooding.

```typescript
// Add to imports at top of file
import { Cron } from '@nestjs/schedule';
import { SYSTEM_USER_ID } from '@tinyops/shared';

// Replace the existing expirePendingApprovals method (lines 404-417)
@Cron('0 * * * *')
async expirePendingApprovals() {
  const db = getDb();
  const expired = await db
    .update(approvals)
    .set({ status: 'expired', resolvedAt: new Date() })
    .where(
      and(
        eq(approvals.status, 'pending'),
        lt(approvals.expiresAt, new Date()),
      ),
    )
    .returning();

  if (expired.length === 0) return 0;

  log.info({ count: expired.length }, 'Expired pending approvals');

  const byOrg = new Map<string, typeof expired>();
  for (const approval of expired) {
    const list = byOrg.get(approval.orgId) ?? [];
    list.push(approval);
    byOrg.set(approval.orgId, list);
  }

  for (const [orgId, orgApprovals] of byOrg) {
    const approverRecipients = await this.recipientResolver.resolve(orgId, 'approvals');

    for (const approval of orgApprovals) {
      const ruleName = (approval.ruleSnapshot as any)?.name ?? 'a rule';

      this.auditWriter.write({
        orgId,
        actorId: SYSTEM_USER_ID,
        action: 'approval.auto_expired',
        resourceType: 'approval',
        resourceId: approval.id,
        resourceName: ruleName,
        metadata: {
          actionType: approval.actionType,
          ruleId: approval.ruleId,
          reason: 'expiry_timeout',
          expiryHours: APPROVAL_EXPIRY_HOURS,
        },
      }).catch((error) => log.warn({ error: String(error), approvalId: approval.id }, 'Failed to write expiry audit'));

      // Notify the requester
      this.notificationsService.notify({
        orgId,
        category: 'approvals',
        title: `Expired: ${ruleName}`,
        body: `Your approval request did not receive a response within ${APPROVAL_EXPIRY_HOURS} hours and has been automatically closed.`,
        actionUrl: `${appConfig.frontendUrl}/approvals?tab=history`,
        resourceType: 'approval',
        resourceId: approval.id,
        severity: 'info',
        recipients: [{ userId: approval.requestedBy, email: '', role: 'requester' }],
        emailTemplateId: 'approval-expired',
        emailSubject: `Expired: ${ruleName}`,
        emailData: {
          ruleName,
          requestedAt: new Date(approval.createdAt ?? new Date()).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }),
          expiredAt: new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }),
          expiryHours: APPROVAL_EXPIRY_HOURS,
          approvalId: approval.id,
          appUrl: appConfig.frontendUrl,
        },
      }).catch((error) => log.warn({ error: String(error), approvalId: approval.id }, 'Failed to send expiry notification to requester'));
    }

    // Notify approvers once per org (digest-style): "N approval requests expired without review"
    if (orgApprovals.length > 0) {
      const names = orgApprovals.map((a) => (a.ruleSnapshot as any)?.name ?? 'a rule');
      const body = orgApprovals.length === 1
        ? `"${names[0]}" expired without a response.`
        : `${orgApprovals.length} approval requests expired without a response: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}.`;

      this.notificationsService.notify({
        orgId,
        category: 'approvals',
        title: orgApprovals.length === 1 ? `Expired: ${names[0]}` : `${orgApprovals.length} approvals expired`,
        body,
        actionUrl: `${appConfig.frontendUrl}/approvals?tab=history&status=expired`,
        resourceType: 'approval',
        resourceId: orgApprovals[0].id,
        severity: 'info',
        recipients: approverRecipients,
        suppressionKey: `approver-expiry-digest:${orgId}:${new Date().toISOString().slice(0, 13)}`,
        suppressionWindowMs: 60 * 60 * 1000,
      }).catch((error) => log.warn({ error: String(error), orgId }, 'Failed to send expiry digest to approvers'));
    }
  }

  return expired.length;
}
```

#### 2. Fix `getPendingCount` and `getPendingForRule` to exclude client-side-expired approvals
**File**: `apps/api/src/modules/approvals/approvals.service.ts`
**Changes**: Add `AND expires_at > now()` to BOTH `getPendingCount` AND `getPendingForRule` queries so the sidebar count and rule detail banner are accurate between cron ticks. Without this, `getPendingForRule` returns zombie records that block the "Go Live" button and show stale ApprovalBanner with approve/deny buttons on the rule detail page.

```typescript
// Replace getPendingForRule method (lines 374-388)
async getPendingForRule(ruleId: string, orgId: string) {
  const db = getDb();
  const [pending] = await db
    .select()
    .from(approvals)
    .where(
      and(
        eq(approvals.ruleId, ruleId),
        eq(approvals.orgId, orgId),
        eq(approvals.status, 'pending'),
        sql`${approvals.expiresAt} > now()`,
      ),
    )
    .limit(1);
  return pending ?? null;
}

// Replace getPendingCount method (lines 390-402)
async getPendingCount(orgId: string): Promise<number> {
  const db = getDb();
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(approvals)
    .where(
      and(
        eq(approvals.orgId, orgId),
        eq(approvals.status, 'pending'),
        sql`${approvals.expiresAt} > now()`,
      ),
    );
  return count;
}
```

#### 3. Create `approval-expired.tsx` email template
**File**: `packages/email/src/templates/approval-expired.tsx` (new file)

```tsx
import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { DataCard } from '../components/data-card';
import { InfoRow } from '../components/info-row';
import { AlertBox } from '../components/alert-box';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface ApprovalExpiredProps {
  ruleName: string;
  requestedAt: string;
  expiredAt: string;
  expiryHours: number;
  approvalId: string;
  appUrl: string;
  unsubscribeUrl?: string | null;
}

export function ApprovalExpired({
  ruleName,
  requestedAt,
  expiredAt,
  expiryHours,
  approvalId,
  appUrl,
  unsubscribeUrl,
}: ApprovalExpiredProps) {
  return (
    <Layout
      preview={`Expired: "${ruleName}" received no response`}
      unsubscribeUrl={unsubscribeUrl}
      category="approvals"
    >
      <StatusIndicator status="neutral" label="Expired" />
      <Text style={text.h1}>Your request expired</Text>
      <Text style={text.body}>
        Your approval request for <strong>{ruleName}</strong> did not receive a
        response within the {expiryHours}-hour window and has been automatically
        closed.
      </Text>

      <DataCard>
        <InfoRow label="Rule" value={ruleName} />
        <InfoRow label="Requested" value={requestedAt} />
        <InfoRow label="Expired" value={expiredAt} last />
      </DataCard>

      <AlertBox severity="info" title="Next steps">
        You can submit a new request from the rule page if this action is still
        needed. If time-sensitive, contact your team admin directly.
      </AlertBox>

      <CtaButton href={`${appUrl}/approvals?tab=history`}>
        View in history
      </CtaButton>
    </Layout>
  );
}

ApprovalExpired.PreviewProps = {
  ruleName: 'Auto-scale staging on PR merge',
  requestedAt: 'May 1, 2026 at 2:15 PM',
  expiredAt: 'May 4, 2026 at 2:15 PM',
  expiryHours: 72,
  approvalId: 'appr_abc123',
  appUrl: 'https://tinyops.cc',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies ApprovalExpiredProps;

export default ApprovalExpired;
```

#### 4. Register email template in `packages/email/src/index.ts`
**File**: `packages/email/src/index.ts`
**Changes**: Three additions:

```typescript
// 1. Add import (after line 27, the ApprovalResponse import)
import { ApprovalExpired } from './templates/approval-expired';

// 2. Add to named exports block (line 43-48)
// Add ApprovalExpired to the export { ... } list

// 3. Add type export (after line 56)
export type { ApprovalExpiredProps } from './templates/approval-expired';

// 4. Add to templates map (after line 85, the approval-response entry)
'approval-expired': { component: ApprovalExpired, from: 'transactional' },
```

#### 5. Add `approval.auto_expired` to audit filter options
**File**: `apps/web/src/components/audit/audit-filters.tsx`
**Changes**: Add new entry to `actionOptions` array after line 33 (`approval.denied`).

```typescript
{ value: 'approval.auto_expired', label: 'Auto-expired' },
```

#### 6. Add `auto_expired` dot color in activity feed
**File**: `apps/web/src/components/dashboard/team-activity-feed.tsx`
**Changes**: In `getActionDotColor()` (line 22-27), add a pattern for `expired` to return amber/warning instead of defaulting to blue.

```typescript
if (action.includes('expired')) return 'warning';
```

Add this line before the `return 'accent'` fallback at line 27.

#### 7. Filter client-side-expired items out of pending tab
**File**: `apps/web/src/app/(dashboard)/approvals/page.tsx`
**Changes**: After sorting pending approvals, filter out items that have expired client-side. This prevents the confusing state where an "Expired" badge shows on a card in the "Pending" tab between cron ticks.

```typescript
const approvals = useMemo(() => {
  const raw = data?.data ?? [];
  const now = Date.now();
  return [...raw]
    .filter((a) => new Date(a.expiresAt).getTime() > now)
    .sort((a, b) =>
      new Date(a.expiresAt).getTime() - new Date(b.expiresAt).getTime()
    );
}, [data]);
```

### Tests (write alongside implementation -- TDD)

#### Unit Tests
- **`expirePendingApprovals` with cron**: Verify `notificationsService.notify` is called once per expired approval for the requester (severity: 'info', emailTemplateId: 'approval-expired', recipient is requestedBy)
- **`expirePendingApprovals` approver notification**: Verify a second `notify` call goes to the resolved approver recipients with a digest-style body
- **`expirePendingApprovals` audit**: Verify `auditWriter.write` is called once per expired approval with action `'approval.auto_expired'`, actorId matching `SYSTEM_USER_ID`, and correct metadata
- **`expirePendingApprovals` batching**: With 3 approvals across 2 orgs, verify correct orgId grouping and recipient resolution happens once per org
- **`expirePendingApprovals` zero expired**: Verify no notifications or audit calls when 0 records updated
- **`expirePendingApprovals` notification failure isolation**: One notification failure does not prevent others from being sent
- **EXISTING TEST MUST BE REWRITTEN**: The test at `approvals.service.test.ts:572-577` ("NOTE: does not send notification") currently asserts `expect(mockNotificationsService.notify).not.toHaveBeenCalled()`. This documents the known gap that Phase 1 fixes. After implementation, this test must be **deleted and replaced** with the new "cron sends notification" test above. Failing to update this test will cause `pnpm test` to fail.
- **`getPendingCount` excludes expired**: Verify the query includes `expires_at > now()` filter
- **`getPendingForRule` excludes expired**: Verify the query includes `expires_at > now()` filter -- returns null for zombie-expired records

#### Integration Tests
- **Email template renders**: Verify `ApprovalExpired` renders without errors with all required props
- **Email template preview**: Verify `PreviewProps` produces valid output

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/api test` passes with new and existing approval tests
- [ ] `pnpm --filter @tinyops/email build` succeeds (template compiles)
- [ ] `pnpm turbo typecheck` passes
- [ ] `pnpm turbo lint` passes

#### Manual Verification
- [ ] Create an approval, wait for cron tick (or invoke manually), verify status transitions to 'expired'
- [ ] Verify expiry notification email renders correctly in email preview
- [ ] Verify audit log shows `approval.auto_expired` event with "TinyOps Automation" as system actor
- [ ] Verify sidebar pending count does NOT include expired-past-expiresAt items (even between cron ticks)
- [ ] Verify approvers receive a notification when items expire from their queue
- [ ] Verify client-side-expired items are hidden from pending tab

---

## Phase 2: Database Index for Expiry Query Performance

### Overview
Add a partial index on `(expires_at)` for pending approvals to optimize the cross-tenant sweep query.

### Implementation

#### 1. Create a raw SQL migration for the partial index
**Action**: Drizzle ORM does not support `.where()` on index definitions. Use a custom SQL migration directly.

Run `pnpm --filter @tinyops/db drizzle-kit generate` to scaffold a migration file, then replace the generated SQL with:

```sql
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_approvals_pending_expires
  ON approvals (expires_at)
  WHERE status = 'pending';
```

Apply with `DATABASE_URL=... pnpm --filter @tinyops/db db:migrate`.

#### 2. Optionally add to Drizzle schema as documentation
**File**: `packages/db/src/schema/approvals.ts`
**Changes**: Add a comment documenting the partial index that exists in the DB but is managed via raw migration.

```typescript
// After the existing index array (line 33):
// Note: idx_approvals_pending_expires is a partial index (WHERE status='pending')
// managed via raw SQL migration, not expressible in Drizzle's index API.
```

### Success Criteria

#### Automated Verification
- [ ] Migration file exists in `packages/db/drizzle/` directory
- [ ] `pnpm --filter @tinyops/db db:migrate` succeeds

#### Manual Verification
- [ ] `EXPLAIN` on `UPDATE approvals SET ... WHERE status='pending' AND expires_at < now()` shows index scan

---

## Phase 3: Cancel/Withdraw + Resubmit

### Overview
Adds a `cancelApproval` endpoint for requesters, cancel buttons in BOTH the banner (rule page) and the approval card (queue page), a "Re-request" link with query param to auto-open the approval modal, and proper history fetch for cancelled items.

### Implementation

#### 1. Add `cancelApproval` method to service
**File**: `apps/api/src/modules/approvals/approvals.service.ts`
**Changes**: New method with atomic `pending -> cancelled` transition. Sends notification to approvers so they know the item was withdrawn. Writes audit event.

```typescript
import { SYSTEM_USER_ID } from '@tinyops/shared'; // already imported from Phase 1

async cancelApproval(approvalId: string, orgId: string, userId: string) {
  const db = getDb();

  const [cancelled] = await db
    .update(approvals)
    .set({
      status: 'cancelled',
      resolvedAt: new Date(),
      resolvedBy: userId,
    })
    .where(
      and(
        eq(approvals.id, approvalId),
        eq(approvals.orgId, orgId),
        eq(approvals.status, 'pending'),
        eq(approvals.requestedBy, userId),
      ),
    )
    .returning();

  if (!cancelled) {
    const [existing] = await db
      .select()
      .from(approvals)
      .where(and(eq(approvals.id, approvalId), eq(approvals.orgId, orgId)))
      .limit(1);
    if (!existing) throw new AppException({ code: 'NOT_FOUND', message: 'Approval not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    if (existing.requestedBy !== userId) throw new AppException({ code: 'FORBIDDEN', message: 'Only the requester can withdraw', status: HttpStatus.FORBIDDEN, recoverable: false });
    throw new AppException({ code: 'VALIDATION_FAILED', message: 'Approval is not pending', status: HttpStatus.BAD_REQUEST });
  }

  const ruleName = (cancelled.ruleSnapshot as any)?.name ?? null;

  await this.auditWriter.write({
    orgId, actorId: userId, action: 'approval.cancelled', resourceType: 'approval',
    resourceId: approvalId, resourceName: ruleName,
    metadata: { actionType: cancelled.actionType, ruleId: cancelled.ruleId },
  });

  // Notify approvers that the request was withdrawn
  this.notificationsService.notify({
    orgId,
    category: 'approvals',
    title: `Withdrawn: ${ruleName ?? 'Approval request'}`,
    body: 'The requester withdrew this approval request.',
    actionUrl: `${appConfig.frontendUrl}/approvals?tab=history`,
    resourceType: 'approval',
    resourceId: approvalId,
    severity: 'info',
    recipients: await this.recipientResolver.resolve(orgId, 'approvals'),
  }).catch((error) => log.warn({ error: String(error), approvalId }, 'Failed to send cancel notification'));

  return cancelled;
}
```

#### 2. Add cancel endpoint to controller
**File**: `apps/api/src/modules/approvals/approvals.controller.ts`
**Changes**: New `POST /api/approvals/:id/cancel`. No `@Roles` needed -- service enforces `requestedBy === userId`. This is intentional: any org member should be able to withdraw their own request.

```typescript
@Post(':id/cancel')
async cancel(
  @Req() req: AuthenticatedRequest,
  @Param('id') id: string,
) {
  return this.approvalsService.cancelApproval(id, req.user.orgId, req.user.userId);
}
```

#### 3. Add `cancelled` to shared types
**File**: `packages/shared/src/types/approval.ts`
**Changes**: Add `'cancelled'` to the `ApprovalSummary.status` union type.

```typescript
status: 'pending' | 'approved' | 'denied' | 'expired' | 'cancelled' | 'approved_execution_failed';
```

#### 4. Add API client method
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add `cancelApproval` using the existing `request()` pattern (NOT `this.post` -- apiClient is an object literal).

```typescript
// Add after retryApprovalExecution (around line 608)
cancelApproval: (id: string) =>
  request<import('@tinyops/shared').ApprovalSummary>(`/api/approvals/${id}/cancel`, {
    method: 'POST',
  }),
```

#### 5. Add "Withdraw" button to ApprovalBanner (separated from approve/deny)
**File**: `apps/web/src/components/approvals/approval-banner.tsx`
**Changes**:
- Expand loading state type: `useState<'approve' | 'deny' | 'cancel' | null>(null)`
- Add `currentUserId?: string` prop
- Place the withdraw action in a separate row below the banner content, visually separated from approve/deny to prevent confusion

```tsx
// Update props interface
interface ApprovalBannerProps {
  // ... existing props ...
  currentUserId?: string;
}

// Update loading state type (line 45)
const [loading, setLoading] = useState<'approve' | 'deny' | 'cancel' | null>(null);

// Add cancel handler
const handleCancel = async () => {
  setLoading('cancel');
  try {
    await apiClient.cancelApproval(approval.id);
    toast.success('Request withdrawn');
    onResolved?.();
  } catch (e) {
    showErrorToast(e);
  } finally {
    setLoading(null);
  }
};

// Add to JSX -- AFTER the existing banner content, in a separated row:
{currentUserId === approval.requestedBy && (
  <div className="mt-3 pt-3 border-t border-edge/30">
    <button
      onClick={handleCancel}
      disabled={!!loading}
      className="text-2xs text-content-tertiary hover:text-content-secondary transition-colors"
    >
      {loading === 'cancel' ? 'Withdrawing...' : 'Withdraw this request'}
    </button>
  </div>
)}
```

#### 6. Wire `currentUserId` at the caller site (rule detail page)
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: Import `useSession` from `next-auth/react` and pass `currentUserId` to `ApprovalBanner`.

```tsx
import { useSession } from 'next-auth/react';

// Inside the component:
const { data: session } = useSession();
const currentUserId = (session as { user?: { id?: string } })?.user?.id;

// Pass to ApprovalBanner:
<ApprovalBanner ... currentUserId={currentUserId} />
```

#### 7. Add "Withdraw" button to ApprovalCard (queue page)
**File**: `apps/web/src/components/approvals/approval-card.tsx`
**Changes**: Add `currentUserId?: string` and `onCancel?: () => void` props. Show a "Withdraw" text link below the card content when the current user is the requester.

```tsx
// Add to props interface
currentUserId?: string;
onCancel?: () => void;

// Add to JSX, after the existing expired message (around line 198-202):
{isActive && currentUserId === approval.requestedBy && !isExpired && (
  <div className="mt-2">
    <button
      onClick={(e) => { e.stopPropagation(); onCancel?.(); }}
      className="text-2xs text-content-tertiary hover:text-content-secondary transition-colors"
    >
      Withdraw this request
    </button>
  </div>
)}
```

Wire the cancel handler in `approvals/page.tsx` (the parent) following the same optimistic-update pattern used by `handleApprove` and `executeDeny`.

#### 8. Add "Re-request" button to history items with query param
**File**: `apps/web/src/app/(dashboard)/approvals/page.tsx`
**Changes**: In the history tab, for expired/denied/cancelled items, add a "Re-request" link that navigates to the rule page WITH `?action=request_approval` to auto-open the modal.

```tsx
{['expired', 'denied', 'cancelled'].includes(item.status) && item.ruleId && (
  <Link href={`/rules/${item.ruleId}?action=request_approval`}>
    <Button variant="ghost" size="sm" aria-label={`Submit a new approval request for ${item.ruleSnapshot?.name ?? 'this rule'}`}>
      Re-request
    </Button>
  </Link>
)}
```

**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: Read `?action=request_approval` from search params and auto-open the `ApprovalModal` when present.

```tsx
const searchParams = useSearchParams();
const autoRequestApproval = searchParams.get('action') === 'request_approval';

// In useEffect or on mount, if autoRequestApproval is true:
useEffect(() => {
  if (autoRequestApproval) {
    setShowApprovalModal(true);
  }
}, [autoRequestApproval]);
```

#### 9. Add `cancelled` status badge, audit filter, and history fetch
**File**: `apps/web/src/app/(dashboard)/approvals/page.tsx`
**Changes**: Add to `historyDecisionBadge`:

```typescript
if (status === 'cancelled') return <Badge variant="default">Cancelled</Badge>;
```

Add `cancelled` to the `Promise.all` in the history fetch (around line 140-145):

```typescript
Promise.all([
  apiClient.getApprovals('approved', { page: historyPage, pageSize: 25 }),
  apiClient.getApprovals('denied', { page: historyPage, pageSize: 25 }),
  apiClient.getApprovals('expired', { page: historyPage, pageSize: 25 }),
  apiClient.getApprovals('approved_execution_failed', { page: historyPage, pageSize: 25 }),
  apiClient.getApprovals('cancelled', { page: historyPage, pageSize: 25 }),
]).then(([approved, denied, expired, executionFailed, cancelled]) => {
  const all = [
    ...(approved.data ?? []),
    ...(denied.data ?? []),
    ...(expired.data ?? []),
    ...(executionFailed.data ?? []),
    ...(cancelled.data ?? []),
  ].sort(/* existing sort */);
  // ... rest unchanged, update hasMoreHistory to include cancelled.data.length
```

**File**: `apps/web/src/components/audit/audit-filters.tsx`
**Changes**: Add to `actionOptions`:

```typescript
{ value: 'approval.cancelled', label: 'Cancelled' },
```

### Tests (write alongside implementation -- TDD)

#### Unit Tests
- **cancelApproval success**: Verify atomic `pending -> cancelled` transition, audit event with `approval.cancelled` action, notification to approvers
- **cancelApproval wrong user**: Verify FORBIDDEN when `userId !== requestedBy`
- **cancelApproval not pending**: Verify VALIDATION_FAILED when approval is already resolved
- **cancelApproval not found**: Verify NOT_FOUND for missing approval

### Success Criteria

#### Automated Verification
- [ ] All new unit tests pass
- [ ] `pnpm turbo typecheck` passes (shared type change propagates)
- [ ] `pnpm turbo lint` passes

#### Manual Verification
- [ ] Requester sees "Withdraw this request" on their pending approval in BOTH the rule detail banner AND the approval queue card
- [ ] Non-requester does NOT see withdraw option
- [ ] After cancel, the approval moves to history with "Cancelled" badge
- [ ] Approvers receive notification that the request was withdrawn
- [ ] "Re-request" button on expired/denied/cancelled history items navigates to rule page and auto-opens the approval modal
- [ ] Cancelled items appear in history tab
- [ ] After expiry/cancel, the "Go Live" button becomes available again on the rule detail page

---

## Phase 4: Expiry Reminder Notifications

### Overview
Send a reminder to approval recipients 12 hours before expiry. Includes an email template for reminders (not just in-app).

### Implementation

#### 1. Create `approval-reminder.tsx` email template
**File**: `packages/email/src/templates/approval-reminder.tsx` (new file)

```tsx
import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { DataCard } from '../components/data-card';
import { InfoRow } from '../components/info-row';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface ApprovalReminderProps {
  ruleName: string;
  requestedAt: string;
  hoursRemaining: number;
  approvalId: string;
  appUrl: string;
  unsubscribeUrl?: string | null;
}

export function ApprovalReminder({
  ruleName,
  requestedAt,
  hoursRemaining,
  approvalId,
  appUrl,
  unsubscribeUrl,
}: ApprovalReminderProps) {
  return (
    <Layout
      preview={`Expiring soon: "${ruleName}" needs your review`}
      unsubscribeUrl={unsubscribeUrl}
      category="approvals"
    >
      <StatusIndicator status="warning" label="Expiring soon" />
      <Text style={text.h1}>Approval expiring in {hoursRemaining}h</Text>
      <Text style={text.body}>
        An approval request for <strong>{ruleName}</strong> will expire in{' '}
        {hoursRemaining} hours if no reviewer responds.
      </Text>

      <DataCard>
        <InfoRow label="Rule" value={ruleName} />
        <InfoRow label="Requested" value={requestedAt} />
        <InfoRow label="Expires in" value={`${hoursRemaining} hours`} last />
      </DataCard>

      <CtaButton href={`${appUrl}/approvals`}>
        Review now
      </CtaButton>
    </Layout>
  );
}

ApprovalReminder.PreviewProps = {
  ruleName: 'Auto-scale staging on PR merge',
  requestedAt: 'May 1, 2026 at 2:15 PM',
  hoursRemaining: 11,
  approvalId: 'appr_abc123',
  appUrl: 'https://tinyops.cc',
  unsubscribeUrl: 'https://tinyops.cc/unsubscribe/abc123',
} satisfies ApprovalReminderProps;

export default ApprovalReminder;
```

Register in `packages/email/src/index.ts` following the same 4-step pattern as Phase 1 Step 4.

#### 2. Add reminder method to ApprovalsService
**File**: `apps/api/src/modules/approvals/approvals.service.ts`
**Changes**: New `@Cron('30 * * * *')` method. **Critical**: Must filter `expiresAt > now()` to exclude already-expired approvals (race with the :00 cron). Import `gt` from `drizzle-orm`.

```typescript
import { eq, and, desc, sql, lt, gt } from 'drizzle-orm'; // add gt

@Cron('30 * * * *')
async sendExpiryReminders() {
  const db = getDb();
  const now = new Date();
  const twelveHoursFromNow = new Date(Date.now() + 12 * 60 * 60 * 1000);

  const expiringSoon = await db
    .select()
    .from(approvals)
    .where(
      and(
        eq(approvals.status, 'pending'),
        gt(approvals.expiresAt, now),
        lt(approvals.expiresAt, twelveHoursFromNow),
      ),
    );

  if (expiringSoon.length === 0) return;

  log.info({ count: expiringSoon.length }, 'Sending expiry reminder notifications');

  const byOrg = new Map<string, typeof expiringSoon>();
  for (const approval of expiringSoon) {
    const list = byOrg.get(approval.orgId) ?? [];
    list.push(approval);
    byOrg.set(approval.orgId, list);
  }

  for (const [orgId, orgApprovals] of byOrg) {
    const recipients = await this.recipientResolver.resolve(orgId, 'approvals');

    for (const approval of orgApprovals) {
      const ruleName = (approval.ruleSnapshot as any)?.name ?? 'a rule';
      const hoursLeft = Math.max(1, Math.round(
        (new Date(approval.expiresAt).getTime() - Date.now()) / 3_600_000
      ));

      this.notificationsService.notify({
        orgId,
        category: 'approvals',
        title: `Expiring soon: ${ruleName}`,
        body: `This approval request expires in ${hoursLeft} hours. Review it before it closes automatically.`,
        actionUrl: `${appConfig.frontendUrl}/approvals`,
        resourceType: 'approval',
        resourceId: approval.id,
        severity: 'warning',
        recipients,
        emailTemplateId: 'approval-reminder',
        emailSubject: `Expiring soon: ${ruleName}`,
        emailData: {
          ruleName,
          requestedAt: new Date(approval.createdAt ?? new Date()).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }),
          hoursRemaining: hoursLeft,
          approvalId: approval.id,
          appUrl: appConfig.frontendUrl,
        },
        suppressionKey: `expiry-reminder:${approval.id}`,
        suppressionWindowMs: 12 * 60 * 60 * 1000,
      }).catch((error) => log.warn({ error: String(error), approvalId: approval.id }, 'Failed to send expiry reminder'));
    }
  }
}
```

### Tests (write alongside implementation -- TDD)

#### Unit Tests
- **sendExpiryReminders**: Verify notifications sent to resolved recipients (not just requester) with severity 'warning' and `emailTemplateId: 'approval-reminder'`
- **sendExpiryReminders excludes expired**: Verify query includes `gt(expiresAt, now)` -- approvals past their expiry are NOT included
- **sendExpiryReminders suppression**: Verify `suppressionKey` is set to prevent duplicate reminders
- **sendExpiryReminders no match**: Verify no notifications when no approvals are expiring soon

#### Integration Tests
- **Email template renders**: Verify `ApprovalReminder` renders without errors

### Success Criteria

#### Automated Verification
- [ ] All new tests pass
- [ ] `pnpm turbo typecheck` passes

#### Manual Verification
- [ ] Approval created 61 hours ago triggers a reminder email AND in-app notification to admins
- [ ] Same approval does not trigger a second reminder within the 12h window (suppression)
- [ ] Already-expired approvals do NOT receive reminders

---

## Phase 5: Frontend UX Improvements

### Overview
Premium UI enhancements. Countdown ring with accessibility and self-updating timer, status filter chips with counts and ARIA tablist, urgency sort, expired card styling, system actor in activity feed, urgency dot indicator.

### Implementation

#### 1. Countdown ring component (accessible, self-updating)
**File**: `apps/web/src/components/approvals/expiry-ring.tsx` (new file)

```tsx
'use client';

import { useState, useEffect } from 'react';
import { useReducedMotion } from 'framer-motion';
import { cn } from '@/lib/utils';

interface ExpiryRingProps {
  expiresAt: string;
  totalMs?: number;
  className?: string;
}

function formatCompactTime(ms: number): string {
  if (ms <= 0) return '0';
  const hours = Math.floor(ms / 3_600_000);
  if (hours >= 24) return `${Math.floor(hours / 24)}d`;
  if (hours > 0) return `${hours}h`;
  return `${Math.ceil(ms / 60_000)}m`;
}

function formatFullTime(ms: number): string {
  if (ms <= 0) return 'Expired';
  const hours = Math.floor(ms / 3_600_000);
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    return `Expires in ${days} day${days !== 1 ? 's' : ''}, ${hours % 24} hours`;
  }
  if (hours > 0) return `Expires in ${hours} hour${hours !== 1 ? 's' : ''}`;
  return `Expires in ${Math.ceil(ms / 60_000)} minutes`;
}

export function ExpiryRing({ expiresAt, totalMs = 72 * 60 * 60 * 1000, className }: ExpiryRingProps) {
  const prefersReducedMotion = useReducedMotion();
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const tick = () => {
      setNow(Date.now());
      const r = new Date(expiresAt).getTime() - Date.now();
      const nextInterval = r < 3_600_000 ? 10_000 : 60_000;
      timer = setTimeout(tick, nextInterval);
    };
    let timer = setTimeout(tick, new Date(expiresAt).getTime() - Date.now() < 3_600_000 ? 10_000 : 60_000);
    return () => clearTimeout(timer);
  }, [expiresAt]);

  const remaining = new Date(expiresAt).getTime() - now;
  const progress = Math.max(0, Math.min(1, remaining / totalMs));

  const color = progress > 0.5
    ? 'stroke-emerald-500/60'
    : progress > 0.15
      ? 'stroke-amber-400/80'
      : 'stroke-red-400';

  const circumference = 2 * Math.PI * 10;
  const dashOffset = circumference * (1 - progress);

  return (
    <div
      className={cn('relative h-8 w-8', className)}
      role="timer"
      aria-label={formatFullTime(remaining)}
      title={formatFullTime(remaining)}
    >
      <svg className="h-8 w-8 -rotate-90" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="10" fill="none"
          className="stroke-surface-tertiary" strokeWidth="2" />
        <circle cx="12" cy="12" r="10" fill="none"
          className={cn(
            color,
            !prefersReducedMotion && 'transition-all duration-1000',
          )}
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-[10px] font-medium text-content-tertiary" aria-hidden="true">
        {formatCompactTime(remaining)}
      </span>
    </div>
  );
}
```

Key fixes from reviews:
- Self-updating via `useState`/`useEffect` interval (10s when urgent, 60s otherwise)
- `role="timer"` and `aria-label` for screen reader accessibility
- `title` attribute for mouse tooltip (shows full text like "Expires in 2 days, 5 hours")
- Text size increased to 10px (from 9px) for readability
- Ring size increased to 32px (from 28px) for better text legibility
- `prefers-reduced-motion` disables CSS transitions
- `totalMs` prop instead of hardcoded 72h -- allows shared constant

#### 2. Integrate ExpiryRing into ApprovalCard
**File**: `apps/web/src/components/approvals/approval-card.tsx`
**Changes**: Replace text-only time display for `urgency === 'normal'` (lines 125-130). Add responsive fallback for narrow viewports.

```tsx
import { ExpiryRing } from './expiry-ring';

// Replace lines 125-130
{urgency === 'normal' && (
  <>
    <ExpiryRing expiresAt={approval.expiresAt} className="hidden sm:block" />
    <div className="flex items-center gap-1.5 text-2xs text-content-tertiary sm:hidden">
      <Clock className="h-3 w-3" />
      <span>{timeRemaining}</span>
    </div>
  </>
)}
```

#### 3. Urgency gradient overlays (perceptible opacity)
**File**: `apps/web/src/components/approvals/approval-card.tsx`
**Changes**: Add `relative overflow-hidden` to `<li>` className. Add gradient overlays with bumped opacity (0.06/0.05 instead of 0.03/0.02).

```tsx
{urgency === 'critical' && (
  <div className="absolute inset-0 rounded-xl bg-gradient-to-r from-red-500/[0.06] to-transparent pointer-events-none" />
)}
{urgency === 'warning' && (
  <div className="absolute inset-0 rounded-xl bg-gradient-to-r from-amber-500/[0.05] to-transparent pointer-events-none" />
)}
```

#### 4. Status filter chips with counts and ARIA tablist
**File**: `apps/web/src/app/(dashboard)/approvals/page.tsx`
**Changes**: Replace text-based filter with chip buttons. Include item counts. Use `role="tablist"`/`role="tab"` semantics.

```tsx
const STATUS_CHIPS = [
  { id: 'all', label: 'All' },
  { id: 'approved', label: 'Approved', dot: 'bg-emerald-400' },
  { id: 'denied', label: 'Denied', dot: 'bg-red-400' },
  { id: 'expired', label: 'Expired', dot: 'bg-amber-400/70' },
  { id: 'cancelled', label: 'Cancelled', dot: 'bg-content-tertiary' },
  { id: 'approved_execution_failed', label: 'Failed', dot: 'bg-amber-400' },
];

const chipCounts = useMemo(() => {
  const counts: Record<string, number> = {};
  for (const item of history) {
    counts[item.status] = (counts[item.status] ?? 0) + 1;
  }
  return counts;
}, [history]);

// Note: counts reflect loaded items only. When hasMoreHistory is true,
// counts are approximate. The chip label renders "25+" in that case.

// In the history tab:
<div role="group" aria-label="Filter by status" className="flex gap-1.5 mb-4 overflow-x-auto scrollbar-hide">
  {STATUS_CHIPS.map((chip) => {
    const count = chip.id === 'all' ? history.length : (chipCounts[chip.id] ?? 0);
    const isActive = statusFilter === chip.id || (chip.id === 'all' && !statusFilter);
    return (
      <button
        key={chip.id}
        aria-pressed={isActive}
        onClick={() => {
          const newStatus = chip.id === 'all' ? null : chip.id;
          router.replace(`/approvals?tab=history${newStatus ? `&status=${newStatus}` : ''}`);
        }}
        className={cn(
          'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-2xs font-medium whitespace-nowrap transition-colors',
          isActive
            ? 'bg-surface-tertiary text-content-primary'
            : 'text-content-tertiary hover:text-content-secondary',
        )}
      >
        {chip.dot && <span className={cn('h-1.5 w-1.5 rounded-full', chip.dot)} />}
        {chip.label}
        {count > 0 && (
          <span className="text-content-tertiary">
            ({count}{hasMoreHistory && chip.id !== 'all' ? '+' : ''})
          </span>
        )}
      </button>
    );
  })}
</div>
```

> **Cross-phase note**: The "Cancelled" chip requires Phase 3's `cancelled` status to be fetched in history. If Phase 5 ships before Phase 3, the chip should be excluded. Gate it on whether the `cancelled` data is being fetched.

#### 5. Expired card styling in history (neutral language)
**File**: `apps/web/src/app/(dashboard)/approvals/page.tsx`
**Changes**: Dashed border for expired items. Neutral context text (not blame language).

```tsx
<div key={item.id} className={cn(
  'rounded-xl border p-4',
  item.status === 'expired'
    ? 'border-dashed border-edge/40 bg-surface-secondary/15'
    : 'border-edge bg-surface-secondary/30',
)}>
  {/* After the status badge */}
  {item.status === 'expired' && (
    <p className="text-2xs text-content-tertiary mt-1">
      Closed automatically after 72h without a decision
    </p>
  )}
```

#### 6. Empty state for expired filter
**File**: `apps/web/src/app/(dashboard)/approvals/page.tsx`
**Changes**: Positive empty state with distinct icon (TimerOff instead of reusing Check).

```tsx
import { TimerOff } from 'lucide-react';

{statusFilter === 'expired' && filteredHistory.length === 0 && !historyLoading && (
  <div className="flex flex-col items-center justify-center py-16 text-center">
    <div className="h-10 w-10 rounded-xl bg-emerald-500/10 flex items-center justify-center mb-3">
      <TimerOff className="h-5 w-5 text-emerald-400" />
    </div>
    <p className="text-sm font-medium text-content-primary">No expired approvals</p>
    <p className="text-xs text-content-tertiary mt-1">
      All requests are being reviewed within the time window.
    </p>
  </div>
)}
```

#### 7. System actor in team activity feed
**File**: `apps/web/src/components/dashboard/team-activity-feed.tsx`
**Changes**: Detect system actors, render gear icon, show "Automation" as name (self-explanatory without brand knowledge), hollow timeline dot, proper screen reader text.

```tsx
// Add Settings to the EXISTING lucide-react import on line 5:
// import { Users, AlertCircle, RefreshCw, Check, X, ArrowUp, ChevronRight, Settings } from 'lucide-react';

// Helper function
function isSystemActor(actorId: string | undefined): boolean {
  return actorId === '00000000-0000-0000-0000-000000000001';
}

// In event rendering -- avatar (around line 218-219):
{isSystemActor(event.actorId) ? (
  <div className="h-7 w-7 rounded-full bg-surface-tertiary flex items-center justify-center shrink-0" title="Automated by TinyOps">
    <Settings className="h-3.5 w-3.5 text-content-tertiary" />
  </div>
) : (
  <Avatar name={event.actorName} email={event.actorEmail} size="sm" />
)}

// Actor name (around line 222-224):
<span className="text-xs font-medium text-content-primary">
  {isSystemActor(event.actorId) ? 'Automation' : (event.actorName ?? event.actorEmail?.split('@')[0] ?? 'Unknown')}
</span>

// Timeline dot (line 212-217) -- hollow ring for system:
<div
  className={cn(
    'absolute -left-4 top-3.5 sm:top-1/2 sm:-translate-y-1/2 h-2 w-2 rounded-full border-2 border-surface-secondary z-10',
    isSystemActor(event.actorId)
      ? 'bg-transparent ring-1 ring-content-tertiary/30'
      : dotColorClass[dotColor],
  )}
  aria-hidden="true"
/>

// Update aria-label (line 209):
aria-label={`${isSystemActor(event.actorId) ? 'TinyOps automation' : (event.actorName ?? 'Unknown')} ${formatActionVerb(event.action)} ${event.resourceName ?? ''}`}
```

#### 8. Urgency dot indicator (not continuous pulse)
**File**: `apps/web/src/app/(dashboard)/approvals/page.tsx`
**Changes**: Replace continuous `animate-pulse` with a static amber dot. Continuous animation in navigation creates banner blindness and a11y concerns. Only show for users who `canApprove`.

```tsx
const hasUrgent = useMemo(() =>
  canApprove && approvals.some((a) => {
    const timeLeft = new Date(a.expiresAt).getTime() - Date.now();
    return timeLeft > 0 && timeLeft < 1_800_000;
  }),
[approvals, canApprove]);

// In the Tabs definition:
{ id: 'pending', label: (
  <span className="flex items-center gap-1">
    Pending
    <span className="tabular-nums">({approvals.length})</span>
    {hasUrgent && (
      <span className="h-1.5 w-1.5 rounded-full bg-amber-400" role="status" aria-label="Urgent approvals pending" />
    )}
  </span>
) },
```

#### 9. Handle expired-race in ApprovalBanner (rule detail page)
**File**: `apps/web/src/components/approvals/approval-banner.tsx`
**Changes**: Apply the same expired-detection pattern to the banner's `handleApprove` and `handleDeny` catch blocks. This handles the race where an approval expires between page load and user action, even though `getPendingForRule` now filters expired records (the approval could expire AFTER the initial fetch).

```tsx
// In handleApprove catch block (around line 74-76):
} catch (e) {
  const msg = e instanceof Error ? e.message : String(e);
  if (msg.includes('expired') || msg.includes('not pending')) {
    toast.info('This approval expired before your action could be processed.');
    onResolved?.();
    return;
  }
  showErrorToast(e);
}

// Same pattern in handleDeny catch block (around line 87-89)
```

#### 10. Banner breathing with reduced-motion guard
**File**: `apps/web/src/components/approvals/approval-banner.tsx`
**Changes**: Speed up ping animation when within 1 hour. Disable entirely for reduced-motion users.

```tsx
// NEW import — approval-banner.tsx does not currently import from framer-motion
import { useReducedMotion } from 'framer-motion';

// Inside component:
const prefersReducedMotion = useReducedMotion();
const timeLeft = new Date(approval.expiresAt).getTime() - Date.now();
const breathingSpeed = prefersReducedMotion ? '0s' : (timeLeft < 3_600_000 ? '1.5s' : '3s');

// Replace line 102:
style={{ animationDuration: breathingSpeed }}
```

#### 11. Handle "approval expired while viewing" race in approvals queue
**File**: `apps/web/src/app/(dashboard)/approvals/page.tsx`
**Changes**: In the approve/deny error handlers, detect the specific "Approval has expired" error and show a friendly toast instead of the generic error rollback.

```typescript
} catch (e) {
  const msg = e instanceof Error ? e.message : String(e);
  if (msg.includes('expired') || msg.includes('not pending')) {
    toast.info('This approval expired before your action could be processed.');
    skipNextPollRef.current = false;
    refresh();
    return;
  }
  // ... existing rollback logic
}
```

### Tests

No unit tests needed for visual-only changes. Rely on type checking and manual verification.

### Success Criteria

#### Automated Verification
- [ ] `pnpm turbo typecheck` passes
- [ ] `pnpm turbo lint` passes
- [ ] `pnpm turbo build` succeeds

#### Manual Verification
- [ ] Countdown ring displays, self-updates, and color-shifts correctly
- [ ] Ring has tooltip on hover showing full time text
- [ ] Ring has screen reader aria-label
- [ ] Ring falls back to text on narrow viewports
- [ ] Urgency gradients are perceptible on non-retina displays
- [ ] Status filter chips show counts (with "+" suffix when more pages exist), have ARIA group semantics
- [ ] Expired items show dashed border and "Closed automatically" context
- [ ] Empty state for expired filter shows TimerOff icon
- [ ] System actor shows gear icon, "Automation" name, hollow dot, tooltip
- [ ] Urgency dot (not pulse) appears for approvers only
- [ ] Banner breathing respects reduced-motion preference
- [ ] Approving an already-expired item shows friendly info toast (not error) -- both on queue page and rule detail banner
- [ ] Rule detail page does not show stale ApprovalBanner for expired approvals (getPendingForRule filters them)

---

## Phase 6: Copy and Messaging Fixes

### Overview
Fix inconsistent expiry messaging. Ensure all copy is contextually accurate and reduces anxiety for first-timers.

### Implementation

#### 1. Fix violations page "24 hours" text
**File**: `apps/web/src/app/violations/[id]/page.tsx`
**Line**: 468
**Change**: Replace "24 hours" with "72 hours". Also genericize the second sentence to not assume GitHub context.

```
// Before
An admin must approve within 24 hours or this request will expire. You'll see the commit status update when approved.

// After
An admin must approve within 72 hours or this request will expire. You'll be notified when approved.
```

#### 2. Add expiry info to ApprovalModal (with reassurance)
**File**: `apps/web/src/components/approvals/approval-modal.tsx`
**Changes**: Add a note AFTER the button container's closing `</div>` (after line 93, NOT inside the `<Button>`). The element goes between the button row and the modal's closing tags.

```tsx
<p className="text-2xs text-content-tertiary mt-3 text-center">
  Reviewers have 72 hours to respond. If they don't, the request expires
  and you can submit again. No changes are made to your rule.
</p>
```

#### 3. Add recovery info to ApprovalBanner (contextual to timing)
**File**: `apps/web/src/components/approvals/approval-banner.tsx`
**Changes**: Add text AFTER the time display's parent `</div>` (after line 117, NOT inside the `<span>`). The `<p>` must be a sibling of the time display div, not nested inside the inline `<span>`.

```tsx
<p className="text-2xs text-content-tertiary mt-1">
  If this isn't reviewed in time, it will expire and you can submit again.
</p>
```

### Tests

No unit tests needed for copy changes.

### Success Criteria

#### Automated Verification
- [ ] `pnpm turbo typecheck` passes
- [ ] `pnpm turbo build` succeeds

#### Manual Verification
- [ ] Violations page shows "72 hours" and "You'll be notified when approved" (no GitHub-specific language)
- [ ] Approval modal shows expiry note with reassurance ("No changes are made to your rule")
- [ ] Approval banner shows "If this isn't reviewed in time, it will expire and you can submit again"

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Unit Tests | Integration Tests |
|-------|-----------|------------------|
| 0: System user | 0 (migration) | 1 (user row exists) |
| 1: Core fix | 8 new tests + 1 rewritten (notifications to requester + approvers, audit, batching, zero-match, failure isolation, pending count filter, pending-for-rule filter; rewrite test:572-577) | 2 tests (email template rendering) |
| 2: DB index | 0 (schema-only) | 1 (migration applies) |
| 3: Cancel/Resubmit | 4 tests (cancel success, wrong user, not pending, not found) | 0 |
| 4: Reminders | 4 tests (recipients, excludes expired, suppression, no-match) | 1 (email template rendering) |
| 5: Frontend UX | 0 (visual) | 0 |
| 6: Copy fixes | 0 (copy) | 0 |

Use the `manage-tests` skill when implementing test files in Phases 1, 3, and 4.

## Performance Considerations

- **Hourly cron frequency**: Appropriate for 72h expiry. Does not need minute-level precision.
- **Cross-tenant query**: The partial index `idx_approvals_pending_expires` ensures the expiry query uses an index scan even at scale.
- **Notification batching**: Recipients are resolved once per orgId, not per approval. Approver notification is sent once per org per cron tick (digest-style), preventing inbox flooding.
- **Suppression for reminders**: The `suppressionKey` on reminder notifications prevents duplicate emails within the 12h window.
- **Sidebar accuracy**: `getPendingCount` now filters `expires_at > now()` so the count is always accurate, not just after cron ticks.
- **ExpiryRing interval**: 60s for normal, 10s when urgent. Minimal overhead compared to the 15s poll.
- **No impact on hot path**: The cron runs in the background. No user-facing latency impact.

## Migration Notes

- **Phase 0** inserts a system user row. Uses `ON CONFLICT DO NOTHING` for idempotency. Safe to run on any environment.
- **Phase 2** adds a partial index. Uses `CREATE INDEX CONCURRENTLY` for zero-downtime on production.
- **Phase 3** adds a new `cancelled` status. The shared type change is additive. Existing data is unaffected. Frontend can deploy before backend (unknown statuses fall through to default badge).
- No data backfill needed. Existing zombie 'pending' approvals with `expiresAt` in the past will be cleaned up on the first cron tick after Phase 1 deploys. The sidebar count will be correct immediately due to the `expires_at > now()` filter.

## References

- Original issue: GitHub issue #253
- Existing cron pattern: `apps/api/src/modules/policies/policy-evaluation-queue.service.ts:98`
- Test documenting gap: `apps/api/src/modules/approvals/approvals.service.test.ts:6,13`
- Email template reference: `packages/email/src/templates/approval-response.tsx`
- Email registry: `packages/email/src/index.ts:77-100`
- Audit writer: `apps/api/src/common/services/audit-writer.service.ts`
- Audit events schema: `packages/db/src/schema/audit-events.ts:12-13` (UUID FK constraint on actorId)
- Notification service: `apps/api/src/modules/notifications/notifications.service.ts`
- API client pattern: `apps/web/src/lib/api-client.ts` (object literal, uses `request()`)
- Permissions hook: `apps/web/src/hooks/use-permissions.ts` (exposes `session.user.id` via cast)
- AuditAction type: `packages/shared/src/types/audit.ts`
