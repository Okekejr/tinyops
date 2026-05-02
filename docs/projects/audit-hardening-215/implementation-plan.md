## AI Context Summary

- **Purpose**: Address all 12 findings from deep codebase audit (#215) plus consumer/UX/business reviews — config centralization, startup validation, security hardening, notification reliability, and UX improvements
- **Use When**: Implementing any of the audit hardening work on branch `fix/issue-215-audit-hardening`
- **Key Components**: Config utility, credential encryption, role freshness guard, system alert listener, notification service, team page, policies page, connection wizard, integration providers, health detail, error toast
- **Critical Dependencies**: Drizzle ORM (migrations), BullMQ (notification queues), Sonner (toasts), existing ConfirmationModal/Dialog components
- **Common Patterns**: NestJS module lifecycle hooks, Drizzle schema + migrations, existing ConfirmationModal for destructive actions, Sonner toast API, Redis-backed caching
- **Related Files**: `.context/reviews/business-review-215.md`, `.context/reviews/ux-review-215.md`, `.context/reviews/consumer-review-215.md`

# Issue #215: Audit Hardening Implementation Plan

## Skills To Be Used

- **manage-tests**: Phases 1-6 (unit + integration tests alongside each change)

## Overview

Deep codebase audit + three expert reviews (business, UX, consumer) surfaced 12 findings spanning config consistency, security, notification reliability, and UX trust. This plan addresses **all 12 findings** across 6 phases, ordered by severity and dependency. Total estimated effort: ~18-22 hours.

## Current State Analysis

### Key Discoveries:
- `FRONTEND_URL` is read from `process.env` in **18+ call sites** across 14 files with **4 different fallback values** (`localhost:3000`, `tinyops.cc`, `app.tinyops.cc`, `api.tinyops.cc`). No ConfigService or centralized config exists anywhere — `apps/api/src/main.ts:21`, `apps/api/src/modules/team/team.service.ts:26`, etc.
- `ENCRYPTION_KEY` is validated lazily in `getKey()` at `credential-encryption.ts:7-12` — only when `encrypt()`/`decrypt()` is called. `IntegrationsModule` has no `onModuleInit`: `integrations.module.ts:7-13`
- JWT tokens expire after **24 hours** (`apps/web/src/lib/auth.ts:224`), meaning removed users can read org data via GET for up to 24h (`role-freshness.guard.ts:17`)
- `system.recovered` handler at `system-alert.listener.ts:44-47` only logs — no notification, no re-enable logic
- `notify()` returns `Promise<void>` at `notifications.service.ts:41` — callers cannot detect partial failures
- **8 `window.confirm()` calls** across 4 files: `team/page.tsx`, `settings/team-tab.tsx`, `settings/api-key-manager.tsx`, `policies/[id]/page.tsx`
- Policy "Restore copy" at `policies/page.tsx:308-314` creates a brand-new policy via `createPolicy()` — not a restore
- GitHub provider at `integration-providers.ts:44-57` has no `helpUrl` for token creation (Vercel does at line 67)
- Connection wizard "Verify" step at `connection-wizard.tsx:64-68` is a 1200ms `setTimeout` — no actual verification call
- `HealthDetail` receives hardcoded `{ rules: 0, schedules: 0 }` at `integrations/page.tsx:321`
- 403 error toast shows "Insufficient permissions" + "View team" button (`error-toast.ts:38-42`), but doesn't distinguish removed-from-org vs. lacking-role

## What We're NOT Doing

- Full soft-delete with 30-day retention for policies (would require schema migration + trash UI — separate issue)
- Notification delivery report UI with per-recipient status modal (the backend tracking is in scope; the admin UI is a separate issue)
- NestJS `ConfigModule` adoption (overkill — a simple validated config utility is sufficient)
- Enterprise-grade immediate access revocation via WebSocket/SSE session kill (separate feature)

## Implementation Approach

Six phases, ordered so earlier phases create foundations used by later ones:

1. **Config centralization** — Foundation that fixes findings 1 + 11 and is used by all subsequent backend work
2. **Startup validation** — Quick wins: ENCRYPTION_KEY + FRONTEND_URL startup guards (finding 2)
3. **Security hardening** — Role freshness TTL cache + improved removed-user UX (findings 3 + 12)
4. **Notification reliability** — Partial failure tracking + recovery notifications (findings 4 + 5)
5. **Frontend UX: destructive actions** — Replace all `window.confirm()` + fix "Restore copy" (findings 6 + 7)
6. **Integration UX polish** — GitHub helpUrl, verify step, health detail data (findings 8 + 9 + 10)

---

## Phase 1: Centralize FRONTEND_URL Config

### Overview
Create a single config utility that reads and validates `FRONTEND_URL` and `API_URL` once, used everywhere. Replace all 18+ inline `process.env.FRONTEND_URL` reads.

### Implementation:

#### 1. Create config utility
**File**: `apps/api/src/common/app-config.ts` (new)
**Changes**: Single source of truth for app URLs with startup validation

```typescript
const FRONTEND_URL = process.env.FRONTEND_URL;
const API_URL = process.env.API_URL;

if (!FRONTEND_URL) {
  throw new Error(
    'FRONTEND_URL environment variable is required. Set it to your frontend origin (e.g., https://app.tinyops.cc).',
  );
}

export const appConfig = {
  frontendUrl: FRONTEND_URL,
  apiUrl: API_URL ?? FRONTEND_URL.replace('://', '://api.'),
} as const;
```

This file is imported at the module level — if `FRONTEND_URL` is missing, the process crashes on boot with a clear message before accepting any traffic.

#### 2. Replace all inline FRONTEND_URL reads
**Files to modify** (replace `process.env.FRONTEND_URL ?? '...'` with `appConfig.frontendUrl`):

| File | Lines | Current Fallback |
|------|-------|-----------------|
| `apps/api/src/main.ts` | 21 | `'http://localhost:3000'` |
| `apps/api/src/modules/team/team.service.ts` | 26 | `'http://localhost:3000'` (module const) |
| `apps/api/src/modules/approvals/approvals.service.ts` | 23 | `'http://localhost:3000'` (module const) |
| `apps/api/src/modules/notifications/notifications.service.ts` | 166, 180 | `'http://localhost:3000'`, `'https://api.tinyops.cc'` |
| `apps/api/src/modules/notifications/notifications.controller.ts` | 53 | `'http://localhost:3000'` |
| `apps/api/src/modules/notifications/digest.processor.ts` | 236 | `'http://localhost:3000'` |
| `apps/api/src/modules/notifications/payment-failure.processor.ts` | 49 | `'https://tinyops.cc'` |
| `apps/api/src/modules/notifications/notification-trigger.processor.ts` | 73, 109, 138 | `'https://tinyops.cc'` |
| `apps/api/src/modules/notifications/unsubscribe.controller.ts` | 98 | `'https://tinyops.cc'` |
| `apps/api/src/modules/billing/billing.service.ts` | 64-65, 81, 398, 435 | Mixed: `undefined`, `'https://tinyops.cc'` |
| `apps/api/src/modules/pr-health/pr-health-digest.service.ts` | 102 | `'https://tinyops.cc'` |
| `apps/api/src/modules/policies/enforcement.service.ts` | 64 | `'http://localhost:3000'` (getter) |
| `apps/api/src/modules/integrations/providers/email.provider.ts` | 46 | `'https://tinyops.cc'` |
| `apps/api/src/modules/policies/policy-webhook-settings.controller.ts` | 47 | `'https://api.tinyops.cc'` (via `NEXT_PUBLIC_API_URL ?? API_URL`) |
| `apps/api/src/modules/policies/policy-webhook.service.ts` | 381 | `'https://api.tinyops.cc'` (via `NEXT_PUBLIC_API_URL ?? API_URL`) |

**Dead code — do NOT modify (delete instead):**
| `apps/api/src/workers/payment-failure-email.worker.ts` | 37 | `'https://app.tinyops.cc'` — DEAD CODE, never imported (migrated to `payment-failure.processor.ts`). Delete this file. |

For each file:
- Remove the module-level `const FRONTEND_URL = ...` or inline fallback
- Import `appConfig` from `../../common/app-config` (adjust relative path)
- Replace usage with `appConfig.frontendUrl` or `appConfig.apiUrl`

#### 3. Update .env.example
**File**: `apps/api/.env.example`
**Changes**: Mark FRONTEND_URL as required with a comment

```
# Required — the app will not start without this
FRONTEND_URL=http://localhost:3000
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `apps/api/src/common/app-config.test.ts`:
  - Throws if `FRONTEND_URL` is unset
  - Exports correct `frontendUrl` when set
  - Derives `apiUrl` from `FRONTEND_URL` when `API_URL` is unset
  - Uses explicit `API_URL` when set

#### Integration Tests:
- Existing billing, team, notification tests should still pass (they set `FRONTEND_URL` in test env)
- Verify no test relies on a specific fallback value

### Success Criteria:

#### Automated Verification:
- [ ] `grep -r "process.env.FRONTEND_URL" apps/api/src/ --include="*.ts" | grep -v test | grep -v app-config` returns zero results
- [ ] All existing tests pass
- [ ] New app-config tests pass
- [ ] TypeScript compiles cleanly

#### Manual Verification:
- [ ] App starts successfully with `FRONTEND_URL` set
- [ ] App crashes with clear error message when `FRONTEND_URL` is unset
- [ ] Email links in notifications use correct URL

---

## Phase 2: ENCRYPTION_KEY Startup Validation

### Overview
Validate `ENCRYPTION_KEY` at module initialization so a misconfigured key crashes the app at deploy time, not when a user tries to connect an integration.

### Implementation:

#### 1. Add validateEncryptionKey export
**File**: `apps/api/src/modules/integrations/credential-encryption.ts`
**Changes**: Export the validation so it can be called at startup

```typescript
export function validateEncryptionKey(): void {
  getKey(); // throws if missing or wrong size
}
```

#### 2. Add onModuleInit to IntegrationsModule
**File**: `apps/api/src/modules/integrations/integrations.module.ts`
**Changes**: Validate key on module initialization

```typescript
import { Module, OnModuleInit } from '@nestjs/common';
import { IntegrationsController } from './integrations.controller';
import { IntegrationsService } from './integrations.service';
import { OrgScanService } from './org-scan.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { validateEncryptionKey } from './credential-encryption';
import { logger } from '../../common/logger';

@Module({
  imports: [NotificationsModule],
  controllers: [IntegrationsController],
  providers: [IntegrationsService, OrgScanService],
  exports: [IntegrationsService],
})
export class IntegrationsModule implements OnModuleInit {
  onModuleInit() {
    validateEncryptionKey();
    logger.info('ENCRYPTION_KEY validated');
  }
}
```

#### 3. Validate in worker process (separate entry point)
**File**: `apps/api/src/worker-main.ts`
**Changes**: The BullMQ worker runs in a **separate process** outside NestJS lifecycle. It directly imports `decryptCredentials` and would fail at runtime if ENCRYPTION_KEY is invalid. Add validation at the top of the worker bootstrap, before any Worker is created:

```typescript
import { validateEncryptionKey } from './modules/integrations/credential-encryption';

// Validate before starting any workers
validateEncryptionKey();
```

This ensures both the HTTP server (via `onModuleInit`) and the worker process (via top-level call) crash immediately on startup if the key is misconfigured.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `credential-encryption.ts` tests:
  - `validateEncryptionKey()` succeeds with valid 64-hex-char key
  - `validateEncryptionKey()` throws `'ENCRYPTION_KEY environment variable is required'` when unset
  - `validateEncryptionKey()` throws `'ENCRYPTION_KEY must be 64 hex characters'` when wrong length

### Success Criteria:

#### Automated Verification:
- [ ] New validation tests pass
- [ ] Existing integration tests pass (they set ENCRYPTION_KEY in env)
- [ ] TypeScript compiles cleanly

#### Manual Verification:
- [ ] App starts successfully with valid ENCRYPTION_KEY
- [ ] App crashes at boot with clear error when ENCRYPTION_KEY is invalid/missing
- [ ] Integration connection flow still works end-to-end

---

## Phase 3: Security Hardening — Role Freshness + Removed User UX

### Overview
Add a short-TTL membership cache so removed users are blocked on GET requests within minutes (not hours). Improve the 403 error experience for removed users so they see a clear "access revoked" message instead of generic "Insufficient permissions."

### Implementation:

#### 1. Add membership TTL cache to RoleFreshnessGuard
**File**: `apps/api/src/modules/auth/guards/role-freshness.guard.ts`
**Changes**: Check membership on ALL requests using an in-memory TTL cache (5-minute window). Eliminated users are blocked within 5 minutes on any request type.

```typescript
import { Injectable, CanActivate, ExecutionContext, HttpStatus } from '@nestjs/common';
import { getDb, orgMembers } from '@tinyops/db';
import { and, eq } from 'drizzle-orm';
import type { AuthenticatedRequest } from './jwt.guard';
import { AppException } from '../../../common/app-exception';

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const membershipCache = new Map<string, { role: string; checkedAt: number }>();

@Injectable()
export class RoleFreshnessGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = request.user;
    if (!user?.orgId || !user?.userId) return true;

    const isRead = ['GET', 'HEAD', 'OPTIONS'].includes(request.method);
    const cacheKey = `${user.userId}:${user.orgId}`;
    const cached = membershipCache.get(cacheKey);

    if (isRead && cached && Date.now() - cached.checkedAt < CACHE_TTL_MS) {
      user.orgRole = cached.role;
      return true;
    }

    const db = getDb();
    const [member] = await db
      .select({ role: orgMembers.role })
      .from(orgMembers)
      .where(and(eq(orgMembers.orgId, user.orgId), eq(orgMembers.userId, user.userId)))
      .limit(1);

    if (!member) {
      membershipCache.delete(cacheKey);
      throw new AppException({
        code: 'ORG_MEMBERSHIP_REVOKED',
        message: 'Your access to this organization has been revoked',
        status: HttpStatus.FORBIDDEN,
        recoverable: false,
      });
    }

    membershipCache.set(cacheKey, { role: member.role, checkedAt: Date.now() });
    user.orgRole = member.role;
    return true;
  }
}
```

Key changes:
- GET requests now check membership (cached, 5-min TTL)
- Write requests always hit DB (no cache for writes)
- New error code `ORG_MEMBERSHIP_REVOKED` distinguishes from generic FORBIDDEN
- In-memory Map is sufficient (single-instance API); Redis-portable later if needed

#### 2. Add new error code and action
**File**: `packages/shared/src/constants/error-codes.ts`
**Changes**: Add `'ORG_MEMBERSHIP_REVOKED'` to the ErrorCode const object

**File**: `packages/shared/src/constants/error-actions.ts`
**Changes**: Two modifications required:
1. Add `'force_logout'` to the `ErrorAction` union type (currently only supports: `'retry' | 'redirect_login' | 'show_upgrade' | 'show_inline' | 'show_field_errors' | 'show_message' | 'auto_retry'`)
2. Add `ORG_MEMBERSHIP_REVOKED: 'force_logout'` to `ERROR_ACTION_MAP` (typed as `Record<ErrorCode, ErrorAction>` — **must be exhaustive** or TypeScript will fail to compile)

#### 3. Handle revoked membership on frontend

**IMPORTANT**: The error code check must happen BEFORE the `status === 403` check in `error-toast.ts`, otherwise the generic FORBIDDEN handler will catch it first.

**File**: `apps/web/src/lib/format-error.ts`
**Changes**: Add `ORG_MEMBERSHIP_REVOKED` to the `CODE_MESSAGES` map (this is checked before the status-based fallback):

```typescript
ORG_MEMBERSHIP_REVOKED: {
  message: 'Your access has been revoked',
  description: 'You are no longer a member of this organization. Contact the org owner if you think this is a mistake.',
  persistent: true,
}
```

**File**: `apps/web/src/lib/error-toast.ts`
**Changes**: Add code-based handler for `ORG_MEMBERSHIP_REVOKED` BEFORE the `status === 403` check. The existing flow checks status codes (`401`, `402`, `403`), but we need to check the error code first for this case:

```typescript
const code = error instanceof ApiError ? error.code : undefined;

if (code === 'ORG_MEMBERSHIP_REVOKED') {
  action = {
    label: 'Sign out',
    onClick: async () => {
      const { signOut } = await import('next-auth/react');
      signOut({ callbackUrl: '/' });
    },
  };
} else if (status === 401) {
  // ... existing 401 handler
} else if (status === 402) {
  // ... existing 402 handler
} else if (status === 403) {
  // ... existing generic 403 handler (for role-based FORBIDDEN, not revocation)
  // ...
```

This ensures a removed user sees "Your access has been revoked" + "Sign out" instead of "Insufficient permissions" + "View team".

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `role-freshness.guard.test.ts`:
  - Returns true for valid member on GET (populates cache)
  - Returns cached result on subsequent GET within 5 minutes
  - Hits DB when cache expires (> 5 min)
  - Always hits DB for POST/PUT/DELETE (no cache on writes)
  - Throws `ORG_MEMBERSHIP_REVOKED` when member not found
  - Clears cache entry when member not found

### Success Criteria:

#### Automated Verification:
- [ ] Guard tests pass with cache behavior verified
- [ ] Error code/action mapping tests pass
- [ ] All existing tests pass
- [ ] TypeScript compiles cleanly

#### Manual Verification:
- [ ] Remove a member via team page → member sees "Your access has been revoked" with "Sign out" button within 5 minutes on any page load
- [ ] Active member experiences no change in behavior
- [ ] Write operations still check DB every time (no stale role on writes)

---

## Phase 4: Notification Reliability — Partial Failures + Recovery

### Overview
Make `notify()` return delivery results so callers know about partial failures. Implement the `system.recovered` handler to send recovery notifications and close the alerting loop.

### Implementation:

#### 1. Add delivery result return type to notify()
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: Change return type from `void` to `NotifyResult`

```typescript
export interface NotifyResult {
  sent: number;
  failed: number;
  failedRecipients: string[];
}
```

Update `notify()`:
```typescript
async notify(params: NotifyParams): Promise<NotifyResult> {
  // ... existing suppression check (return { sent: 0, failed: 0, failedRecipients: [] } if suppressed)

  let sent = 0;
  let failed = 0;
  const failedRecipients: string[] = [];

  for (const recipient of recipients) {
    try {
      await this.notifyRecipient(recipient, { ... });
      sent++;
    } catch (error) {
      failed++;
      if (recipient.userId) failedRecipients.push(recipient.userId);
      logger.warn(
        { error: String(error), userId: recipient.userId, category },
        'Failed to notify recipient — continuing with others',
      );
    }
  }

  if (failed > 0) {
    logger.warn(
      { category, sent, failed, total: recipients.length },
      'Notification batch completed with partial failures',
    );
  }

  return { sent, failed, failedRecipients };
}
```

#### 2. Update callers of notify()
**Files**: All files that call `notificationsService.notify()` — update to accept the return value. Most callers can ignore it for now (the return value is informational). Log a warning in `notification-trigger.processor.ts` if `result.failed > 0`.

#### 3. Update SystemAlertTrigger type to include 'success' severity
**File**: `apps/api/src/modules/notifications/notification-trigger.processor.ts`
**Changes**: The `SystemAlertTrigger` interface at line 24 restricts severity to `'warning' | 'danger'`. Recovery alerts need `'success'`. Update:

```typescript
interface SystemAlertTrigger {
  type: 'system_alert';
  orgId: string;
  title: string;
  body: string;
  severity: 'warning' | 'danger' | 'success';  // added 'success' for recovery alerts
}
```

Also update the suppression key logic in the processor's system-alert handler. Currently, ALL system alerts share the same suppression key (`system-alert:pr-health:{orgId}` with 1-hour window). This means a recovery notification sent within 1 hour of a degradation alert will be **silently suppressed**. Fix by using a distinct suppression key for recovery:

In the processor's system-alert handler, differentiate the suppression key:
```typescript
suppressionKey: data.severity === 'success'
  ? `system-recovery:${data.orgId}`
  : `system-alert:pr-health:${data.orgId}`,
```

#### 4. Implement system.recovered handler
**File**: `apps/api/src/modules/notifications/system-alert.listener.ts`
**Changes**: Send a recovery notification when system recovers

```typescript
@OnEvent('system.recovered')
async handleRecovered(payload: { orgId: string }): Promise<void> {
  logger.info({ orgId: payload.orgId }, 'System recovered — notifying admins');

  await this.triggerQueue.add('system-alert', {
    type: 'system_alert',
    orgId: payload.orgId,
    title: 'System monitoring restored',
    body: 'All health checks are running normally. No action required.',
    severity: 'success' as const,
  }, {
    attempts: 1,
    removeOnComplete: { count: 10 },
    removeOnFail: { count: 10 },
  }).catch((error) => {
    logger.warn({ error: String(error) }, 'Failed to queue recovery alert');
  });
}
```

**Known limitation**: The `system.recovered` event only includes `{ orgId }` (emitted at `pr-health.service.ts:726`). It does not include a `type` field, so the recovery handler cannot differentiate which subsystem recovered. This is acceptable now (only PR Health emits recovery), but if other subsystems add recovery events, the handler should be extended.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `notifications.service.test.ts`:
  - `notify()` returns `{ sent: 3, failed: 0, failedRecipients: [] }` on full success
  - `notify()` returns `{ sent: 2, failed: 1, failedRecipients: ['user-3'] }` on partial failure
  - `notify()` returns `{ sent: 0, failed: 0, failedRecipients: [] }` when suppressed
  - Partial failure does not prevent remaining recipients from being notified

- `system-alert.listener.test.ts`:
  - `handleRecovered` queues a system-alert job with severity 'success'
  - `handleRecovered` logs and continues if queue add fails
  - Recovery alert has title 'System monitoring restored'

### Success Criteria:

#### Automated Verification:
- [ ] Notification service tests pass with new return type
- [ ] System alert listener tests pass
- [ ] All existing tests pass (callers accept the new return type)
- [ ] TypeScript compiles cleanly

#### Manual Verification:
- [ ] Trigger a notification to multiple recipients — check logs show sent/failed counts
- [ ] Simulate system.recovered event — verify recovery notification appears in admin notification center

---

## Phase 5: Frontend UX — Destructive Actions + "Restore Copy" Fix

### Overview
Replace all `window.confirm()` calls with the existing `ConfirmationModal` component. Fix the misleading "Restore copy" label and behavior on policy deletion.

### Implementation:

#### 1. Replace window.confirm() in team page
**File**: `apps/web/src/app/(dashboard)/team/page.tsx`
**Changes**: Replace `handleRemove` and `handleTransferOwnership` confirm dialogs

Add state for the confirmation modal:
```typescript
const [confirmAction, setConfirmAction] = useState<{
  type: 'remove' | 'transfer';
  member: TeamMember;
} | null>(null);
const [confirming, setConfirming] = useState(false);
```

Replace `window.confirm()` in `handleRemove` with:
```typescript
const handleRemoveClick = (member: TeamMember) => {
  setConfirmAction({ type: 'remove', member });
};
```

Add `ConfirmationModal` to JSX:
```typescript
<ConfirmationModal
  open={!!confirmAction}
  title={confirmAction?.type === 'remove'
    ? `Remove ${confirmAction.member.name ?? 'this member'}?`
    : `Transfer ownership to ${confirmAction?.member.name}?`}
  description={confirmAction?.type === 'remove'
    ? 'They will lose access to all rules, policies, and configurations. This cannot be undone.'
    : 'You will become an admin. Only the new owner can transfer it back.'}
  confirmLabel={confirmAction?.type === 'remove' ? 'Remove member' : 'Transfer ownership'}
  confirmingLabel={confirmAction?.type === 'remove' ? 'Removing...' : 'Transferring...'}
  confirming={confirming}
  variant="danger"
  onConfirm={handleConfirmAction}
  onCancel={() => setConfirmAction(null)}
/>
```

#### 2. Replace window.confirm() in team-tab settings
**File**: `apps/web/src/components/settings/team-tab.tsx`
**Changes**: Same pattern — replace `handleChangeRole`, `handleRemove`, `handleTransferOwnership` confirm dialogs with `ConfirmationModal`

#### 3. Replace window.confirm() in API key manager
**File**: `apps/web/src/components/settings/api-key-manager.tsx`
**Changes**: Replace `handleRotate` and `handleRevoke` confirm dialogs with `ConfirmationModal`:

- Rotate: title "Rotate API key?", description "The current key will stop working immediately. Any services using it will lose access.", confirmLabel "Rotate key"
- Revoke: title "Revoke API key?", description "This cannot be undone. Any services using this key will lose access.", confirmLabel "Revoke key"

**Note**: `handleRotate` and `handleRevoke` in api-key-manager are **synchronous** (they manipulate local state and show toasts). The `ConfirmationModal` `confirming` prop is not needed for these — just open/close the modal without a loading spinner.

#### 4. Replace window.confirm() in policy detail page
**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx`
**Changes**: Replace the stale-data overwrite confirm at line 277-279 with `ConfirmationModal`:

- Title: "Overwrite newer changes?"
- Description: "This policy was modified by another user since you opened it. Saving will overwrite their changes."
- confirmLabel: "Overwrite"

#### 5. Fix "Restore copy" label and behavior
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx`
**Changes**:

In the delete toast (around line 308-314):
```typescript
toast('Policy deleted', {
  description: 'Evaluation history has been removed.',
  action: {
    label: 'Recreate from config',
    onClick: () => handleRecreateFromConfig(),
  },
  duration: 10000,
});
```

Rename `handleRestore` to `handleRecreateFromConfig` and fix the naming:
```typescript
const handleRecreateFromConfig = async () => {
  const cached = deletedPolicyCacheRef.current;
  if (!cached) return;
  try {
    await apiClient.createPolicy({
      name: cached.name.slice(0, 64), // keep original name, no "Restored:" prefix
      type: cached.type,
      enforcementLevel: cached.enforcementLevel,
      conditions: cached.conditions,
      repos: cached.repos,
      message: cached.message,
    });
    refreshListRef.current();
    toast.success('Policy recreated in paused state', {
      description: 'This is a new policy. Evaluation history starts fresh.',
    });
  } catch (e) {
    const status = e instanceof ApiError ? e.status : 0;
    toast.error(
      status === 409
        ? 'A policy with this name already exists.'
        : 'Could not recreate policy. Plan limit may have been reached.',
    );
  } finally {
    deletedPolicyCacheRef.current = null;
  }
};
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Verify `handleRecreateFromConfig` does not prefix name with "Restored:"
- Verify toast labels use "Recreate from config" not "Restore copy"

### Success Criteria:

#### Automated Verification:
- [ ] `grep -r "window.confirm" apps/web/src/ --include="*.tsx"` returns zero results
- [ ] `grep -r "Restore copy" apps/web/src/ --include="*.tsx"` returns zero results
- [ ] `grep -r "Restored:" apps/web/src/ --include="*.tsx"` returns zero results (in the recreate function)
- [ ] TypeScript compiles cleanly
- [ ] All existing tests pass

#### Manual Verification:
- [ ] Team page: Remove member shows styled ConfirmationModal with impact description
- [ ] Team page: Transfer ownership shows styled ConfirmationModal with warning
- [ ] Settings team tab: Same behavior as team page modals
- [ ] API key manager: Rotate/Revoke show styled ConfirmationModals
- [ ] Policy detail: Stale overwrite shows styled ConfirmationModal
- [ ] Policy delete: Toast shows "Recreate from config" button (not "Restore copy")
- [ ] Policy recreate: Creates policy with original name (no "Restored:" prefix)
- [ ] Policy recreate: Success toast says "new policy" and "evaluation history starts fresh"
- [ ] All modals: Escape key closes, focus trap works, loading state shows during action

---

## Phase 6: Integration UX Polish

### Overview
Add GitHub token creation help link, make the connection wizard verify step actually test credentials, and pass real dependency counts to HealthDetail.

### Implementation:

#### 1. Add helpUrl to GitHub provider
**File**: `apps/web/src/lib/integration-providers.ts`
**Changes**: Add `helpUrl` and `helpText` to GitHub provider's token field (line 53)

```typescript
fields: [{
  name: 'token',
  label: 'Personal Access Token',
  placeholder: 'ghp_...',
  type: 'password',
  helpUrl: 'https://github.com/settings/tokens/new?scopes=repo,read:org&description=TinyOps',
  helpText: 'Create a token with repo and read:org scopes',
}],
```

#### 2. Make verify step actually verify credentials
**File**: `apps/web/src/components/integrations/connection-wizard.tsx`
**Changes**: Replace the cosmetic `setTimeout` in `handleVerify` with an actual API call

The connection was already made in step 1 (`handleAuthorize` calls `apiClient.connectIntegration`), and the result contains the username. Step 3 ("verify") currently just shows a checkmark after 1200ms.

Change the verify step to call a lightweight verification endpoint:

```typescript
const handleVerify = async () => {
  try {
    await apiClient.verifyIntegration(provider.id);
    setTimeout(() => {
      if (mountedRef.current) onConnect(success?.username);
    }, 800);
  } catch {
    // Connection already succeeded in step 1; verification is best-effort
    if (mountedRef.current) onConnect(success?.username);
  }
};
```

**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add `verifyIntegration` method that calls `GET /api/integrations/:providerId/verify`

**File**: `apps/api/src/modules/integrations/integrations.controller.ts`
**Changes**: Add verification endpoint. **Use `:provider` param name** (not `:providerId`) to match the existing convention used by all 6+ existing routes in this controller:

```typescript
@Get(':provider/verify')
async verify(@Param('provider') provider: string, @Req() req: AuthenticatedRequest) {
  return this.integrationsService.verifyConnection(req.user.orgId, provider);
}
```

**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Changes**: Add `verifyConnection` method that decrypts stored credentials and makes a lightweight API call to the provider (e.g., `GET /user` for GitHub)

#### 3. Pass real dependency counts to HealthDetail
**File**: `apps/web/src/app/(dashboard)/integrations/page.tsx`
**Changes**: Replace hardcoded `{ rules: 0, schedules: 0 }` with actual data

The integrations page does **NOT** load rules or schedules data — Option A (derive from existing data) is not viable.

**Use Option B — new API endpoint:**

**File**: `apps/api/src/modules/integrations/integrations.controller.ts`
**Changes**: Add dependency count endpoint (use `:provider` param name):

```typescript
@Get(':provider/dependencies')
async getDependencies(@Param('provider') provider: string, @Req() req: AuthenticatedRequest) {
  return this.integrationsService.getDependencyCount(req.user.orgId, provider);
}
```

**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Changes**: Add `getDependencyCount` method that queries rules and schedules referencing this provider:

```typescript
async getDependencyCount(orgId: string, providerId: string): Promise<{ rules: number; schedules: number }> {
  const db = getDb();
  const rulesCount = await db
    .select({ count: sql<number>`count(*)` })
    .from(rules)
    .where(and(eq(rules.orgId, orgId), eq(rules.integrationId, providerId)));

  const schedulesCount = await db
    .select({ count: sql<number>`count(*)` })
    .from(schedules)
    .innerJoin(rules, eq(schedules.ruleId, rules.id))
    .where(and(eq(rules.orgId, orgId), eq(rules.integrationId, providerId)));

  return {
    rules: Number(rulesCount[0]?.count ?? 0),
    schedules: Number(schedulesCount[0]?.count ?? 0),
  };
}
```

**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add `getIntegrationDependencies(provider: string)` method.

**File**: `apps/web/src/app/(dashboard)/integrations/page.tsx`
**Changes**: Fetch dependency counts when HealthDetail modal opens, pass real data instead of `{ rules: 0, schedules: 0 }`.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- GitHub provider has `helpUrl` field on token field
- `verifyConnection` throws appropriate error if credentials invalid
- `verifyConnection` returns success object if credentials valid

#### Integration Tests:
- Connection wizard verify step calls verification endpoint
- HealthDetail receives non-zero dependency counts when rules exist

### Success Criteria:

#### Automated Verification:
- [ ] GitHub provider config includes helpUrl
- [ ] TypeScript compiles cleanly
- [ ] Verify endpoint tests pass
- [ ] All existing tests pass

#### Manual Verification:
- [ ] GitHub connection wizard: token field shows "Create a token" link that opens GitHub token page with pre-selected scopes
- [ ] Connection wizard verify step: makes actual API call, shows real verification result
- [ ] HealthDetail: shows real rule/schedule counts when viewing integration health
- [ ] HealthDetail: shows "No rules or schedules depend on this integration yet" when counts are zero
- [ ] Help link opens in new tab (target="_blank")

---

## Testing Strategy

Tests are **not** optional or a trailing follow-up. The preferred approach is **TDD**:
- Write tests alongside or before implementation, not after
- Each phase above includes its own test specifications
- A phase is not complete until its tests are written and passing
- Use the `manage-tests` skill (planning mode) when specifying tests for each phase

**Test commands:**
```bash
# Run all API tests
pnpm --filter @tinyops/api test

# Run specific test file
pnpm --filter @tinyops/api test -- --testPathPattern=app-config

# Run web tests
pnpm --filter @tinyops/web test

# Type check
pnpm --filter @tinyops/api tsc --noEmit
pnpm --filter @tinyops/web tsc --noEmit
```

## Performance Considerations

- **Phase 3 (membership cache)**: In-memory `Map` with 5-minute TTL. No Redis dependency. Map entries are small (~100 bytes each) and bounded by active users. A `setInterval` cleanup every 10 minutes prevents unbounded growth. If the API scales to multiple instances, switch to Redis with `EX` flag.
- **Phase 4 (notify return type)**: Zero performance impact — just tracking counts that are already computed.
- **Phase 1 (config)**: Module-level import means validation runs once at startup, not per-request.

## Migration Notes

- **Phase 1**: No database migration. Config utility is a pure code change.
- **Phase 2**: No database migration. Module lifecycle hook only.
- **Phase 3**: No database migration. New error code added to shared constants.
- **Phase 4**: No database migration. Return type change is backward-compatible (callers that ignore the return value continue to work). Recovery handler uses existing queue infrastructure.
- **Phase 5**: No database migration. Frontend-only changes.
- **Phase 6**: No database migration for helpUrl/verify. Dependency count may need a new endpoint depending on data availability.

## Pre-existing Bugs Fixed As Side Effects

1. **"Restored:" prefix violates policy name regex** — `createPolicySchema` at `packages/shared/src/validation/policy-schema.ts:29` uses `/^[a-zA-Z0-9][a-zA-Z0-9 _-]*$/` which rejects colons. The current `Restored: ${name}` prefix would fail validation. Phase 5's removal of the prefix fixes this.
2. **Billing Stripe URLs with no fallback** — `billing.service.ts:64-65,81` use `process.env.FRONTEND_URL` without any `??` fallback. If the env var is unset, Stripe receives `undefined/settings?tab=...` as a malformed URL. Phase 1's centralized config (which crashes on boot if unset) eliminates this.

## Plan Audit Reference

Full audit report with all verified findings: `docs/context/audits/2026-05-02-plan-audit-215.md`

## References

- Original ticket: GitHub issue #215
- Business review: `.context/reviews/business-review-215.md`
- UX review: `.context/reviews/ux-review-215.md`
- Consumer review: `.context/reviews/consumer-review-215.md`
- Branch: `fix/issue-215-audit-hardening`
- Credential encryption: `apps/api/src/modules/integrations/credential-encryption.ts`
- Role freshness guard: `apps/api/src/modules/auth/guards/role-freshness.guard.ts`
- Notification service: `apps/api/src/modules/notifications/notifications.service.ts`
- System alert listener: `apps/api/src/modules/notifications/system-alert.listener.ts`
- Team page: `apps/web/src/app/(dashboard)/team/page.tsx`
- Policies page: `apps/web/src/app/(dashboard)/policies/page.tsx`
- Connection wizard: `apps/web/src/components/integrations/connection-wizard.tsx`
- Integration providers: `apps/web/src/lib/integration-providers.ts`
- Error toast: `apps/web/src/lib/error-toast.ts`
